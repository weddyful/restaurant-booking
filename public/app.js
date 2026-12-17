const form = document.getElementById('booking-form');
const listEl = document.getElementById('booking-list');
const messageEl = document.getElementById('form-message');
const filtersEl = document.getElementById('filters');

let currentStatus = '全部';

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  if (res.status === 204) return null;
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function renderList(items) {
  if (!items.length) {
    listEl.innerHTML = '<p class="empty">暂无预订记录</p>';
    return;
  }

  listEl.innerHTML = items.map((r) => {
    const cancelled = r.status === '已取消';
    const actions = [];

    if (r.status === '待确认') {
      actions.push(
        `<button class="btn btn-sm btn-confirm" data-action="confirm" data-id="${r.id}">确认到店</button>`,
        `<button class="btn btn-sm btn-cancel" data-action="cancel" data-id="${r.id}">取消预订</button>`
      );
    } else if (r.status === '已确认') {
      actions.push(
        `<button class="btn btn-sm btn-confirm" data-action="done" data-id="${r.id}">标记完成</button>`,
        `<button class="btn btn-sm btn-cancel" data-action="cancel" data-id="${r.id}">取消预订</button>`
      );
    }

    actions.push(`<button class="btn btn-sm btn-delete" data-action="delete" data-id="${r.id}">删除</button>`);

    return `
      <article class="booking-item ${cancelled ? 'cancelled' : ''}">
        <div class="booking-info">
          <span class="name">${escapeHtml(r.customer_name)}</span>
          <div class="booking-meta">
            <span>电话：${escapeHtml(r.phone)}</span>
            <span>日期：${escapeHtml(r.booking_date)}</span>
            <span>时段：${escapeHtml(r.booking_time)}</span>
            <span>人数：${r.guests} 人</span>
            <span>提交时间：${formatTime(r.created_at)}</span>
          </div>
          ${r.note ? `<div class="booking-meta">备注：${escapeHtml(r.note)}</div>` : ''}
          <div><span class="status-tag ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span></div>
        </div>
        <div class="booking-actions">${actions.join('')}</div>
      </article>
    `;
  }).join('');
}

async function loadList() {
  try {
    const query = currentStatus === '全部' ? '' : `?status=${encodeURIComponent(currentStatus)}`;
    const items = await api(`/api/reservations${query}`);
    renderList(items);
  } catch (err) {
    listEl.innerHTML = `<p class="empty">加载失败：${escapeHtml(err.message)}</p>`;
  }
}

async function loadStats() {
  try {
    const stats = await api('/api/reservations/stats');
    const set = (id, value) => { document.getElementById(id).textContent = value; };
    set('stat-total', stats.全部.count);
    set('stat-guests', stats.全部.guests);
    set('stat-pending', stats.待确认.count);
    set('stat-confirmed', stats.已确认.count);
    set('stat-done', stats.已完成.count);
    set('stat-cancelled', stats.已取消.count);
  } catch (_err) {
    // 统计加载失败不影响主流程
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  messageEl.textContent = '';
  messageEl.className = 'message';

  const payload = {
    customer_name: document.getElementById('customer_name').value,
    phone: document.getElementById('phone').value,
    booking_date: document.getElementById('booking_date').value,
    booking_time: document.getElementById('booking_time').value,
    guests: document.getElementById('guests').value,
    note: document.getElementById('note').value
  };

  try {
    await api('/api/reservations', { method: 'POST', body: JSON.stringify(payload) });
    messageEl.textContent = '预订提交成功';
    messageEl.classList.add('success');
    form.reset();
    loadList();
    loadStats();
  } catch (err) {
    messageEl.textContent = err.message;
    messageEl.classList.add('error');
  }
});

listEl.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;

  const { action, id } = btn.dataset;

  try {
    if (action === 'delete') {
      if (!confirm('确定删除这条预订吗？')) return;
      await api(`/api/reservations/${id}`, { method: 'DELETE' });
    } else {
      const statusMap = { confirm: '已确认', done: '已完成', cancel: '已取消' };
      await api(`/api/reservations/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: statusMap[action] })
      });
    }
    loadList();
    loadStats();
  } catch (err) {
    alert(err.message);
  }
});

filtersEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-btn');
  if (!btn) return;
  filtersEl.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  currentStatus = btn.dataset.status;
  loadList();
});

loadList();
loadStats();
