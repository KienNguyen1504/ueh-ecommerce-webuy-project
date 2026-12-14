/* WeBuy | Hồ sơ theo tài khoản đăng nhập (BUG-05, P1-04).
 * Chỉ chạy ở chế độ Supabase khi đã đăng nhập. Nghe sự kiện "webuy:session" do js/auth-ui.js phát
 * (auth-ui lo form hồ sơ và khối "Đơn hàng trên tài khoản"); file này đồng bộ phần còn lại:
 *  - Tên hiển thị + avatar ở cột trái theo hồ sơ trên server.
 *  - "Nhóm mua của tôi": list_open_groups(scope 'mine'), gồm cả nhóm đủ người / hết hạn.
 *  - "Đơn hàng": dùng danh sách đơn của tài khoản (list_my_orders), ẩn lịch sử đơn demo trên trình duyệt.
 *  - "Đã mua": sản phẩm trong các đơn đã thanh toán của tài khoản. "Đã xem gần đây" vẫn lưu trên thiết bị
 *    (DB chưa có bảng lịch sử xem) nên ghi rõ là theo thiết bị này.
 * Chưa đăng nhập: yêu cầu đăng nhập trước khi sửa hồ sơ. Bản demo vẫn dùng js/app.js.
 */
(() => {
  'use strict';
  if ((location.pathname.split('/').pop() || 'index.html') !== 'profile.html') return;
  const API = window.WeBuyAPI;
  if (!API || API.mode !== 'supabase' || window.WeBuyLan) return;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const byId = id => document.getElementById(id);
  const local = id => (window.WEBUY_PRODUCTS || []).find(p => String(p.id) === String(id)) || {};
  const initials = (name, email) => ((name || '').trim() || (email || 'W').split('@')[0]).split(/\s+/).slice(-2).map(x => x[0]).join('').toUpperCase().slice(0, 2);
  const detail = id => `product-detail.html?id=${encodeURIComponent(id)}`;

  const GROUP_STATE = {
    OPEN: ['open', 'Đang chờ thêm người'], FULL: ['open', 'Đủ chỗ · Chờ thanh toán'], COMPLETED: ['success', 'Đã chốt đơn nhóm'],
    EXPIRED: ['expired', 'Nhóm hết hạn'], CANCELLED: ['expired', 'Nhóm đã hủy']
  };
  const MY_SLOT = { HOLD: 'Giữ tạm · Chưa thanh toán', CONFIRMED: 'Chưa thanh toán', ORDERED: 'Đã đặt hàng', CANCELLED: 'Đã hủy suất', EXPIRED: 'Suất đã hết hạn' };
  const PAID = new Set(['PAID_DEMO', 'PAID']);

  // Không để khách lưu nhầm hồ sơ demo trên trang dùng tài khoản thật.
  const form = byId('profile-form');
  const gate = byId('profile-login');
  if (form) form.hidden = true;
  if (gate) gate.href = 'login.html?next=' + encodeURIComponent('profile.html' + location.search + location.hash);

  let session = null;
  let seq = 0;

  function paintIdentity(profile) {
    const name = profile?.name || session.user.email.split('@')[0];
    const greet = byId('profile-display-name');
    if (greet) greet.textContent = name;
    const avatar = byId('profile-avatar');
    if (avatar) avatar.textContent = initials(profile?.name, session.user.email);
    const sub = greet?.nextElementSibling;
    if (sub && sub.matches('p.muted')) sub.textContent = session.user.email;
  }

  // Một nơi duy nhất cho đơn hàng: khối của tài khoản. Ẩn lịch sử đơn demo cục bộ.
  function unifyOrders() {
    const demo = byId('my-orders');
    if (demo) demo.hidden = true;
    const account = byId('my-account-orders');
    if (account) {
      const h = account.querySelector('h2');
      if (h) h.textContent = 'Lịch sử đơn hàng';
      const eyebrow = account.querySelector('.eyebrow');
      if (eyebrow) eyebrow.innerHTML = '<span></span>Theo tài khoản của bạn';
    }
    document.querySelectorAll('.profile-links a[href="#my-orders"]').forEach(a => { a.href = '#my-account-orders'; });
  }

  function groupLine(item) {
    const g = item.group || {}, sp = item.product || {}, lp = local(sp.id ?? g.productId);
    const pid = String(sp.id ?? g.productId);
    const name = sp.name || lp.name || 'Sản phẩm';
    const ended = g.status === 'OPEN' && Date.parse(g.endsAt) <= Date.now();
    const [cls, label] = ended ? GROUP_STATE.EXPIRED : (GROUP_STATE[g.status] || ['open', g.status || '']);
    const slot = item.myReservation?.paid ? 'Đã thanh toán · Đã xác nhận suất'
      : MY_SLOT[item.myReservation?.status] || (g.isCreator ? 'Bạn tạo nhóm · Chưa giữ suất' : '');
    const href = `${detail(pid)}&group=${encodeURIComponent(g.id)}#group-${encodeURIComponent(g.id)}`;
    return `<div class="activity-line"><img data-product-image="${esc(pid)}" src="${esc(API.imageUrl(sp.image || lp.image))}" alt="">
      <div><a href="${detail(pid)}"><strong>${esc(name)}</strong></a>
      <small>Nhóm ${esc(String(g.id).slice(-6).toUpperCase())} · ${Number(g.confirmedCount) || 0}/${Number(g.capacity) || 0} đã thanh toán · ${money(sp.group ?? lp.group)}</small>
      <span class="group-state state-${cls}">${esc(label)}</span>${slot ? ` <small>${esc(slot)}</small>` : ''}</div>
      <a href="${href}">Chi tiết →</a></div>`;
  }

  async function paintGroups(my) {
    const box = byId('profile-groups');
    if (!box) return;
    box.setAttribute('aria-busy', 'true');
    try {
      const res = await API.groups.listOpen({ scope: 'mine', pageSize: 48 });
      if (my !== seq) return;
      const items = res?.items || [];
      box.innerHTML = items.length ? items.map(groupLine).join('')
        : '<p class="muted">Bạn chưa tham gia nhóm nào. <a href="groups.html">Xem nhóm đang mở →</a></p>';
    } catch (err) {
      if (my !== seq) return;
      box.innerHTML = `<p class="wb-error">${esc(API.ui.errorMessage(err))} <button type="button" class="wb-link-btn" data-profile-retry>Thử lại</button></p>`;
    } finally { box.removeAttribute('aria-busy'); }
  }

  const miniCard = (p, note = '') => `<a class="extras-card" href="${detail(p.id)}">
    <img src="${esc(p.image)}" alt="" loading="lazy"><span class="extras-card-name">${esc(p.name)}</span>
    <span class="extras-card-price"><strong>${money(p.price)}</strong></span>${note ? `<small>${esc(note)}</small>` : ''}</a>`;

  async function paintHistory(my) {
    const box = byId('profile-history');
    if (!box) return;
    let bought = [];
    let error = '';
    try {
      const orders = await API.orders.list(50);
      if (my !== seq) return;
      const seen = new Map();
      orders.filter(o => PAID.has(o.status)).forEach(o => (o.items || []).forEach(it => {
        const id = String(it.productId);
        if (!seen.has(id)) seen.set(id, { id, name: it.name || local(id).name, image: API.imageUrl(it.image || local(id).image), price: it.unitPrice, at: o.paidAt || o.createdAt });
      }));
      bought = [...seen.values()];
    } catch (err) {
      if (my !== seq) return;
      error = API.ui.errorMessage(err);
    }
    const recent = (window.WeBuyExtras?.recent?.() || []).map(p => ({ ...p, price: p.group }));
    box.innerHTML = `<h2>Đã mua</h2>${error ? `<p class="wb-error">${esc(error)}</p>`
        : bought.length ? `<div class="extras-grid">${bought.slice(0, 8).map(p => miniCard(p, 'Mua lại')).join('')}</div>`
        : '<p class="muted">Tài khoản chưa có đơn hàng đã thanh toán.</p>'}
      <h2>Sản phẩm đã xem gần đây <small class="muted">(trên thiết bị này)</small></h2>${recent.length ? `<div class="extras-grid">${recent.slice(0, 8).map(p => miniCard(p)).join('')}</div>` : '<p class="muted">Bạn chưa xem sản phẩm nào.</p>'}`;
  }

  const invite = byId('invite-friend');
  async function showInvite(my) {
    try {
      const code = await API.groups.inviteLink();
      if (my !== seq || !code) return;
      byId('invite-code').textContent = code;
      byId('invite-url').value = new URL('login.html?tab=signup&ref=' + encodeURIComponent(code), location.href).href;
      invite.hidden = false;
    } catch { /* A failed invitation request must not interrupt profile loading. */ }
  }
  byId('invite-copy')?.addEventListener('click', async () => {
    const field = byId('invite-url');
    try {
      await navigator.clipboard.writeText(field.value);
      byId('invite-feedback').textContent = 'Đã sao chép link mời bạn mới.';
    } catch {
      field.select();
      byId('invite-feedback').textContent = 'Hãy sao chép liên kết đang chọn.';
    }
  });

  function sync(detailData) {
    session = detailData?.session || null;
    document.body.classList.toggle('profile-account-mode', !!session);
    const my = ++seq;
    if (invite) {
      invite.hidden = true;
      byId('invite-code').textContent = '';
      byId('invite-url').value = '';
      if (session) void showInvite(my);
    }
    if (gate) gate.hidden = !!session;
    if (form) form.hidden = !session;
    if (!session) return;
    paintIdentity(detailData.profile);
    unifyOrders();
    void paintGroups(my);
    void paintHistory(my);
  }

  window.addEventListener('webuy:session', e => sync(e.detail));
  // Phiên có thể đã được tải xong trước script defer này.
  if (window.WeBuyAuthUI) sync({ session: window.WeBuyAuthUI.getSession(), profile: window.WeBuyAuthUI.getProfile() });
  document.addEventListener('click', e => {
    if (e.target.closest('[data-profile-retry]') && session) void paintGroups(seq);
  });
  // Quay lại tab: tải lại nhóm (số người thay đổi theo thời gian thực)
  document.addEventListener('visibilitychange', () => { if (!document.hidden && session) void paintGroups(seq); });

  window.WeBuyProfileAccount = { active: () => !!session };
  if (window.WeBuyAuthUI?.getSession?.()) sync({ session: window.WeBuyAuthUI.getSession(), profile: window.WeBuyAuthUI.getProfile() });
})();
