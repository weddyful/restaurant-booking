require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { supabase, authedClient } = require('./supabase');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const ALLOWED_STATUS = ['待确认', '已确认', '已完成', '已取消'];

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

function todayStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 管理员鉴权中间件：校验 Supabase Access Token + admin_users 白名单
async function requireAdmin(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: '未登录，请先登录管理后台' });

  const { data: { user }, error } = await supabase.auth.getUser(token);
  if (error || !user) return res.status(401).json({ error: '登录已失效，请重新登录' });

  const sb = authedClient(token);
  const { data: rows, error: whErr } = await sb
    .from('admin_users')
    .select('uid, display_name, active')
    .eq('uid', user.id)
    .eq('active', true);

  if (whErr) return res.status(500).json({ error: whErr.message });
  const admin = rows && rows[0];
  if (!admin) return res.status(403).json({ error: '当前账号不在管理员白名单内' });

  req.admin = { uid: user.id, email: user.email, display_name: admin.display_name };
  req.sb = sb;
  next();
}

// 写审计日志（管理员主动操作；预订增删改同时由数据库触发器留痕）
async function writeAudit(sb, admin, action, target, detail) {
  await sb.from('audit_logs').insert({
    actor: admin.uid,
    actor_label: admin.display_name,
    action,
    target,
    detail
  });
}

// ---------------------------------------------------------------------------
// 顾客端（匿名可访问，全部走 Supabase 受控 RPC 函数，不直接读写表）
// ---------------------------------------------------------------------------

// 健康检查
app.get('/api/health', (_req, res) => res.json({ ok: true, version: '3.0' }));

// 某日期各时段余量（公开只读，不暴露客户信息）
app.get('/api/availability', async (req, res) => {
  const date = req.query.date || todayStr();
  const { data, error } = await supabase.rpc('get_slot_availability', { p_date: date });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

// 凭手机号 + 日期查询本人订单（姓名脱敏）
app.get('/api/my', async (req, res) => {
  const { phone, date } = req.query;
  if (!phone || !date) return res.status(400).json({ error: '请填写手机号和预订日期' });
  const { data, error } = await supabase.rpc('lookup_my_reservations', {
    p_phone: String(phone),
    p_date: date
  });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

// 提交预订：唯一受控写入入口，防重单 + 容量校验在数据库函数内原子完成
app.post('/api/reservations', async (req, res) => {
  const { customer_name, phone, booking_date, booking_time, guests, note } = req.body || {};

  const { data, error } = await supabase.rpc('create_reservation_safe', {
    p_customer_name: customer_name,
    p_phone: phone,
    p_booking_date: booking_date,
    p_booking_time: booking_time,
    p_guests: guests == null ? null : Number(guests),
    p_note: note
  });

  if (error) return res.status(500).json({ error: error.message });

  const result = data || {};
  if (!result.ok) {
    const status = result.code === 'DUPLICATE_BOOKING' || result.code === 'SLOT_FULL' ? 409 : 400;
    return res.status(status).json({ error: result.message, code: result.code });
  }
  res.status(201).json(result);
});

// ---------------------------------------------------------------------------
// 管理员鉴权
// ---------------------------------------------------------------------------

// 登录（Supabase Auth 邮箱 + 密码，再校验白名单）
app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: '请输入邮箱和密码' });

  const { data, error } = await supabase.auth.signInWithPassword({
    email: String(email).trim(),
    password: String(password)
  });
  if (error || !data.session) return res.status(401).json({ error: '邮箱或密码错误' });

  const sb = authedClient(data.session.access_token);
  const { data: rows, error: whErr } = await sb
    .from('admin_users')
    .select('uid, display_name')
    .eq('uid', data.user.id)
    .eq('active', true);

  if (whErr) return res.status(500).json({ error: whErr.message });
  if (!rows || !rows[0]) return res.status(403).json({ error: '当前账号不在管理员白名单内' });

  res.json({
    access_token: data.session.access_token,
    admin: { email: data.user.email, display_name: rows[0].display_name }
  });
});

// 当前登录管理员信息
app.get('/api/admin/me', requireAdmin, (req, res) => {
  res.json({ admin: req.admin });
});

// ---------------------------------------------------------------------------
// 管理端：预订列表 / 统计 / 状态变更 / 删除
// ---------------------------------------------------------------------------

// 预订列表：状态筛选、日期筛选、姓名/电话/备注搜索，创建时间倒序
app.get('/api/admin/reservations', requireAdmin, async (req, res) => {
  const { status, date, q } = req.query;
  let query = req.sb
    .from('reservations')
    .select('*')
    .order('created_at', { ascending: false });

  if (status && status !== '全部') {
    if (!ALLOWED_STATUS.includes(status)) return res.status(400).json({ error: '非法的预订状态' });
    query = query.eq('status', status);
  }
  if (date) query = query.eq('booking_date', date);
  if (q) {
    const like = `%${String(q).trim()}%`;
    query = query.or(`customer_name.ilike.${like},phone.ilike.${like},note.ilike.${like}`);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

// 顶部统计：今日有效预订数、就餐人数、容量占比、各状态数量
app.get('/api/admin/stats', requireAdmin, async (req, res) => {
  const date = req.query.date || todayStr();

  const [{ data: reservations, error: rErr }, { data: capacity, error: cErr }] = await Promise.all([
    req.sb.from('reservations').select('status, guests, booking_time').eq('booking_date', date),
    req.sb.from('slot_capacity').select('booking_time, max_guests, enabled')
  ]);
  if (rErr) return res.status(500).json({ error: rErr.message });
  if (cErr) return res.status(500).json({ error: cErr.message });

  const rows = reservations || [];
  const active = rows.filter((r) => r.status !== '已取消');
  const usedGuests = active.reduce((sum, r) => sum + (Number(r.guests) || 0), 0);

  const capacityMap = {};
  (capacity || []).forEach((c) => { capacityMap[c.booking_time] = c; });
  let totalCapacity = 0;
  active.forEach((r) => {
    const slot = capacityMap[r.booking_time];
    if (slot && slot.enabled) totalCapacity += Number(slot.max_guests) || 0;
  });

  const byStatus = { 待确认: 0, 已确认: 0, 已完成: 0, 已取消: 0 };
  rows.forEach((r) => { byStatus[r.status] = (byStatus[r.status] || 0) + 1; });

  res.json({
    date,
    active_count: active.length,
    active_guests: usedGuests,
    capacity_ratio: totalCapacity > 0 ? Math.min(1, usedGuests / totalCapacity) : 0,
    capacity_total: totalCapacity,
    ...byStatus
  });
});

// 状态变更：确认到店 / 标记完成 / 取消（可填原因）
app.patch('/api/admin/reservations/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { status, cancel_reason } = req.body || {};

  if (!ALLOWED_STATUS.includes(status)) return res.status(400).json({ error: '非法的预订状态' });

  const patch = { status, updated_at: new Date().toISOString(), updated_by: req.admin.uid };
  if (status === '已取消') {
    patch.cancel_reason = cancel_reason ? String(cancel_reason).trim() : null;
  } else {
    patch.cancel_reason = null;
  }

  const { data, error } = await req.sb
    .from('reservations')
    .update(patch)
    .eq('id', id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 点击「显示」查看手机号明文（单独留痕审计）
app.post('/api/admin/reservations/:id/reveal', requireAdmin, async (req, res) => {
  const { id } = req.params;
  await writeAudit(req.sb, req.admin, '查看手机号明文', `#${id}`, '管理员点击显示手机号');
  res.json({ ok: true });
});

// 删除预订
app.delete('/api/admin/reservations/:id', requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { error } = await req.sb.from('reservations').delete().eq('id', id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// 管理端：时段容量配置
// ---------------------------------------------------------------------------

app.get('/api/admin/capacity', requireAdmin, async (_req, res) => {
  const { data, error } = await req.sb
    .from('slot_capacity')
    .select('*')
    .order('booking_time', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.put('/api/admin/capacity', requireAdmin, async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  if (!items.length) return res.status(400).json({ error: '没有可保存的容量配置' });

  const records = items.map((it) => ({
    booking_time: String(it.booking_time),
    max_guests: Math.max(1, Math.min(500, Number(it.max_guests) || 1)),
    max_bookings: Math.max(1, Math.min(200, Number(it.max_bookings) || 1)),
    enabled: Boolean(it.enabled),
    updated_at: new Date().toISOString()
  }));

  const { error } = await req.sb.from('slot_capacity').upsert(records, { onConflict: 'booking_time' });
  if (error) return res.status(500).json({ error: error.message });

  await writeAudit(
    req.sb,
    req.admin,
    '调整时段容量',
    'slot_capacity',
    records.map((r) => `${r.booking_time}:${r.max_guests}人/${r.max_bookings}单/${r.enabled ? '启用' : '停用'}`).join('；')
  );

  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// 管理端：安全与审计
// ---------------------------------------------------------------------------

app.get('/api/admin/audit-logs', requireAdmin, async (_req, res) => {
  const { data, error } = await req.sb
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(80);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

// 修改管理员密码（Supabase Auth 当前登录用户）
app.post('/api/admin/password', requireAdmin, async (req, res) => {
  const { password } = req.body || {};
  if (!password || String(password).length < 6) {
    return res.status(400).json({ error: '新密码至少 6 位' });
  }
  const { error } = await req.sb.auth.updateUser({ password: String(password) });
  if (error) return res.status(500).json({ error: error.message });
  await writeAudit(req.sb, req.admin, '修改登录密码', req.admin.email, '管理员已修改登录密码');
  res.json({ ok: true });
});

// 前端路由回退（单页应用）
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// 统一错误处理中间件
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// 本地开发启动；Vercel 运行时直接使用导出的 app 作为服务函数
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`餐厅预订管理系统 v3.0 已启动：http://localhost:${PORT}`);
  });
}

module.exports = app;
