// ===================== 通用状态 =====================
let token = localStorage.getItem('rb_token') || '';
let adminInfo = JSON.parse(localStorage.getItem('rb_admin') || 'null');
let selectedSlot = '';
let availability = [];

const $ = (id) => document.getElementById(id);

// ===================== 请求封装 =====================
async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, { headers, ...options });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { handleUnauthorized(); throw new Error(data.error || '登录已失效'); }
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

function handleUnauthorized() {
  token = '';
  adminInfo = null;
  localStorage.removeItem('rb_token');
  localStorage.removeItem('rb_admin');
  showLogin();
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function maskPhone(phone) {
  const p = String(phone ?? '');
  if (/^1[3-9]\d{9}$/.test(p)) return `${p.slice(0, 3)}****${p.slice(7)}`;
  if (p.length > 4) return `${p.slice(0, 2)}****${p.slice(-2)}`;
  return p;
}

// ===================== 视图切换 =====================
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    const view = btn.dataset.view;
    $('view-customer').classList.toggle('hidden', view !== 'customer');
    $('view-admin').classList.toggle('hidden', view !== 'admin');
    if (view === 'admin' && token) loadAdminAll();
  });
});

// ===================== 顾客端：时段余量 =====================
function dateBounds() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const max = new Date(d.getTime() + 60 * 86400000);
  const maxStr = `${max.getFullYear()}-${pad(max.getMonth() + 1)}-${pad(max.getDate())}`;
  return { today, maxStr };
}

async function loadAvailability() {
  const date = $('booking_date').value;
  const list = $('slot-list');
  if (!date) { list.innerHTML = '<p class="empty">请先选择日期</p>'; return; }
  try {
    availability = await api(`/api/availability?date=${encodeURIComponent(date)}`);
    renderSlots();
  } catch (err) {
    list.innerHTML = `<p class="empty">时段加载失败：${escapeHtml(err.message)}</p>`;
  }
}

function renderSlots() {
  const list = $('slot-list');
  if (!availability.length) { list.innerHTML = '<p class="empty">暂无可用时段</p>'; return; }
  list.innerHTML = availability.map((s) => {
    const full = !s.enabled || s.remaining_guests <= 0 || s.remaining_bookings <= 0;
    const active = selectedSlot === s.booking_time;
    return `
      <button type="button" class="slot-btn ${active ? 'active' : ''}" data-slot="${escapeHtml(s.booking_time)}" ${full ? 'disabled' : ''}>
        <span class="slot-time">${escapeHtml(s.booking_time)}</span>
        <span class="slot-left">余 ${s.remaining_guests} 位 / ${s.remaining_bookings} 单</span>
      </button>`;
  }).join('');
  list.querySelectorAll('.slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedSlot = btn.dataset.slot;
      renderSlots();
    });
  });
}

$('booking_date').addEventListener('change', loadAvailability);

// ===================== 顾客端：提交预订 =====================
$('booking-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('form-message');
  msg.textContent = '';
  msg.className = 'message';

  if (!selectedSlot) {
    msg.textContent = '请选择预订时段';
    msg.classList.add('error');
    return;
  }

  const payload = {
    customer_name: $('customer_name').value,
    phone: $('phone').value,
    booking_date: $('booking_date').value,
    booking_time: selectedSlot,
    guests: $('guests').value,
    note: $('note').value
  };

  try {
    const res = await api('/api/reservations', { method: 'POST', body: JSON.stringify(payload) });
    msg.textContent = `预订提交成功，编号 #${res.id}，状态：待确认，请等待店员确认`;
    msg.classList.add('success');
    e.target.reset();
    selectedSlot = '';
    loadAvailability();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('error');
  }
});

// ===================== 顾客端：查询我的预订 =====================
$('my-search').addEventListener('click', async () => {
  const phone = $('my_phone').value.trim();
  const date = $('my_date').value;
  const list = $('my-list');
  if (!phone || !date) { list.innerHTML = '<p class="empty">请填写手机号和日期</p>'; return; }
  try {
    const items = await api(`/api/my?phone=${encodeURIComponent(phone)}&date=${encodeURIComponent(date)}`);
    if (!items.length) { list.innerHTML = '<p class="empty">未查询到相关订单</p>'; return; }
    list.innerHTML = items.map((r) => `
      <article class="booking-item">
        <div class="booking-info">
          <span class="name">${escapeHtml(r.customer_name_masked)}</span>
          <div class="booking-meta">
            <span>日期：${escapeHtml(r.booking_date)}</span>
            <span>时段：${escapeHtml(r.booking_time)}</span>
            <span>人数：${r.guests} 人</span>
            <span class="status-tag ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
          </div>
        </div>
      </article>`).join('');
  } catch (err) {
    list.innerHTML = `<p class="empty">查询失败：${escapeHtml(err.message)}</p>`;
  }
});

// ===================== 管理端：登录 / 登出 =====================
function showLogin() {
  $('admin-login-card').classList.remove('hidden');
  $('admin-panel').classList.add('hidden');
}

function showPanel() {
  $('admin-login-card').classList.add('hidden');
  $('admin-panel').classList.remove('hidden');
  if (adminInfo) $('admin-name').textContent = `管理员：${escapeHtml(adminInfo.display_name || adminInfo.email)}`;
}

$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('login-message');
  msg.textContent = '';
  msg.className = 'message';
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: $('admin_email').value, password: $('admin_password').value })
    });
    token = res.access_token;
    adminInfo = res.admin;
    localStorage.setItem('rb_token', token);
    localStorage.setItem('rb_admin', JSON.stringify(adminInfo));
    showPanel();
    loadAdminAll();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('error');
  }
});

$('logout-btn').addEventListener('click', () => {
  token = '';
  adminInfo = null;
  localStorage.removeItem('rb_token');
  localStorage.removeItem('rb_admin');
  showLogin();
});

// ===================== 管理端：加载数据 =====================
async function loadAdminAll() {
  showPanel();
  loadStats();
  loadReservations();
  loadCapacity();
  loadAudit();
}

async function loadStats() {
  try {
    const s = await api('/api/admin/stats');
    $('stat-active').textContent = s.active_count;
    $('stat-guests').textContent = s.active_guests;
    $('stat-ratio').textContent = `${Math.round((s.capacity_ratio || 0) * 100)}%`;
    $('stat-pending').textContent = s.待确认;
    $('stat-confirmed').textContent = s.已确认;
    $('stat-cancelled').textContent = s.已取消;
  } catch (_err) { /* 统计失败不影响列表 */ }
}

async function loadReservations() {
  const list = $('booking-list');
  const status = $('filter-status').value;
  const date = $('filter-date').value;
  const q = $('filter-q').value.trim();
  const params = new URLSearchParams();
  if (status !== '全部') params.set('status', status);
  if (date) params.set('date', date);
  if (q) params.set('q', q);

  try {
    const items = await api(`/api/admin/reservations?${params.toString()}`);
    renderReservations(items);
  } catch (err) {
    list.innerHTML = `<p class="empty">加载失败：${escapeHtml(err.message)}</p>`;
  }
}

function renderReservations(items) {
  const list = $('booking-list');
  if (!items.length) { list.innerHTML = '<p class="empty">暂无预订记录</p>'; return; }

  list.innerHTML = items.map((r) => {
    const cancelled = r.status === '已取消';
    const actions = [];
    if (r.status === '待确认') {
      actions.push(
        `<button class="btn btn-sm btn-confirm" data-action="confirm" data-id="${r.id}">确认到店</button>`,
        `<button class="btn btn-sm btn-cancel" data-action="cancel" data-id="${r.id}">取消</button>`
      );
    } else if (r.status === '已确认') {
      actions.push(
        `<button class="btn btn-sm btn-confirm" data-action="done" data-id="${r.id}">标记完成</button>`,
        `<button class="btn btn-sm btn-cancel" data-action="cancel" data-id="${r.id}">取消</button>`
      );
    }
    actions.push(`<button class="btn btn-sm btn-delete" data-action="delete" data-id="${r.id}">删除</button>`);

    const reason = r.cancel_reason ? `<div class="booking-meta">取消原因：${escapeHtml(r.cancel_reason)}</div>` : '';
    return `
      <article class="booking-item ${cancelled ? 'cancelled' : ''}" data-phone="${escapeHtml(r.phone)}">
        <div class="booking-info">
          <span class="name">${escapeHtml(r.customer_name)}</span>
          <div class="booking-meta">
            <span>电话：<span class="phone-masked">${escapeHtml(maskPhone(r.phone))}</span> <button class="btn btn-sm btn-reveal" data-action="reveal" data-id="${r.id}">显示</button></span>
            <span>日期：${escapeHtml(r.booking_date)}</span>
            <span>时段：${escapeHtml(r.booking_time)}</span>
            <span>人数：${r.guests} 人</span>
            <span>提交时间：${formatTime(r.created_at)}</span>
          </div>
          ${r.note ? `<div class="booking-meta">备注：${escapeHtml(r.note)}</div>` : ''}
          ${reason}
          <div><span class="status-tag ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span></div>
        </div>
        <div class="booking-actions">${actions.join('')}</div>
      </article>`;
  }).join('');
}

// 列表操作
$('booking-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  const item = btn.closest('.booking-item');

  try {
    if (action === 'reveal') {
      const phoneEl = item.querySelector('.phone-masked');
      const full = item.dataset.phone;
      if (phoneEl.textContent.includes('*')) {
        await api(`/api/admin/reservations/${id}/reveal`, { method: 'POST' });
        phoneEl.textContent = full;
        btn.textContent = '隐藏';
      } else {
        phoneEl.textContent = maskPhone(full);
        btn.textContent = '显示';
      }
      return;
    }

    if (action === 'delete') {
      if (!confirm('确定删除这条预订吗？删除后不可恢复。')) return;
      await api(`/api/admin/reservations/${id}`, { method: 'DELETE' });
    } else {
      let status;
      let cancel_reason = null;
      if (action === 'confirm') status = '已确认';
      else if (action === 'done') status = '已完成';
      else if (action === 'cancel') {
        status = '已取消';
        cancel_reason = prompt('取消原因（选填）：') || null;
      }
      await api(`/api/admin/reservations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, cancel_reason })
      });
    }
    loadReservations();
    loadStats();
  } catch (err) {
    alert(err.message);
  }
});

['filter-status', 'filter-date'].forEach((id) => $(id).addEventListener('change', loadReservations));
$('filter-q').addEventListener('input', () => { clearTimeout(window._qTimer); window._qTimer = setTimeout(loadReservations, 300); });

// ===================== 管理端：容量配置 =====================
let capacityRows = [];

async function loadCapacity() {
  try {
    capacityRows = await api('/api/admin/capacity');
    $('capacity-body').innerHTML = capacityRows.map((c) => `
      <tr>
        <td>${escapeHtml(c.booking_time)}</td>
        <td><input type="number" min="1" max="500" data-field="max_guests" value="${c.max_guests}" /></td>
        <td><input type="number" min="1" max="200" data-field="max_bookings" value="${c.max_bookings}" /></td>
        <td><label><input type="checkbox" data-field="enabled" ${c.enabled ? 'checked' : ''} style="width:auto" /> 启用</label></td>
        <td></td>
      </tr>`).join('');
  } catch (err) {
    $('capacity-body').innerHTML = `<tr><td colspan="5" class="empty">加载失败：${escapeHtml(err.message)}</td></tr>`;
  }
}

$('capacity-save').addEventListener('click', async () => {
  const msg = $('capacity-message');
  msg.textContent = '';
  msg.className = 'message';
  const items = [...document.querySelectorAll('#capacity-body tr')].map((tr, i) => {
    const row = capacityRows[i];
    return {
      booking_time: row.booking_time,
      max_guests: tr.querySelector('[data-field="max_guests"]').value,
      max_bookings: tr.querySelector('[data-field="max_bookings"]').value,
      enabled: tr.querySelector('[data-field="enabled"]').checked
    };
  });
  try {
    await api('/api/admin/capacity', { method: 'PUT', body: JSON.stringify({ items }) });
    msg.textContent = '容量配置已保存';
    msg.classList.add('success');
    loadStats();
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('error');
  }
});

// ===================== 管理端：审计日志 =====================
async function loadAudit() {
  try {
    const logs = await api('/api/admin/audit-logs');
    $('audit-body').innerHTML = logs.map((l) => `
      <tr>
        <td>${formatTime(l.created_at)}</td>
        <td>${escapeHtml(l.actor_label)}</td>
        <td>${escapeHtml(l.action)}</td>
        <td>${escapeHtml(l.target || '')}</td>
        <td>${escapeHtml(l.detail || '')}</td>
      </tr>`).join('') || '<tr><td colspan="5" class="empty">暂无审计记录</td></tr>';
  } catch (_err) { /* 审计失败不阻塞 */ }
}

// ===================== 管理端：修改密码 =====================
$('password-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('password-message');
  msg.textContent = '';
  msg.className = 'message';
  try {
    await api('/api/admin/password', { method: 'POST', body: JSON.stringify({ password: $('new_password').value }) });
    msg.textContent = '密码已更新';
    msg.classList.add('success');
    $('new_password').value = '';
  } catch (err) {
    msg.textContent = err.message;
    msg.classList.add('error');
  }
});

// ===================== 初始化 =====================
(function init() {
  const { today, maxStr } = dateBounds();
  $('booking_date').min = today;
  $('booking_date').max = maxStr;
  $('booking_date').value = today;
  $('my_date').max = maxStr;

  if (token) {
    api('/api/admin/me').then(() => loadAdminAll()).catch(() => handleUnauthorized());
  } else {
    showLogin();
  }
})();
