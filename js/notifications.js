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
      title: i.title, body: i.body, date: i.createdAt, type: i.type, url: safeLink(i.link) }));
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
  // Supabase hiện chỉ cấp quyền đọc chat qua RPC cho thành viên.
  // Giữ nội dung trong bộ nhớ, chỉ lưu mốc đã đọc theo tài khoản trên máy.
  let chats = new Map(), chatRequest = null, filter = 'all', topic = 'all';
  const seenKey = uid => 'chatSeen:' + uid;
  function seen(group, id) {
    if (!session) return;
    const key = seenKey(session.user.id);
    const cursors = read(key, {});
    if (Number(id) <= (cursors[group] || 0)) return;
    cursors[group] = Number(id);
    localStorage.setItem(prefix + key, JSON.stringify(cursors));
    refresh();
  }
  document.addEventListener('webuy:chat-seen', e => {
    if (session && session.user.id === e.detail.uid) seen(e.detail.group, e.detail.id);
  });
  async function loadChat() {
    if (!session || chatRequest || document.hidden || API?.mode !== 'supabase' || window.WeBuyLan) return;
    const task = chatRequest = {};
    const next = new Map();
    try {
      const groups = [];
      for (let page = 1; ; page++) {
        const res = await API.groups.listOpen({ scope: 'mine', page, pageSize: 48 });
        if (task !== chatRequest) return;
        groups.push(...res.items);
        if (!res.items.length || page >= (res.totalPages || 1)) break;
      }
      const active = groups.filter(({group:g, myReservation:r}) =>
        ['OPEN','FULL','COMPLETED'].includes(g.status) &&
        (g.isCreator || ['HOLD','CONFIRMED','ORDERED'].includes(r?.status)));
      // Giới hạn số nhóm tải đồng thời.
      for (let i = 0; i < active.length; i += 3) {
        if (task !== chatRequest) return;
        await Promise.all(active.slice(i, i + 3).map(async ({group:g, product:p}) => {
          const previous = chats.get(g.id);
          const cursor = read(seenKey(session.user.id), {})[g.id];
          let after = previous?.after || Number(cursor) || 0;
          let item = previous?.item;
          try {
            while (task === chatRequest) {
              const res = await API.groups.messages(g.id, after);
              if (task !== chatRequest) return;
              const last = res.items.filter(m => !m.mine).at(-1);
              if (last) {
                const query = new URLSearchParams({id:p.id,group:g.id,chat:'1'});
                item = { id: `chat-${session.user.id}-${g.id}-${last.id}`, group:g.id, messageId:last.id, product:p.id,
                  title:p.name, body:`${last.name} · ${last.text.slice(0, 90)}${last.text.length > 90 ? '…' : ''}`,
                  date:last.createdAt, url:`product-detail.html?${query}#group-${g.id}` };
              }
              const end = Number(res.items.at(-1)?.id);
              if (!(end > after)) break;
              after = end;
              if (res.items.length < 100) break;
            }
            next.set(g.id, { after, item });
          } catch (err) {
            if (previous && ![401,403,404].includes(err?.status)) next.set(g.id, previous);
          }
        }));
      }
      if (task !== chatRequest) return;
      chats = next;
      refresh();
    } catch { /* Thử lại khi có mạng. */ }
    finally { if (task === chatRequest) chatRequest = null; }
  }
  const icons = {
    chat: '<path d="M4 4h16v12H9l-5 4zM8 9h8M8 12h5"/>',
    order: '<path d="m3 7 9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10M8 5l9 4"/>',
    rewards: '<circle cx="12" cy="12" r="9"/><path d="m7 9 2 6 3-5 3 5 2-6"/>',
    group: '<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6m1 2q4 1 4 6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>'
  };
  const labels = { chat:'Chat nhóm', order:'Đơn hàng', rewards:'Xu WeBuy', group:'Mua chung', info:'WeBuy' };
  function category(item) {
    if (item.group) return 'chat';
    const text = [item.type, item.title].join(' ');
    if (/xu|điểm danh|coin|game/i.test(text)) return 'rewards';
    if (/nhóm|group|suất/i.test(text)) return 'group';
    if (/đơn|order|thanh toán/i.test(text)) return 'order';
    return 'info';
  }
  const bell = document.createElement('button');
  bell.className = 'notice-bell'; bell.type = 'button'; bell.setAttribute('aria-haspopup','dialog');
  bell.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zM10 20a2 2 0 0 0 4 0"/></svg><span hidden></span>';
  actions.insertBefore(bell,actions.querySelector('.header-cart'));
  const panel = document.createElement('dialog'); panel.className = 'notice-panel'; panel.setAttribute('aria-labelledby','notice-title');
  panel.innerHTML = `<header><h2 id="notice-title">Thông báo <small></small></h2><button type="button" aria-label="Đóng">×</button></header>
    <div class="notice-tabs" role="group" aria-label="Lọc thông báo"><button data-view="all">Tất cả</button><button data-view="unread">Chưa đọc</button><button data-view="chat">Chat nhóm</button></div>
    <label class="notice-topic">Chủ đề
      <select><option value="all">Tất cả chủ đề</option><option value="order">Đơn hàng và thanh toán</option><option value="group">Mua chung</option><option value="bid">Đấu giá ngược</option><option value="rewards">Xu và ưu đãi</option><option value="community">Hỏi đáp và cộng đồng</option><option value="chat">Chat nhóm</option><option value="info">Thông tin khác</option></select>
    </label><div class="notice-list"></div><p role="alert" data-notice-error hidden></p><footer><button type="button" data-notice-read>Đọc tất cả</button><button type="button" data-notice-clear>Xóa tất cả</button></footer>`;
  document.body.append(panel);
  const errorMessage = panel.querySelector('[data-notice-error]');
  // Only active requests returned to this account by the existing list RPC.
  let bidItems = [], bidTask = null;
  async function checkBids() {
    if (!session || bidTask || document.hidden || API?.mode !== 'supabase' || window.WeBuyLan) return;
    const uid = session.user.id;
    const task = bidTask = {};
    try {
      const rows = await API.bids('list');
      if (bidTask !== task || session?.user.id !== uid) return;
      const key = 'bidDates:' + uid;
      const dates = read(key, {}) || {};
      const next = {};
      const now = new Date().toISOString();
      const alerts = [];
      for (const row of rows) {
        if (row.status !== 'open' || Date.parse(row.deadline) <= Date.now()) continue;
        const quotes = row.quotes || [];
        if (!row.mine && quotes.length) continue;
        for (const quote of row.mine ? quotes : [null]) {
          const id = ['bid',uid,row.id,quote?.id,quote?.price,quote?.leadTime].join(':');
          next[id] = dates[id] || now;
          alerts.unshift({id, bid:true, date:next[id],
            title: quote ? 'Báo giá cho ' + row.productType : 'Yêu cầu mua ' + row.productType,
            body: quote ? quote.seller + ' đề xuất ' + Number(quote.price).toLocaleString('vi-VN') + ' đ' :
              row.people + ' người, mục tiêu ' + Number(row.targetPrice).toLocaleString('vi-VN') + ' đ/sản phẩm',
            url:'reverse-bidding.html#' + (quote ? 'compare-' : 'seller-') + encodeURIComponent(row.id)});
        }
      }
      if (JSON.stringify(next) !== JSON.stringify(dates)) {
        try { localStorage.setItem(prefix+key, JSON.stringify(next)); } catch {}
      }
      if (JSON.stringify(alerts) !== JSON.stringify(bidItems)) {
        bidItems = alerts;
        refresh();
      }
    } catch { /* Keep the last successful list during a network interruption. */ }
    finally { if (task === bidTask) bidTask = null; }
  }
  window.addEventListener('focus', checkBids);
  document.addEventListener('visibilitychange', checkBids);
  document.addEventListener('webuy:bids-updated', checkBids);
  setInterval(checkBids, 15000);
  let items = [];
  function refresh() {
    const uid = read('uid',null), wallet = read('rewards',{}), now = new Date();
    const today = [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    const events = [...bidItems];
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
    const cursors = session ? read(seenKey(session.user.id), {}) : {};
    const chatItems = Array.from(chats.values(), row => row.item)
      .filter(item => item && flags[item.id] !== 'deleted')
      .map(item => ({...item, read: item.messageId <= (cursors[item.group] || 0)}));
    items = [...chatItems, ...server.filter(item => flags[item.id] !== 'deleted'),
      ...localItems.map(item => ({...item, read: flags[item.id] === 'read'}))]
      .sort((a,b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)   // mới nhất lên đầu, bất kể đã đọc hay chưa
      || Number(a.read) - Number(b.read));
    const unread = serverUnread + items.filter(item => !item.read && item.serverId == null).length;
    panel.querySelector('h2 small').textContent = unread ? `${unread} mới` : '';
    panel.querySelectorAll('[data-view]').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.view === filter));
    bell.setAttribute('aria-label',`Thông báo · ${unread} chưa đọc`);
    const badge = bell.querySelector('span'); badge.hidden = !unread; badge.textContent = unread > 9 ? '9+' : unread;
    const list = panel.querySelector('.notice-list');
    const focusId = document.activeElement?.dataset.id;
    const scroll = list.scrollTop;
    list.replaceChildren();
    for (const item of items) {
      if ((filter === 'unread' && item.read) || (filter === 'chat' && !item.group)) continue;
      const kind = category(item);
      const context = [item.type,item.title,item.url].join(' ');
      const subject = item.bid || /đấu giá|báo giá|reverse-bidding/i.test(context) ? 'bid'
        : /hoi-dap|cong-dong|câu hỏi|góp ý|liên hệ/i.test(context) ? 'community'
        : /voucher|ưu đãi/i.test(context) ? 'rewards' : kind;
      if (filter !== 'chat' && topic !== 'all' && subject !== topic) continue;
      const link = document.createElement('a');
      link.href = item.url; link.dataset.id = item.id; link.dataset.kind = kind;
      link.classList.toggle('unread', !item.read);
      link.innerHTML = `<span class="notice-icon"><svg viewBox="0 0 24 24" aria-hidden="true">${icons[kind]}</svg></span>
        <span class="notice-copy"><small></small><strong></strong></span>`;
      const copy = link.querySelector('.notice-copy');
      copy.querySelector('small').textContent = item.bid ? 'Đấu giá ngược' : labels[kind];
      copy.querySelector('strong').textContent = item.title;
      if (item.body) {
        const desc = document.createElement('span');
        desc.textContent = item.body;
        copy.append(desc);
      }
      if (item.date && Number.isFinite(Date.parse(item.date))) {
        const time = document.createElement('time');
        time.dateTime = item.date;
        time.textContent = new Date(item.date).toLocaleString('vi-VN', {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit'});
        copy.querySelector('small').append(time);
      }
      list.append(link);
      if (focusId === item.id) link.focus({preventScroll:true});
    }
    panel.querySelector('.notice-topic').hidden = filter === 'chat';
    if (!list.childElementCount) list.textContent = topic !== 'all' && filter !== 'chat' ? 'Không có thông báo phù hợp.' : filter === 'chat' ? 'Chưa có tin nhắn từ thành viên khác.' :
      filter === 'unread' ? 'Bạn đã đọc hết thông báo.' : 'Bạn chưa có thông báo.';
    list.scrollTop = scroll;
    panel.querySelector('[data-notice-read]').disabled = !!pendingMark || !unread;
    panel.querySelector('[data-notice-clear]').disabled = !!pendingMark || !items.length;
  }
  async function mark(selected, value, all = false) {
    if (pendingMark) return false;
    errorMessage.hidden = true;
    const ids = selected.filter(item => item.serverId != null && !item.read).map(item => item.serverId);
    if (API && session && ((all && serverUnread) || ids.length)) {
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
      if (item.group) seen(item.group, item.messageId);
      if ((!item.group && item.serverId == null) || value === 'deleted') flags[item.id] = value;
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
    if (!item || !await mark([item], 'read')) return;
    panel.close();
    if (item.group && window.WeBuyGroupCloud) return window.WeBuyGroupCloud.openChat(item.group, item.product);
    location.href = link.href;
  };
  panel.querySelector('.notice-topic select').onchange = e => {
    topic = e.target.value;
    refresh();
    panel.querySelector('.notice-list').scrollTop = 0;
  };
  panel.querySelector('.notice-tabs').onclick = e => {
    const btn = e.target.closest('[data-view]');
    if (btn) { filter = btn.dataset.view; refresh(); panel.querySelector('.notice-list').scrollTop = 0; }
  };
  bell.onclick = () => {
    if ([...document.querySelectorAll('[aria-modal="true"],dialog[open]')].some(el=>el.getClientRects().length)) return;
    filter = 'all'; refresh(); panel.showModal(); checkBids(); loadServer(); loadChat();
  };
  for (const name of ['webuy:wallet','webuy:groups']) document.addEventListener(name,refresh);
  document.addEventListener('webuy:notifications',loadServer);
  window.addEventListener('webuy:session', e => {
    const next = e.detail?.session || null;
    if (session?.user.id !== next?.user.id) {
      ++revision;
      pendingMark = null;
      bidItems = []; bidTask = null;
      server = []; chats.clear(); chatRequest = null;
      serverUnread = 0;
      errorMessage.hidden = true;
    }
    session = next;
    checkBids();
    loadChat(); refresh();
    loadServer();
  });
  window.addEventListener('storage',e=>{if (!e.key || ['groups','rewards','noticeFlags'].some(k=>e.key===prefix+k)) refresh();});
  window.addEventListener('storage', e => { if (session && e.key === prefix + seenKey(session.user.id)) refresh(); });
  window.addEventListener('focus',loadServer);
  document.addEventListener('visibilitychange', loadChat);
  setInterval(loadChat, 15000);
  setInterval(loadServer,60000);
  if (window.WeBuyAuthUI?.getSession) session = window.WeBuyAuthUI.getSession();
  refresh();
  checkBids(); loadServer(); loadChat();
})();
