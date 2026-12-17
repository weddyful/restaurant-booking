require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const supabase = require('./supabase');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

const ALLOWED_STATUS = ['待确认', '已确认', '已完成', '已取消'];

// 列表：按创建时间倒序，可按状态筛选
app.get('/api/reservations', async (req, res) => {
  const { status } = req.query;
  let query = supabase
    .from('reservations')
    .select('*')
    .order('created_at', { ascending: false });

  if (status && status !== '全部') {
    if (!ALLOWED_STATUS.includes(status)) {
      return res.status(400).json({ error: '非法的预订状态' });
    }
    query = query.eq('status', status);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

// 新增预订
app.post('/api/reservations', async (req, res) => {
  const { customer_name, phone, booking_date, booking_time, guests, note } = req.body;

  if (!customer_name || !phone || !booking_date || !booking_time) {
    return res.status(400).json({ error: '姓名、电话、日期、时段为必填项' });
  }

  const payload = {
    customer_name: String(customer_name).trim(),
    phone: String(phone).trim(),
    booking_date,
    booking_time: String(booking_time).trim(),
    guests: Number(guests) > 0 ? Number(guests) : 1,
    note: note ? String(note).trim() : null,
    status: '待确认'
  };

  const { data, error } = await supabase.from('reservations').insert(payload).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

// 更新状态（确认到店 / 取消预订 / 完成）
app.patch('/api/reservations/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!ALLOWED_STATUS.includes(status)) {
    return res.status(400).json({ error: '非法的预订状态' });
  }

  const { data, error } = await supabase
    .from('reservations')
    .update({ status })
    .eq('id', id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// 删除预订
app.delete('/api/reservations/:id', async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from('reservations').delete().eq('id', id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

// 统计面板：各状态数量、总人数、总订单数
app.get('/api/reservations/stats', async (_req, res) => {
  const { data, error } = await supabase.from('reservations').select('status, guests');
  if (error) return res.status(500).json({ error: error.message });

  const stats = {
    全部: { count: 0, guests: 0 },
    待确认: { count: 0, guests: 0 },
    已确认: { count: 0, guests: 0 },
    已完成: { count: 0, guests: 0 },
    已取消: { count: 0, guests: 0 }
  };

  (data || []).forEach((r) => {
    const guests = Number(r.guests) || 0;
    stats.全部.count += 1;
    stats.全部.guests += guests;
    if (stats[r.status]) {
      stats[r.status].count += 1;
      stats[r.status].guests += guests;
    }
  });

  res.json(stats);
});

// 健康检查
app.get('/api/health', (_req, res) => res.json({ ok: true }));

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

// 本地开发启动；Vercel 运行时会直接使用导出的 app 作为服务函数
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`餐厅预订管理系统已启动：http://localhost:${PORT}`);
  });
}

module.exports = app;
