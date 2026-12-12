/* WeBuy | Admin Center (QC V2 P0-10).
 * Supabase: mọi thao tác gọi RPC admin_* — server kiểm tra role admin, buyer/seller nhận 403.
 * Demo (mock): đọc dữ liệu thật đang lưu trong trình duyệt (đơn, nhóm, voucher, đánh giá). Không có quyền admin thật,
 * không tạo số liệu giả: mọi KPI tính từ dữ liệu đang có.
 */
(() => {
  'use strict';
  const root = document.getElementById('admin-root');
  if (!root) return;
  const API = window.WeBuyAPI;
  const cloud = API && API.mode === 'supabase';
  const X = () => window.WeBuyExtras;
  const P = 'webuy_demo_v2_';
  const get = (k, f) => { try { const v = localStorage.getItem(P + k); return v ? JSON.parse(v) : f; } catch { return f; } };
  const put = (k, v) => localStorage.setItem(P + k, JSON.stringify(v));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = v => v ? new Date(v).toLocaleString('vi-VN') : '–';
  const products = () => window.WEBUY_PRODUCTS || [];
  const FUL = { UNFULFILLED: 'Chưa xử lý', WAITING_PICKUP: 'Chờ lấy hàng', SHIPPING: 'Đang giao', DELIVERED: 'Đã giao', RETURNED: 'Đã hoàn trả' };
  const ORDER = { PENDING: 'Chờ thanh toán', PAID_DEMO: 'Đã thanh toán', CANCELLED: 'Đã hủy', REFUNDED_DEMO: 'Đã hoàn tiền', demo: 'Đơn hàng', cancelled: 'Đã hủy' };
  const NEXT = { WAITING_PICKUP: 'SHIPPING', SHIPPING: 'DELIVERED' };
  let tab = 'dashboard';
  const prodFilter = { q: '', status: '' };
  let productCache = new Map(), categoryCache = [];
  const BADGES = ['Nổi bật', 'Đề xuất', 'Được yêu thích', 'Được quan tâm', 'Mới', 'Tiết kiệm', 'Quà tặng', 'Tiện dụng'];
  const note = document.getElementById('admin-mode-note');
  const errText = err => cloud ? API.ui.errorMessage(err) : (err.message || 'Có lỗi xảy ra.');
  const table = (head, rows) => `<div class="admin-table-wrap"><table class="admin-table"><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${head.length}" class="muted">Chưa có dữ liệu.</td></tr>`}</tbody></table></div>`;
  const kpi = (label, value, sub = '') => `<div class="admin-kpi"><span>${label}</span><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;

  /* ---------------- Nguồn dữ liệu demo (mock) ---------------- */
  const local = {
    orders: () => get('orders', []).map(o => ({ ...o, status: o.status === 'cancelled' ? 'CANCELLED' : 'PAID_DEMO', fulfillmentStatus: o.status === 'cancelled' ? 'UNFULFILLED' : (o.fulfillmentStatus || 'WAITING_PICKUP'), createdAt: o.createdAt || null })),
    dashboard() {
      const orders = this.orders(), paid = orders.filter(o => o.status === 'PAID_DEMO');
      const qty = {};
      paid.forEach(o => (o.items || []).forEach(it => { qty[it.productId] = (qty[it.productId] || 0) + Number(it.quantity || 1); }));
      const groups = get('groups', []);
      return {
        revenue: paid.reduce((s, o) => s + Number(o.total || 0), 0),
        orders: { total: orders.length, paid: paid.length, cancelled: orders.length - paid.length,
          waitingPickup: paid.filter(o => o.fulfillmentStatus === 'WAITING_PICKUP').length, shipping: paid.filter(o => o.fulfillmentStatus === 'SHIPPING').length,
          delivered: paid.filter(o => o.fulfillmentStatus === 'DELIVERED').length, pending: 0, refunded: 0 },
        customers: new Set(orders.map(o => o.shipping?.phone)).size,
        bestSellers: Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, q]) => ({ productId: id, name: products().find(p => p.id === id)?.name || id, quantity: q, revenue: null })),
        groups: { open: groups.filter(g => Date.now() < g.endsAt && ((g.demoCount || 0) + (g.members || []).length) < g.need).length, full: 0, completed: 0 },
        vouchers: { active: X().vouchers().filter(v => v.active).length, redemptions: X().redemptions().filter(r => r.status === 'USED').length },
        products: { published: products().length, outOfStock: 0 }
      };
    },
    setFulfillment(id, status) {
      const list = get('orders', []);
      const o = list.find(x => x.id === id);
      if (!o || o.status === 'cancelled') throw new Error('Đơn không tồn tại hoặc đã hủy.');
      if (NEXT[o.fulfillmentStatus || 'WAITING_PICKUP'] !== status) throw new Error('Chuyển trạng thái giao hàng không hợp lệ.');
      o.fulfillmentStatus = status;
      put('orders', list);
    }
  };

  /* ---------------- Các tab ---------------- */
  const views = {
    async dashboard() {
      const d = cloud ? await API.admin.dashboard() : local.dashboard();
      return `<div class="admin-kpis">${kpi('Doanh thu đã thanh toán', money(d.revenue), cloud ? '30 ngày gần nhất' : 'Đơn chưa hủy')}
        ${kpi('Số đơn', d.orders.total, `${d.orders.paid} đã thanh toán · ${d.orders.cancelled} đã hủy`)}
        ${kpi('Chờ giao', d.orders.waitingPickup, `${d.orders.shipping} đang giao · ${d.orders.delivered} đã giao`)}
        ${kpi('Khách đặt hàng', d.customers)}${kpi('Nhóm đang mở', d.groups.open, cloud ? `${d.groups.full} đã đủ · ${d.groups.completed} hoàn tất` : '')}
        ${kpi('Voucher đang chạy', d.vouchers.active, `${d.vouchers.redemptions} lượt dùng`)}${kpi('Sản phẩm đang bán', d.products.published, cloud ? `${d.products.outOfStock} hết hàng` : '')}</div>
        <h2>Bán chạy</h2>${table(['Sản phẩm', 'Số lượng', 'Doanh thu'], d.bestSellers.map(b => `<tr><td>${esc(b.name)}</td><td>${b.quantity}</td><td>${b.revenue == null ? '–' : money(b.revenue)}</td></tr>`))}`;
    },
    async orders() {
      const list = cloud ? (await API.admin.orders({ limit: 100 })).items : local.orders().reverse();
      return table(['Mã đơn', 'Ngày', 'Khách', 'Tổng', 'Thanh toán', 'Giao hàng', ''], list.map(o => `<tr><td>${esc(o.id)}</td><td>${date(o.createdAt) === '–' ? esc(o.date || '–') : date(o.createdAt)}</td>
        <td>${esc(o.shipping?.name)}</td><td>${money(o.total)}${o.voucherCode ? `<small> · ${esc(o.voucherCode)}</small>` : ''}</td><td>${esc(ORDER[o.status] || o.status)}</td>
        <td>${esc(FUL[o.fulfillmentStatus] || o.fulfillmentStatus)}</td><td class="admin-actions">
        ${o.status === 'PAID_DEMO' && NEXT[o.fulfillmentStatus] ? `<button class="btn btn-outline btn-sm" data-ship="${esc(o.id)}" data-next="${NEXT[o.fulfillmentStatus]}">→ ${FUL[NEXT[o.fulfillmentStatus]]}</button>` : ''}
        ${cloud && ['PENDING', 'PAID_DEMO'].includes(o.status) ? `<button class="plain-danger" data-admin-cancel="${esc(o.id)}">${o.status === 'PAID_DEMO' ? 'Hoàn tiền' : 'Hủy'}</button>` : ''}</td></tr>`));
    },
    async products() {
      if (!cloud) {
        const list = products();
        return `<p class="muted">Danh sách đọc từ catalog. Thêm/sửa/lưu trữ sản phẩm cần chế độ Supabase và tài khoản admin.</p>
          ${table(['ID', 'Sản phẩm', 'Danh mục', 'Giá lẻ', 'Giá nhóm'], list.map(p => `<tr><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${money(p.retail)}</td><td>${money(p.group)}</td></tr>`))}`;
      }
      // BUG-06: CRUD sản phẩm. Sửa toàn bộ thông tin qua form; xóa mềm = Lưu trữ (status hidden)
      const [list, cats] = await Promise.all([API.admin.products({ q: prodFilter.q || null, status: prodFilter.status || null, limit: 300 }), API.products.categories()]);
      categoryCache = cats;
      productCache = new Map(list.map(p => [String(p.id), p]));
      const STATUS = { published: 'Đang bán', hidden: 'Đã lưu trữ', draft: 'Nháp' };
      return `<div class="admin-toolbar">
          <button class="btn btn-primary" type="button" data-product-new>+ Thêm sản phẩm</button>
          <form class="admin-filter" id="product-filter" role="search">
            <label>Tìm<input name="q" value="${esc(prodFilter.q)}" placeholder="Tên hoặc mã SP"></label>
            <label>Trạng thái<select name="status"><option value="">Tất cả</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${prodFilter.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
            <button class="btn btn-outline btn-sm" type="submit">Lọc</button>
          </form>
        </div>
        <div id="product-editor-slot"></div>
        <p class="muted">${list.length} sản phẩm. "Lưu trữ" ẩn sản phẩm khỏi cửa hàng (xóa mềm), đơn hàng cũ vẫn giữ nguyên; bấm "Khôi phục" để bán lại.</p>
        ${table(['Ảnh', 'Sản phẩm', 'Danh mục', 'Giá lẻ / nhóm', 'Tồn', 'Trạng thái', ''], list.map(p => `<tr>
          <td><img class="admin-thumb" data-product-image="${esc(p.id)}" src="${esc(API.imageUrl(p.image, p.id))}" alt="" width="48" height="48" loading="lazy"></td>
          <td><strong>${esc(p.name)}</strong><br><small>${esc(p.id)}${p.badge ? ` · ${esc(p.badge)}` : ''}${p.store?.name ? ` · ${esc(p.store.name)}` : ''}</small></td>
          <td>${esc(p.category)}</td><td>${money(p.retail)}<br><small>${money(p.group)} · từ ${p.minMembers} người</small></td>
          <td>${p.stock?.available ?? 0}</td><td>${esc(STATUS[p.status] || p.status)}</td>
          <td class="admin-actions"><button class="btn btn-outline btn-sm" type="button" data-product-edit="${esc(p.id)}">Sửa</button>
            ${p.status === 'hidden' ? `<button class="btn btn-outline btn-sm" type="button" data-product-status="${esc(p.id)}" data-status="published">Khôi phục</button>`
              : `<button class="plain-danger" type="button" data-product-status="${esc(p.id)}" data-status="hidden">Lưu trữ</button>`}</td></tr>`))}`;
    },
    async categories() {
      const list = cloud ? await API.products.categories() : (window.WEBUY_CATEGORIES || []).map(c => ({ ...c, count: products().filter(p => p.category === c.name).length }));
      return `${cloud ? `<form class="admin-form" id="category-form"><label>Mã<input name="id" required pattern="[a-z0-9-]{2,40}" placeholder="the-thao"></label>
          <label>Tên<input name="name" required maxlength="60" placeholder="Thể thao"></label><label>Thứ tự<input name="sort" type="number" value="10"></label>
          <button class="btn btn-primary" type="submit">Lưu danh mục</button></form>` : '<p class="muted">danh mục đọc từ js/catalog-data.js. Thêm/sửa danh mục cần chế độ Supabase.</p>'}
        ${table(['Mã', 'Tên', 'Số sản phẩm', ''], list.map(c => `<tr><td>${esc(c.id)}</td><td>${esc(c.name)}</td><td>${c.count}</td>
          <td class="admin-actions">${cloud ? `<button class="btn btn-outline btn-sm" type="button" data-edit-category="${esc(c.id)}" data-name="${esc(c.name)}" data-sort="${esc(c.sort ?? c.sortOrder ?? 0)}">Sửa</button>
            <button class="plain-danger" data-del-category="${esc(c.id)}" ${c.count ? 'disabled title="Còn sản phẩm"' : ''}>Xóa</button>` : ''}</td></tr>`))}`;
    },
    async vouchers() {
      const list = cloud ? await API.admin.vouchers() : X().vouchers().map(v => ({ ...v, usedCount: X().redemptions().filter(r => r.code === v.code && r.status === 'USED').length }));
      return `<form class="admin-form" id="voucher-form">
          <label>Mã<input name="code" required pattern="[A-Za-z0-9_-]{3,30}" placeholder="TET2027"></label>
          <label>Loại<select name="kind"><option value="percent">Phần trăm</option><option value="fixed">Số tiền</option></select></label>
          <label>Giá trị<input name="value" type="number" min="1" required></label><label>Giảm tối đa<input name="maxDiscount" type="number" min="1"></label>
          <label>Đơn tối thiểu<input name="minOrder" type="number" min="0" value="0"></label>
          <label>Đối tượng<select name="audience"><option value="all">Tất cả</option><option value="new_customer">Khách mới</option></select></label>
          <label>Hết hạn<input name="endsAt" type="date" required></label><label>Tổng lượt<input name="usageLimit" type="number" min="1"></label>
          <label>Lượt/người<input name="perUserLimit" type="number" min="1" value="1"></label>
          <label class="hub-check"><input name="active" type="checkbox" checked> Đang bật</label>
          <label class="admin-wide">Mô tả<input name="description" maxlength="200"></label>
          <button class="btn btn-primary" type="submit">Lưu voucher</button></form>
        ${table(['Mã', 'Ưu đãi', 'Điều kiện', 'Hạn', 'Đã dùng', 'Trạng thái'], list.map(v => `<tr><td><strong>${esc(v.code)}</strong><br><small>${esc(v.description)}</small></td>
          <td>${v.kind === 'percent' ? `${v.value}%${v.maxDiscount ? ` (tối đa ${money(v.maxDiscount)})` : ''}` : money(v.value)}</td>
          <td>Từ ${money(v.minOrder)}${v.audience === 'new_customer' ? ' · khách mới' : ''}</td><td>${date(v.endsAt)}</td>
          <td>${v.usedCount}${v.usageLimit ? `/${v.usageLimit}` : ''} · ${v.perUserLimit}/người</td><td>${v.active ? 'Bật' : 'Tắt'}</td></tr>`))}`;
    },
    async groups() {
      if (cloud) {
        const list = await API.admin.groups();
        return table(['Sản phẩm', 'Khu vực', 'Thành viên', 'Trạng thái', 'Hết hạn'], list.map(g => `<tr><td>${esc(g.productName)}</td><td>${esc(g.group.regionCode)}</td>
          <td>${g.group.occupied}/${g.group.capacity}</td><td>${esc(g.group.status)}</td><td>${date(g.group.endsAt)}</td></tr>`));
      }
      return table(['Sản phẩm', 'Khu vực', 'Thành viên', 'Trạng thái', 'Hết hạn'], get('groups', []).map(g => {
        const n = (g.demoCount || 0) + (g.members || []).length;
        return `<tr><td>${esc(products().find(p => p.id === g.productId)?.name || g.productId)}${g.isDemo ? ' <small>(mẫu)</small>' : ''}</td><td>${esc(g.regionCode || 'all')}</td>
          <td>${n}/${g.need}</td><td>${Date.now() > g.endsAt ? 'EXPIRED' : n >= g.need ? 'FULL' : 'OPEN'}</td><td>${date(g.endsAt)}</td></tr>`;
      }));
    },
    async users() {
      if (!cloud) return '<p class="muted">Quản lý người dùng và phân quyền chỉ có ở chế độ Supabase (tài khoản thật).</p>';
      const list = await API.admin.users();
      return table(['Email', 'Họ tên', 'Vai trò', 'Cửa hàng', 'Đơn', 'Xu', ''], list.map(u => `<tr><td>${esc(u.email)}</td><td>${esc(u.name)}</td>
        <td><select data-role-user="${esc(u.id)}">${['buyer', 'seller', 'admin'].map(r => `<option ${u.role === r ? 'selected' : ''}>${r}</option>`).join('')}</select></td>
        <td>${esc(u.storeName || '–')}</td><td>${u.orderCount}</td><td>${u.coins ?? 0}</td><td><button class="btn btn-outline btn-sm" data-save-role="${esc(u.id)}">Lưu</button></td></tr>`));
    },
    async reviews() {
      const list = cloud ? await API.admin.reviews() : get('reviews', []).map(r => ({ ...r, productName: products().find(p => p.id === r.productId)?.name, createdAt: r.at }));
      return table(['Sản phẩm', 'Sao', 'Nội dung', 'Ngày', 'Trạng thái', ''], list.map(r => `<tr><td>${esc(r.productName)}</td><td>${r.rating}★</td><td>${esc(r.content)}</td>
        <td>${date(r.createdAt)}</td><td>${r.status === 'hidden' ? 'Đã ẩn' : 'Hiển thị'}</td>
        <td><button class="btn btn-outline btn-sm" data-review="${esc(r.id)}" data-status="${r.status === 'hidden' ? 'visible' : 'hidden'}">${r.status === 'hidden' ? 'Hiện lại' : 'Ẩn'}</button></td></tr>`));
    }
  };

  /* ---------------- BUG-06: form thêm / sửa sản phẩm ---------------- */
  function productEditor(p) {
    const slot = document.getElementById('product-editor-slot');
    if (!slot) return;
    const isNew = !p;
    p = p || { status: 'draft', minMembers: 3, stock: { available: 0 } };
    slot.innerHTML = `<form class="admin-form admin-product-form" id="product-form" aria-labelledby="product-form-title" novalidate>
        <h2 class="admin-wide" id="product-form-title">${isNew ? 'Thêm sản phẩm mới' : `Sửa sản phẩm ${esc(p.id)}`}</h2>
        <input type="hidden" name="id" value="${esc(isNew ? '' : p.id)}">
        <label class="admin-wide">Tên sản phẩm *<input name="name" required minlength="2" maxlength="120" value="${esc(p.name || '')}"></label>
        <label>Danh mục *<select name="category" required>${categoryCache.map(c => `<option value="${esc(c.id)}" ${(p.categoryId || '') === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label>Giá mua lẻ *<input name="retail" type="number" min="1" step="1000" required value="${esc(p.retail ?? '')}"></label>
        <label>Giá mua chung *<input name="group" type="number" min="1" step="1000" required value="${esc(p.group ?? '')}"></label>
        <label>Số người tối thiểu<input name="minMembers" type="number" min="2" max="50" value="${esc(p.minMembers ?? 3)}"></label>
        <label>Tồn kho<input name="stock" type="number" min="0" max="100000" value="${esc(p.stock?.available ?? 0)}"></label>
        <label>Nhãn / collection<input name="badge" maxlength="40" list="admin-badges" value="${esc(p.badge || '')}" placeholder="Nổi bật"></label>
        <datalist id="admin-badges">${BADGES.map(b => `<option value="${esc(b)}">`).join('')}</datalist>
        <label>Trạng thái<select name="status">${[['draft', 'Nháp'], ['published', 'Đang bán'], ['hidden', 'Lưu trữ']].map(([k, v]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="admin-wide">Mô tả<textarea name="description" rows="3" maxlength="2000">${esc(p.description || '')}</textarea></label>
        <div class="admin-wide admin-image-row">
          <img class="admin-thumb admin-thumb-lg" data-image-preview data-product-image="${esc(p.id)}" src="${esc(API.imageUrl(p.image, p.id))}" alt="Ảnh sản phẩm" width="96" height="96">
          <label>Ảnh (JPG/PNG/WebP, tối đa 2 MB)<input name="imageFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
          <input type="hidden" name="image" value="${esc(p.image || '')}">
          ${p.image ? `<small class="muted">Đang dùng: ${esc(p.image)}</small>` : ''}
        </div>
        <p class="admin-wide form-error" data-product-error role="alert" hidden></p>
        <div class="admin-wide admin-actions"><button class="btn btn-primary" type="submit">${isNew ? 'Tạo sản phẩm' : 'Lưu thay đổi'}</button>
          <button class="btn btn-outline" type="button" data-product-cancel>Hủy</button></div>
      </form>`;
    const form = slot.querySelector('form');
    form.querySelector('[name="imageFile"]').addEventListener('change', e => {
      const f = e.target.files[0];
      if (f) form.querySelector('[data-image-preview]').src = URL.createObjectURL(f);
    });
    form.querySelector('[name="name"]').focus();
    slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function submitProduct(form) {
    const fd = new FormData(form);
    const err = form.querySelector('[data-product-error]');
    const show = msg => { err.textContent = msg; err.hidden = !msg; };
    show('');
    const num = k => Number(fd.get(k));
    const name = String(fd.get('name') || '').trim();
    if (name.length < 2) return show('Tên sản phẩm từ 2 đến 120 ký tự.');
    if (!(num('retail') > 0) || !(num('group') > 0)) return show('Giá mua lẻ và giá mua chung phải lớn hơn 0.');
    if (num('group') > num('retail')) return show('Giá mua chung không được cao hơn giá mua lẻ.');
    const btn = form.querySelector('[type="submit"]');
    try {
      await API.ui.withLoading(btn, async () => {
        let image = String(fd.get('image') || '') || null;
        const file = fd.get('imageFile');
        if (file && file.size) image = await API.admin.uploadImage(file);
        const id = String(fd.get('id') || '');
        const saved = await API.admin.saveProduct({ ...(id ? { id } : {}), name, description: String(fd.get('description') || ''),
          category: fd.get('category'), retail: num('retail'), group: num('group'), minMembers: num('minMembers') || 2,
          stock: num('stock') || 0, badge: String(fd.get('badge') || '').trim(), status: fd.get('status'), image });
        flash(id ? `Đã lưu sản phẩm ${saved.name}.` : `Đã tạo sản phẩm ${saved.name} (mã ${saved.id}).`);
      }, 'Đang lưu…');
      await render();
    } catch (e) { show(errText(e)); }
  }

  async function render() {
    document.querySelectorAll('[data-admin-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.adminTab === tab)));
    root.innerHTML = '<div class="fx-skeleton reviews-skeleton" aria-hidden="true"></div>';
    try { root.innerHTML = await views[tab](); }
    catch (err) {
      root.innerHTML = `<p role="alert" class="form-error">${esc(errText(err))}</p>${err.status === 401 ? '<a class="btn btn-primary" href="login.html?next=admin.html">Đăng nhập</a>' : ''}`;
    }
  }
  const act = async (fn, okText) => {
    try { await fn(); flash(okText); await render(); }
    catch (err) { flash(errText(err), true); }
  };
  const flash = (msg, error) => { const el = document.getElementById('app-toast'); if (!el) return; el.textContent = msg; el.className = 'app-toast show' + (error ? ' is-error' : ''); setTimeout(() => el.classList.remove('show'), 3200); };

  document.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.adminTab) { tab = t.dataset.adminTab; render(); return; }
    if (t.dataset.ship) act(() => cloud ? API.fulfillment.update(t.dataset.ship, t.dataset.next) : local.setFulfillment(t.dataset.ship, t.dataset.next), 'Đã cập nhật giao hàng.');
    if (t.dataset.adminCancel && confirm('Hủy/hoàn tiền đơn ' + t.dataset.adminCancel + '? Xu và lượt voucher sẽ được hoàn.')) act(() => API.admin.cancelOrder(t.dataset.adminCancel, 'Quản trị viên xử lý'), 'Đã xử lý đơn.');
    if (t.hasAttribute('data-product-new')) { productEditor(null); return; }
    if (t.dataset.productEdit) { productEditor(productCache.get(t.dataset.productEdit)); return; }
    if (t.hasAttribute('data-product-cancel')) { const slot = document.getElementById('product-editor-slot'); if (slot) slot.innerHTML = ''; return; }
    if (t.dataset.productStatus) {
      const p = productCache.get(t.dataset.productStatus), to = t.dataset.status;
      if (to === 'hidden' && !confirm(`Lưu trữ "${p?.name || t.dataset.productStatus}"? Sản phẩm sẽ ẩn khỏi cửa hàng, đơn cũ vẫn giữ.`)) return;
      act(() => API.admin.saveProduct({ id: t.dataset.productStatus, status: to }), to === 'hidden' ? 'Đã lưu trữ sản phẩm.' : 'Đã khôi phục sản phẩm.');
      return;
    }
    if (t.dataset.editCategory) {
      const f = document.getElementById('category-form');
      if (f) { f.elements.id.value = t.dataset.editCategory; f.elements.id.readOnly = true; f.elements.name.value = t.dataset.name; f.elements.sort.value = t.dataset.sort || 0; f.elements.name.focus(); }
      return;
    }
    if (t.dataset.delCategory) act(() => API.admin.deleteCategory(t.dataset.delCategory), 'Đã xóa danh mục.');
    if (t.dataset.saveRole) act(() => API.admin.setRole(t.dataset.saveRole, root.querySelector(`[data-role-user="${CSS.escape(t.dataset.saveRole)}"]`).value), 'Đã đổi vai trò.');
    if (t.dataset.review) act(async () => {
      if (cloud) return API.admin.setReviewStatus(Number(t.dataset.review), t.dataset.status);
      const list = get('reviews', []); const r = list.find(x => x.id === t.dataset.review); if (r) r.status = t.dataset.status; put('reviews', list);
    }, 'Đã cập nhật đánh giá.');
  });
  document.addEventListener('submit', e => {
    // Dùng getAttribute: form có ô name="id" thì e.target.id trả về ô đó chứ không phải id của form
    const formId = e.target.getAttribute('id');
    if (formId === 'product-form') { e.preventDefault(); void submitProduct(e.target); return; }
    if (formId === 'product-filter') { e.preventDefault(); const f = new FormData(e.target); prodFilter.q = String(f.get('q') || '').trim(); prodFilter.status = String(f.get('status') || ''); render(); return; }
    const fd = Object.fromEntries(new FormData(e.target));
    if (formId === 'category-form') { e.preventDefault(); act(() => API.admin.saveCategory(fd.id, fd.name, Number(fd.sort) || 0), 'Đã lưu danh mục.'); }
    if (formId === 'voucher-form') {
      e.preventDefault();
      const v = { code: fd.code.toUpperCase(), kind: fd.kind, value: Number(fd.value), maxDiscount: fd.maxDiscount ? Number(fd.maxDiscount) : null,
        minOrder: Number(fd.minOrder) || 0, audience: fd.audience, endsAt: new Date(fd.endsAt + 'T23:59:59').toISOString(),
        usageLimit: fd.usageLimit ? Number(fd.usageLimit) : null, perUserLimit: Number(fd.perUserLimit) || 1, active: !!fd.active, description: fd.description || '' };
      act(async () => {
        if (cloud) return API.admin.saveVoucher(v);
        if (v.kind === 'percent' && (v.value < 1 || v.value > 100)) throw new Error('Phần trăm giảm từ 1 đến 100.');
        if (Date.parse(v.endsAt) <= Date.now()) throw new Error('Ngày hết hạn phải ở tương lai.');
        const list = X().vouchers().filter(x => x.code !== v.code); list.unshift({ ...v, usedCount: 0 }); X().saveVouchers(list);
      }, 'Đã lưu voucher.');
    }
  });

  (async () => {
    if (!cloud) {
      note.innerHTML = '<strong>Lưu ý:</strong> số liệu tính từ dữ liệu lưu trong trình duyệt này, không phải quyền admin thật. Bật Supabase để dùng Admin Center có kiểm tra role trên server.';
      return render();
    }
    try {
      const profile = await API.profile.get();
      if (profile.role !== 'admin') {
        note.textContent = 'Tài khoản của bạn không có quyền quản trị. Máy chủ sẽ từ chối mọi thao tác admin.';
        root.innerHTML = '<p class="form-error" role="alert">403 · Chỉ quản trị viên mới dùng được trang này.</p>';
        document.querySelector('.admin-tabs').hidden = true;
        return;
      }
      note.textContent = `Đăng nhập: ${profile.email} · Vai trò admin được kiểm tra trên máy chủ cho từng thao tác.`;
      render();
    } catch (err) {
      note.textContent = errText(err);
      root.innerHTML = '<a class="btn btn-primary" href="login.html?next=admin.html">Đăng nhập tài khoản admin</a>';
    }
  })();
})();
