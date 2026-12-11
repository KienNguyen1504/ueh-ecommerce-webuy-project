// Chuông thông báo trên header: gộp thông báo SERVER (bảng notifications qua WeBuyAPI: đơn hàng,
// nhóm mua, Xu, seller) với nhắc nhở demo trên trình duyệt (điểm danh, ví Xu local, nhóm local).
// Đã đăng nhập: đọc/đánh dấu đã đọc trên server, nên đăng nhập máy khác vẫn thấy cùng trạng thái.
(() => {
  const actions = document.querySelector('.header-actions');
  if (!actions) return;
  const prefix = 'webuy_demo_v2_';
  const API = window.WeBuyAPI;
  let session = null;
  let server = [];                       // thông báo server của tài khoản đang đăng nhập
  let serverUnread = 0;
  let revision = 0;
  let pendingMark = null;
  // Chỉ mở trang nội bộ của WeBuy (giống ràng buộc cột link trong bảng notifications)
  const safeLink = link => /^[a-z0-9-]+\.html([?#][A-Za-z0-9=&#_.%-]*)?$/i.test(link || '') ? link : 'profile.html';
  function applyServer(result) {
    serverUnread = result.unread;
    server = result.items.map(i => ({ id: 'srv-' + i.id, serverId: i.id, read: i.read,
      title: i.title + (i.body ? ' · ' + i.body : ''), url: safeLink(i.link) }));
  }
  async function loadServer() {
    if (!API || !session || pendingMark) return;
    const current = ++revision;
    try {
      const result = await API.notifications.list(20);
      if (current !== revision) return;
      applyServer(result);
      refresh();
    } catch { /* Giữ trạng thái đã xác nhận đến lần tải thành công tiếp theo. */ }
  }
  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; } catch { return fallback; }
  }
  const bell = document.createElement('button');
  bell.className = 'notice-bell'; bell.type = 'button'; bell.setAttribute('aria-haspopup','dialog');
  bell.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zM10 20a2 2 0 0 0 4 0"/></svg><span hidden></span>';
  actions.insertBefore(bell,actions.querySelector('.header-cart'));
  const panel = document.createElement('dialog'); panel.className = 'notice-panel'; panel.setAttribute('aria-labelledby','notice-title');
  panel.innerHTML = `<header><div><small>WeBuy</small><h2 id="notice-title">Thông báo</h2></div><button type="button" aria-label="Đóng">×</button></header>
    <div class="notice-list"></div><p role="alert" data-notice-error hidden></p><footer><button type="button" data-notice-read>Đọc tất cả</button><button type="button" data-notice-clear>Xóa tất cả</button></footer>`;
  document.body.append(panel);
  const errorMessage = panel.querySelector('[data-notice-error]');
  let items = [];
  function refresh() {
    const uid = read('uid',null), wallet = read('rewards',{}), now = new Date();
    const today = [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const events = [];
    if (!wallet.lastCheckin || wallet.lastCheckin < today) events.push({id:'daily-'+today,title:'Bạn còn lượt điểm danh hôm nay',url:'profile.html#profile-coins'});
    for (const h of (wallet.history || []).slice().reverse()) {
      events.push({id:JSON.stringify([h.time,h.note,h.balance]),title:h.note + ' · ' + (h.amount>0?'+':'') + h.amount + ' xu',url:'profile.html#profile-coins'});
    }
    const groupHistory = read('groupNotices',{});
    let changed = false;
    for (const g of read('groups',[]).filter(g => g.members?.includes(uid))) {
      const p = window.WEBUY_PRODUCTS?.find(p => p.id === g.productId);
      if (!p) continue;
      const left = g.need - g.members.length - (g.demoCount || 0);
      const state = left <= 0 ? 'Đã đủ người' : now >= g.endsAt ? 'Đã hết hạn' : left === 1 ? 'Chỉ còn thiếu 1 người' : '';
      const id = g.id+'-'+state;
      if (state && !groupHistory[id]) {
        groupHistory[id] = {id,title:p.name+' · '+state,url:'product-detail.html?id='+encodeURIComponent(p.id)+'&group='+encodeURIComponent(g.id)+'#group-'+encodeURIComponent(g.id)};
        changed = true;
      }
    }
    events.push(...Object.values(groupHistory).reverse());
    if (changed) localStorage.setItem(prefix+'groupNotices', JSON.stringify(groupHistory));
    const flags = read('noticeFlags',{});
    const localItems = events.filter(item => flags[item.id] !== 'deleted');
    items = [...server.filter(item => flags[item.id] !== 'deleted'), ...localItems];
    const unread = serverUnread + localItems.filter(item => flags[item.id] !== 'read').length;
    bell.setAttribute('aria-label',`Thông báo · ${unread} chưa đọc`);
    const badge = bell.querySelector('span'); badge.hidden = !unread; badge.textContent = unread > 9 ? '9+' : unread;
    const list = panel.querySelector('.notice-list');
    list.replaceChildren();
    for (const item of items) {
      const link = document.createElement('a'); link.href = item.url; link.textContent = item.title; link.dataset.id = item.id;
      link.classList.toggle('unread',(item.serverId != null ? !item.read : flags[item.id] !== 'read')); list.append(link);
    }
    if (!items.length) list.textContent = 'Bạn chưa có thông báo.';
    panel.querySelector('[data-notice-read]').disabled = !!pendingMark || !unread;
    panel.querySelector('[data-notice-clear]').disabled = !!pendingMark || !items.length;
  }
  async function mark(selected, value, all = false) {
    if (pendingMark) return false;
    errorMessage.hidden = true;
    const ids = selected.filter(item => item.serverId != null && !item.read).map(item => item.serverId);
    if (API && session && (all || ids.length)) {
      const operation = {};
      pendingMark = operation;
      ++revision;
      refresh();
      try {
        const result = all ? await API.notifications.markRead() : await API.notifications.markRead(ids);
        if (pendingMark !== operation) return false;
        applyServer(result);
      } catch {
        if (pendingMark === operation) {
          errorMessage.textContent = 'Chưa lưu được trạng thái đã đọc. Bạn thử lại nhé.';
          errorMessage.hidden = false;
        }
        return false;
      } finally {
        if (pendingMark === operation) { pendingMark = null; refresh(); }
      }
    }
    const flags = read('noticeFlags',{});
    for (const item of selected) {
      if (item.serverId == null || value === 'deleted') flags[item.id] = value;
    }
    localStorage.setItem(prefix+'noticeFlags',JSON.stringify(flags));
    refresh();
    return true;
  }
  panel.querySelector('header button').onclick = () => panel.close();
  panel.querySelector('[data-notice-read]').onclick = () => mark(items, 'read', true);
  panel.querySelector('[data-notice-clear]').onclick = () => mark(items, 'deleted');
  panel.querySelector('.notice-list').onclick = async e => {
    const link = e.target.closest('a');
    if (!link) return;
    e.preventDefault();
    const item = items.find(i => i.id === link.dataset.id);
    if (item && await mark([item], 'read')) location.href = link.href;
  };
  bell.onclick = () => {
    if ([...document.querySelectorAll('[aria-modal="true"],dialog[open]')].some(el=>el.getClientRects().length)) return;
    refresh(); panel.showModal(); loadServer();
  };
  for (const name of ['webuy:wallet','webuy:groups']) document.addEventListener(name,refresh);
  document.addEventListener('webuy:notifications',loadServer);
  window.addEventListener('webuy:session', e => {
    const next = e.detail?.session || null;
    if (session?.user.id !== next?.user.id) {
      ++revision;
      pendingMark = null;
      server = [];
      serverUnread = 0;
      errorMessage.hidden = true;
    }
    session = next;
    refresh();
    loadServer();
  });
  window.addEventListener('storage',e=>{if (!e.key || ['groups','rewards','noticeFlags'].some(k=>e.key===prefix+k)) refresh();});
  window.addEventListener('focus',loadServer);
  setInterval(loadServer,60000);
  if (window.WeBuyAuthUI?.getSession) session = window.WeBuyAuthUI.getSession();
  refresh();
  loadServer();
})();
