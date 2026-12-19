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
  const delivery = window.WeBuyShipping;
  const FUL = delivery.labels;
  const initialShipping = () => ({q:'',fulfillment:'WAITING_PICKUP',offset:0});
  const ORDER = { PENDING: 'Chờ thanh toán', PAID_DEMO: 'Đã thanh toán', CANCELLED: 'Đã hủy', REFUNDED_DEMO: 'Đã hoàn tiền', demo: 'Đơn hàng', cancelled: 'Đã hủy' };
  const NEXT = { WAITING_PICKUP: 'SHIPPING', SHIPPING: 'DELIVERED' };
  let tab = 'dashboard', currentUser = null, revision = 0, saving = false;
  const tabs = document.querySelector('.admin-tabs');
  const tools = document.getElementById('admin-tools');
  const roles = { buyer: 'Người mua', seller: 'Người bán', admin: 'Quản trị viên' };
  const filters = { shipping:initialShipping(), orders: { q: '', status: '', fulfillment: '', offset: 0 }, users: { q: '', role: '', offset: 0 } };
  const limit = 15;
  filters.sellers = {...filters.users, role:'seller'};
  filters.coins = {...filters.users};
  filters.payments = {...filters.orders};
  const navigation = [
    ['Tổng quan', [
      ['dashboard','Dashboard','M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z']]],
    ['Quản lý vận hành', [
      ['users','Người dùng','M16 20v-2a6 6 0 0 0-12 0v2M6 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M18 5q5 3 0 6m0 3q4 1 4 6'],
      ['sellers','Người bán','M4 11v10h16V11M2 8l3-5h14l3 5q0 6-7 2-3 4-6 0-7 4-7-2M9 21v-6h6v6'],
      ['products','Sản phẩm','M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5M12 12v10M8 5l9 5'],
      ['categories','Danh mục','M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1'],
      ['groups','Nhóm mua chung','M8 6a4 4 0 1 0 8 0 4 4 0 1 0-8 0M5 21v-2a7 6 0 1 1 14 0v2M2 16q0-4 4-5M22 16q0-4-4-5'],
      ['orders','Đơn hàng','M4 4h16v18l-4-2-4 2-4-2-4 2zM8 9h8M8 14h5'],
      ['payments','Thanh toán','M2 5h20v14H2z M2 10h20M6 15h4'],
      ['shipping','Vận chuyển','M3 17H2V5h12v12H8M14 9h5l3 4v4h-2M4 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M16 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0']]],
    ['Marketing & trải nghiệm', [
      ['vouchers','Voucher & ưu đãi','M2 5h20v5a2 2 0 0 0 0 4v5H2v-5a2 2 0 0 0 0-4zM9 15l6-6M9 9h.1M15 15h.1'],
      ['coins','Xu WeBuy','M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M7 9l3 7 2-6 2 6 3-7'],
      ['auctions','Đấu giá ngược','M4 4v16h17M8 7l6 6 3-3 4 5M16 15h5v-5'],
      ['reviews','Đánh giá & phản hồi','M3 3h18v14H9l-6 5zM7 8h10M7 12h6'],
      ['community','Hỏi đáp & cộng đồng','M12 22a10 10 0 1 0 0-20 10 10 0 1 0 0 20M9 9a3 3 0 1 1 4 3q-1 1-1 2M12 17h.01']]],
    ['Quản trị hệ thống', [
      ['analytics','Báo cáo & thống kê','M4 20V9M12 20V3M20 20v-6']]]
  ];
  const menu = document.getElementById('console-menu');
  menu.innerHTML = navigation.map(([section,items]) => `<h2>${section}</h2>${items.map(([id,title,path]) =>
    `<button data-admin-tab="${id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>${title}</button>`).join('')}`).join('');
  const toggle = document.getElementById('toggle-nav');
  const narrow = matchMedia('(max-width: 960px)');
  function setMenu(open) {
    document.body.classList.toggle('nav-open',open);
    toggle.setAttribute('aria-expanded', String(open));
    tabs.inert = !open;
    document.querySelector('.workspace').inert = open && narrow.matches;
    if (open && narrow.matches) document.getElementById('close-nav').focus();
  }
  toggle.onclick = () => setMenu(!document.body.classList.contains('nav-open'));
  const closeMenu = () => { setMenu(false); toggle.focus(); };
  document.getElementById('console-shade').onclick = document.getElementById('close-nav').onclick = closeMenu;
  document.addEventListener('keydown',e=>{ if (e.key==='Escape' && narrow.matches && !tabs.inert) closeMenu(); });
  narrow.addEventListener('change',()=>setMenu(!!currentUser && !narrow.matches));
  let vouchers = new Map(), users = new Map(), orders = new Map();
  const options = (labels, selected) => Object.entries(labels).map(([value,label]) =>
    `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`).join('');
  const pagination = (f,total) => `<div class="admin-pagination">
      <span>${total ? (f.offset+1) + '–' + Math.min(f.offset+limit,total) + ' trong ' : ''}${total} kết quả</span>
      <button class="btn btn-outline btn-sm" type="button" data-page="-1" ${f.offset ? '' : 'disabled'}>Trang trước</button>
      <button class="btn btn-outline btn-sm" type="button" data-page="1" ${f.offset+limit>=total ? 'disabled' : ''}>Trang sau</button></div>`;
  const searchForm = (name, f) => `<form class="admin-filter" data-admin-filter="${name}" role="search">
    <label>Tìm kiếm<input type="search" name="q" maxlength="120" value="${esc(f.q)}" placeholder="${name === 'orders' ? 'Mã đơn, vận đơn, tên, điện thoại' : 'Email, tên, điện thoại'}"></label>
    ${name === 'orders' ? `<label>Thanh toán<select name="status">${options({'':'Tất cả',PENDING:ORDER.PENDING,PAID_DEMO:ORDER.PAID_DEMO,CANCELLED:ORDER.CANCELLED,REFUNDED_DEMO:ORDER.REFUNDED_DEMO},f.status)}</select></label>
      <label>Giao hàng<select name="fulfillment">${options({'':'Tất cả', ...FUL},f.fulfillment)}</select></label>`
      : name === 'sellers' ? '' : `<label>Vai trò<select name="role">${options({'':'Tất cả', ...roles},f.role)}</select></label>`}
    <button type="submit" class="btn btn-primary btn-sm">Tìm</button><button type="button" class="btn btn-outline btn-sm" data-reset-filter>Bỏ lọc</button></form>`;
  const vnTime = value => value ? new Date(Date.parse(value)+7*3600000).toISOString().slice(0,16) : '';
  const isoTime = value => new Date(value + ':00+07:00').toISOString();
  function voucherState(v) {
    if (!v.active) return 'Đã tắt';
    if (Date.parse(v.endsAt) <= Date.now()) return 'Hết hạn';
    if (Date.parse(v.startsAt) > Date.now()) return 'Sắp chạy';
    return v.usageLimit && v.usedCount >= v.usageLimit ? 'Hết lượt' : 'Đang chạy';
  }
  function orderDetails(o) {
    return `<details class="admin-order-detail"><summary>${esc(o.id)}</summary>
      <div><p>${esc(o.shipping?.name)} · ${esc(o.shipping?.phone)}<br>${esc(o.shipping?.address)}</p>
      ${(o.items || []).map(i=>`<div class="admin-item">${API.ui.productThumbnail(i)}<span>${esc(i.name)} × ${Number(i.quantity)}<br>${i.kind === 'group' ? 'Mua chung' : 'Mua lẻ'} · ${money(i.lineTotal)}</span></div>`).join('')}
      <p>Tạm tính ${money(o.subtotal)}<br>Phí vận chuyển gốc ${money(o.rawShippingFee ?? o.shippingFee)}${o.shippingFeeEstimated ? ' (ước tính)' : ''}<br>Hỗ trợ vận chuyển ${money(o.shippingDiscount)}<br>Khách trả phí vận chuyển ${money(o.shippingFee)}<br>Voucher −${money(o.voucherDiscount)} · Xu −${money(o.coinDiscount)}</p>
      ${o.carrierShippingFee != null ? `<p>Phí GHN khi tạo vận đơn ${money(o.carrierShippingFee)}</p>` : ''}
      ${o.cancelReason ? `<p>Lý do hủy · ${esc(o.cancelReason)}</p>` : ''}</div></details>`;
  }

  const prodFilter = { q: '', status: '' };
  let productCache = new Map(), categoryCache = [];
  const BADGES = ['Nổi bật', 'Đề xuất', 'Được yêu thích', 'Được quan tâm', 'Mới', 'Tiết kiệm', 'Quà tặng', 'Tiện dụng'];
  const note = document.getElementById('admin-mode-note');
  const errText = err => cloud ? API.ui.errorMessage(err) : (err.message || 'Có lỗi xảy ra.');
  const table = (head, rows) => `<div class="admin-table-wrap"><table class="admin-table"><thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${head.length}" class="muted">Chưa có dữ liệu.</td></tr>`}</tbody></table></div>`;
  const kpi = (label, value, sub = '') => `<div class="admin-kpi"><span>${label}</span><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;

  /* ---------------- P1-03: bộ lọc thời gian cho Tổng quan (giờ Việt Nam) ---------------- */
  const DASH_PRESETS = { today: 'Hôm nay', '7d': '7 ngày qua', '30d': '30 ngày qua', '90d': '90 ngày qua', month: 'Tháng này', custom: 'Tùy chọn' };
  const dashFilter = { preset: '30d', from: '', to: '' };
  const vnDay = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);          // YYYY-MM-DD theo giờ VN
  const vnMidnight = day => Date.parse(day + 'T00:00:00+07:00');
  const shortDay = day => day.slice(8, 10) + '/' + day.slice(5, 7);
  function dashRange() {
    const now = Date.now(), today = vnDay(now), D = 86400000;
    let from, to = now, label = DASH_PRESETS[dashFilter.preset];
    switch (dashFilter.preset) {
      case 'today': from = vnMidnight(today); break;
      case '7d': from = vnMidnight(today) - 6 * D; break;
      case '90d': from = vnMidnight(today) - 89 * D; break;
      case 'month': from = vnMidnight(today.slice(0, 8) + '01'); break;
      case 'custom':
        from = vnMidnight(dashFilter.from); to = Math.min(vnMidnight(dashFilter.to) + D, now);
        label = `${shortDay(dashFilter.from)} – ${shortDay(dashFilter.to)}`; break;
      default: from = vnMidnight(today) - 29 * D;
    }
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), fromMs: from, toMs: to, label };
  }
  function dashFilterForm(range, withExport = false) {
    const custom = dashFilter.preset === 'custom', today = vnDay(Date.now());
    return `<form class="admin-filter" data-dash-filter aria-label="Khoảng thời gian">
      <label>Khoảng thời gian<select name="preset">${options(DASH_PRESETS, dashFilter.preset)}</select></label>
      <label ${custom ? '' : 'hidden'}>Từ ngày<input type="date" name="from" max="${today}" value="${esc(dashFilter.from || vnDay(range.fromMs))}"></label>
      <label ${custom ? '' : 'hidden'}>Đến ngày<input type="date" name="to" max="${today}" value="${esc(dashFilter.to || today)}"></label>
      <button type="submit" class="btn btn-primary btn-sm">Xem</button>
      <span class="muted" role="status">${esc(range.label)}: ${date(range.from)} – ${date(range.to)}</span>
      ${withExport ? `<button type="button" class="btn btn-outline" data-dashboard-report="${esc(range.label)}" data-from="${range.from}" data-to="${range.to}">Xuất báo cáo CSV</button>` : ''}</form>`;
  }
  // Một chuỗi số liệu (doanh thu/ngày) → cột đơn sắc, có bảng xem chi tiết để không phụ thuộc màu hay rê chuột.
  function revenueChart(series, opt = {}) {
    const fmt = opt.format || money, title = opt.title || 'Doanh thu theo ngày', unit = opt.unit || 'đơn mới', cols = opt.cols || ['Ngày', 'Doanh thu', 'Đơn mới'];
    const max = Math.max(...series.map(s => Number(s.revenue) || 0));
    const total = series.reduce((sum, s) => sum + (Number(s.revenue) || 0), 0);
    const step = Math.ceil(series.length / 6), last = series.length - 1;
    const showLabel = i => i === last || (i % step === 0 && last - i >= step / 2);
    const bars = series.map((s, i) => {
      const v = Number(s.revenue) || 0, day = String(s.date).slice(0, 10);
      const tip = `${shortDay(day)}: ${fmt(v)} · ${s.orders} ${unit}`;
      return `<div class="admin-bar" title="${esc(tip)}" aria-label="${esc(tip)}" role="img">
        <span class="admin-bar-fill" style="height:${max ? Math.max(v ? 3 : 0, Math.round(v * 100 / max)) : 0}%"></span>
        <small aria-hidden="true">${showLabel(i) ? shortDay(day) : ''}</small></div>`;
    }).join('');
    return `<section class="admin-chart" aria-label="${title}"><h2>${title}</h2>
      ${total ? `<div class="admin-bars" style="--bars:${series.length}">${bars}</div><p class="muted">Cao nhất ${fmt(max)}/ngày · rê chuột lên cột để xem chi tiết.</p>`
        : `<p class="muted">${opt.empty || 'Chưa có đơn đã thanh toán trong khoảng này.'}</p>`}
      <details><summary>Xem bảng số liệu</summary>${table(cols,
        series.map(s => `<tr><td>${shortDay(String(s.date).slice(0, 10))}</td><td>${fmt(s.revenue)}</td><td>${s.orders}</td></tr>`))}</details></section>`;
  }
  function trafficChart(series) {
    return revenueChart(series, { format: n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + ' lượt xem', title: 'Lượt xem trang theo ngày',
      unit: 'phiên', cols: ['Ngày', 'Lượt xem', 'Phiên'], empty: 'Chưa có lượt xem trong khoảng này.' });
  }

  /* ---------------- Nguồn dữ liệu demo (mock) ---------------- */
  const local = {
    orders: () => get('orders', []).map(o => ({ ...o, status: o.status === 'cancelled' ? 'CANCELLED' : 'PAID_DEMO', fulfillmentStatus: o.status === 'cancelled' ? 'UNFULFILLED' : (o.fulfillmentStatus || 'WAITING_PICKUP'), createdAt: o.createdAt || null })),
    dashboard(range) {
      const inRange = o => !range || (Date.parse(o.createdAt) >= range.fromMs && Date.parse(o.createdAt) < range.toMs);
      const orders = this.orders().filter(inRange), paid = orders.filter(o => o.status === 'PAID_DEMO');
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
  // SH09. Search and page paid shipments on the server, including older orders.
  const shippingFilters = Object.fromEntries(Object.entries(FUL).filter(([k])=>!['UNFULFILLED','STOPPED'].includes(k)));
  const shippingQuery = f => API.admin.searchOrders({...f,status:'PAID_DEMO',limit});
  const shippingKey = r => JSON.stringify([r.total,r.items.map(o=>[o.id,o.shippingVersion])]);
  let lastShipping = '', checking = false;
  function shippingCard(o) {
    const retry = false; // Demo delivery does not require a carrier waybill.
    return `<article class="ship-row" data-shipping-id="${esc(o.id)}">
      <div><h3>${esc(o.id)}</h3><small>${date(o.createdAt)}</small>
      <p><strong>${esc(o.shipping?.name)}</strong> · ${esc(o.shipping?.phone)}</p>
      <p>${esc(o.shipping?.address)}</p>
      <small>${o.items.reduce((n,i)=>n+Number(i.quantity),0)} sản phẩm · Tổng đơn ${money(o.total)}</small></div>
      ${delivery.summary(o)}
      <dl class="ship-prices">
        <div><dt>Phí gốc${o.shippingFeeEstimated?' (ước tính)':''}</dt><dd>${money(o.rawShippingFee ?? o.shippingFee)}</dd></div>
        <div><dt>WeBuy hỗ trợ</dt><dd>${money(o.shippingDiscount)}</dd></div>
        <div><dt>Khách trả phí giao</dt><dd>${money(o.shippingFee)}</dd></div>
        <div><dt>Phí hãng vận chuyển thực tế</dt><dd>${o.carrierShippingFee==null?'Chưa có':money(o.carrierShippingFee)}</dd></div>
      </dl>
      ${delivery.progress(o)}
      <div class="ship-footer"><a href="order-payment.html?id=${encodeURIComponent(o.id)}">Xem chi tiết đơn</a>
        ${retry ? `<button class="delivery-action" type="button" data-create-shipment="${esc(o.id)}">Tạo vận đơn GHN</button>` : ''}
        ${delivery.controls(o)}
      </div>
    </article>`;
  }
  function shippingPanel(f,res) {
    orders=new Map(res.items.map(o=>[o.id,o]));
    lastShipping=shippingKey(res);
    return `<section class="ship-panel" aria-label="Quản lý vận chuyển">
      <div class="ship-heading"><div><h2>Vận chuyển</h2>
        <p>Đơn đã thanh toán · ${res.total} kết quả</p></div>
        <button class="delivery-action" type="button" data-waiting>Đơn chờ lấy hàng</button></div>
      <form class="admin-filter" data-admin-filter="shipping" role="search">
        <label>Tìm kiếm<input type="search" name="q" maxlength="120" value="${esc(f.q)}" placeholder="Mã đơn, mã vận đơn, tên, điện thoại"></label>
        <label>Trạng thái giao hàng<select name="fulfillment">${options({'':'Tất cả',...shippingFilters},f.fulfillment)}</select></label>
        <button type="submit" class="btn btn-primary btn-sm">Tìm</button>
        <button type="button" class="btn btn-outline btn-sm" data-reset-filter>Bỏ lọc</button>
      </form>
      <small>Danh sách tự làm mới khi có thay đổi trên WeBuy. Admin cập nhật trạng thái giao hàng mô phỏng trực tiếp; không cần tạo vận đơn GHN.</small>
      <div class="ship-grid">${res.items.map(shippingCard).join('') || '<p class="ship-empty">Không có đơn phù hợp. Chọn Bỏ lọc để xem tất cả đơn đã thanh toán.</p>'}</div>
      ${pagination(f,res.total)}
    </section>`;
  }
  async function refreshShipping() {
    const form=root.querySelector('[data-admin-filter="shipping"]');
    const version=revision, f=filters.shipping;
    const ready=()=>cloud && currentUser && !document.hidden && !saving && tab==='shipping' && revision===version &&
      form?.isConnected && !form.contains(document.activeElement) &&
      form.elements.q.value===f.q && form.elements.fulfillment.value===f.fulfillment;
    if (checking || !ready()) return;
    checking=true;
    try {
      const res=await shippingQuery(f);
      if (ready() && shippingKey(res)!==lastShipping) {
        if (f.offset && f.offset>=res.total) { f.offset=Math.max(0,f.offset-limit); await render(); }
        else root.innerHTML=shippingPanel(f,res);
      }
    } catch (err) {
      if (ready() && !permissionError(err)) flash('Chưa làm mới được vận chuyển. Hãy thử lại.',true);
    } finally { checking=false; }
  }
  if (cloud) {
    setInterval(refreshShipping,15000);
    document.addEventListener('visibilitychange',refreshShipping);
  } else tabs.querySelector('[data-admin-tab="shipping"]').hidden=true;

  const groupLabels = {OPEN:'Đang mở',FULL:'Đủ người',COMPLETED:'Hoàn tất',EXPIRED:'Hết hạn',CANCELLED:'Đã hủy'};
  function groupSummary(list) {
    const counts = Object.keys(groupLabels).map(key=>list.filter(g=>g.group.status===key).length);
    const colors = ['#0d6b47','#a3d839','#2984aa','#ff974b','#aab6bd'];
    let end=0;
    const stops = counts.map((count,i)=>{
      const start=end;
      end += 100*count/(list.length || 1);
      return `${colors[i]} ${start}% ${end}%`;
    });
    const closed=counts[2]+counts[3]+counts[4];
    return `<section class="panel"><h2>Trạng thái nhóm mua</h2>
      ${list.length ? `<div class="distribution">
      <div class="ring" style="background:conic-gradient(${stops.join(',')})"><b>${list.length}</b></div>
      <div>${Object.values(groupLabels).map((label,i)=>`<div class="legend"><i style="background:${colors[i]}"></i>${label}<b>${counts[i]}</b></div>`).join('')}</div></div>
      <p class="muted">${closed ? `Hoàn tất ${Math.round(counts[2]*100/closed)}% trong ${closed} nhóm đã kết thúc.` : 'Chưa có nhóm kết thúc.'} Tính trên ${list.length} nhóm gần nhất.</p>` : '<p>Chưa có nhóm mua.</p>'}
      <button class="plain-link" data-admin-tab="groups">Xem nhóm mua →</button></section>`;
  }
  const groupTime = g => {
    const remaining = Math.ceil((Date.parse(g.endsAt)-Date.now())/60000);
    return ['OPEN','FULL'].includes(g.status) && remaining>0 ?
      `Còn ${Math.floor(remaining/60)} giờ ${remaining%60} phút` : date(g.endsAt);
  };
  function groupPanel(list) {
    return `<div class="admin-kpis group-summary">${Object.entries(groupLabels).map(([k,v])=>kpi(v,list.filter(x=>x.group.status===k).length)).join('')}</div>
      <div class="admin-filter">
        <label>Tìm nhóm<input type="search" id="group-keyword" placeholder="Tên sản phẩm, mã nhóm, khu vực"></label>
        <label>Trạng thái<select id="group-state">${options({'':'Tất cả',...groupLabels},'')}</select></label>
      </div>
      <p class="muted">${list.length} nhóm gần nhất · Số liệu tại lúc tải. Chọn một nhóm để xem chi tiết.</p>
      ${list.map(({group:g,productName,creatorId})=>`<details class="group-entry" data-state="${esc(g.status)}">
        <summary><span>${esc(productName)}<small>${esc(g.regionCode)} · ${esc(g.id)}</small></span>
          <span class="state state-${esc(g.status)}">${esc(groupLabels[g.status] || g.status)}</span>
          <span>${g.occupied}/${g.capacity} suất<progress value="${g.occupied}" max="${g.capacity}"></progress></span>
          <span>${groupTime(g)} ＋</span></summary>
        <p>Người tạo · ${esc(creatorId)}<br>Mã sản phẩm · ${esc(g.productId)}<br>
        Đã xác nhận · ${g.confirmedCount} &nbsp; Đang giữ · ${g.occupied-g.confirmedCount}<br>Hạn chót · ${date(g.endsAt)}<br>Khóa nhóm · ${date(g.lockedAt)}</p>
      </details>`).join('')}
      <p id="group-empty" ${list.length?'hidden':''}>Không có nhóm phù hợp.</p>
      <p class="muted">API nhóm chưa trả về cửa hàng, danh sách thành viên, đơn liên quan và lịch sử trạng thái.</p>`;
  }
  root.addEventListener('input', e=>{
    if (!e.target.matches('#group-keyword,#group-state')) return;
    const term = root.querySelector('#group-keyword').value.trim().toLowerCase();
    const status = root.querySelector('#group-state').value;
    root.querySelectorAll('.group-entry').forEach(row=>{
      row.hidden = (status && row.dataset.state!==status) || !row.textContent.toLowerCase().includes(term);
    });
    root.querySelector('#group-empty').hidden = !!root.querySelector('.group-entry:not([hidden])');
  });
  const views = {
    async shipping(request) {
      const f=filters.shipping;
      let res=await shippingQuery(f);
      if (request!==revision) return '';
      if (f.offset && f.offset>=res.total) {
        f.offset=Math.max(0,Math.floor((res.total-1)/limit)*limit);
        res=await shippingQuery(f);
      }
      return request===revision ? shippingPanel(f,res) : '';
    },
    async dashboard(request) {
      // P1-03: số liệu theo khoảng thời gian, tính trên server từ đơn thật.
      const range = dashRange();
      const d = cloud ? await API.admin.dashboard(range.from, range.to) : local.dashboard(range);
      if (request !== revision) return '';
      const optional = async load => {
        try { return await load(); }
        catch (error) { if ([401,403].includes(error.status)) throw error; return null; }
      };
      const [groups,latest] = cloud ? await Promise.all([
        optional(()=>API.admin.groups()),optional(()=>API.admin.searchOrders({limit:5,offset:0}))
      ]) : [null,null];
      if (request !== revision) return '';
      const o = d.orders, prev = d.previousRevenue;
      const delta = prev == null ? '' : prev > 0
        ? `${d.revenue >= prev ? '▲' : '▼'} ${Math.abs(Math.round((d.revenue - prev) * 100 / prev))}% so với kỳ trước (${money(prev)})`
        : (d.revenue > 0 ? 'Kỳ trước chưa có giao dịch' : 'Kỳ trước cũng chưa có giao dịch');
      return `${dashFilterForm(range, true)}
        <div class="admin-kpis dashboard-metrics">
          ${kpi('Giá trị giao dịch', money(d.revenue), delta || range.label)}
          ${kpi('Đơn hàng', o.total, `${o.paid} đã thanh toán · ${o.cancelled} đã hủy`)}
          ${kpi('Nhóm đang mở', d.groups.open, cloud ? `${d.groups.full} đủ người · ${d.groups.completed} hoàn tất` : '')}
          ${cloud ? kpi('Người dùng', d.users.total, `${d.users.buyers} người mua · ${d.users.admins} quản trị`) +
            kpi('Người bán',d.users.sellers,'Tài khoản có vai trò bán hàng') : ''}
          ${kpi('Giá trị đơn trung bình',d.avgOrderValue!=null ? money(d.avgOrderValue) : '–',`${d.customers} khách đặt hàng`)}
        </div>
        <p class="muted admin-kpi-note">Giá trị giao dịch là tổng tiền đơn đã thanh toán, chưa trừ chi phí và không phải doanh thu thực nhận của WeBuy. Tài khoản, nhóm, sản phẩm và voucher tính tại thời điểm tải.</p>
        <div class="dash-row">${d.series?.length ? revenueChart(d.series,{title:'Giá trị giao dịch theo ngày',cols:['Ngày','Giá trị','Đơn mới']}) : '<section class="panel">Chưa có dữ liệu theo ngày.</section>'}
          ${groups ? groupSummary(groups) : cloud ? '<p class="panel">Không tải được trạng thái nhóm.</p>':''}</div>
        <section class="operations"><h2>Vận hành</h2>
          <button data-admin-tab="shipping">Chờ lấy hàng <b>${o.waitingPickup}</b></button>
          <button data-admin-tab="payments">Chờ thanh toán <b>${o.pending}</b></button>
          <button data-admin-tab="products">Đang bán <b>${d.products.published}</b></button>
          <button data-admin-tab="vouchers">Voucher đang chạy <b>${d.vouchers.active}</b></button>
        </section>
        ${cloud ? `<h2>Đơn hàng gần đây · Tất cả thời gian</h2>${latest ?
          table(['Mã đơn','Ngày đặt','Giá trị','Thanh toán'], latest.items.map(item=>`<tr><td>${esc(item.id)}</td><td>${date(item.createdAt)}</td><td>${money(item.total)}</td><td>${esc(ORDER[item.status] || item.status)}</td></tr>`)) : '<p>Không tải được đơn gần đây.</p>'}` : ''}
        <h2>Sản phẩm bán chạy</h2>${table(['Sản phẩm','Số lượng','Giá trị'],d.bestSellers.map(b=>`<tr><td>${esc(b.name)}</td><td>${b.quantity}</td><td>${b.revenue == null ? '–' : money(b.revenue)}</td></tr>`))}`;
    },
    async analytics(request) {
      // P2-10: lượt xem, phiên, phễu mua hàng — cùng bộ lọc thời gian với Tổng quan.
      const range = dashRange();
      if (!cloud) return `${dashFilterForm(range)}<p class="muted">Phân tích cần kết nối máy chủ WeBuy (chế độ Supabase).</p>`;
      let a;
      try { a = await API.admin.analytics(range.from, range.to); }
      catch (err) {
        if (err?.code === 'PGRST202' || err?.status === 404) return `${dashFilterForm(range)}<p class="muted" role="status">Máy chủ chưa bật Phân tích. Cần chạy migration 20261213000400_hung_analytics.sql trên Supabase.</p>`;
        throw err;
      }
      if (request !== revision) return '';
      const N = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0);
      const f = a.funnel, pct = (n, d) => d ? Math.round(n * 1000 / d) / 10 + '%' : '–';
      const series = a.series.map(s => ({ date: s.date, revenue: s.pageViews, orders: s.sessions }));
      return `${dashFilterForm(range)}
        <div class="admin-kpis">${kpi('Lượt xem trang', N(a.pageViews), `${N(a.sessions)} phiên truy cập`)}
        ${kpi('Phiên đã đăng nhập', N(a.signedInSessions), a.sessions ? pct(a.signedInSessions, a.sessions) + ' tổng phiên' : '')}
        ${kpi('Lượt xem sản phẩm', N(a.productViews), `${N(f.viewSessions)} phiên có xem sản phẩm`)}
        ${kpi('Tìm kiếm', N(a.searches), `${N(a.shares)} lượt chia sẻ nhóm`)}</div>
        <section class="admin-chart" aria-label="Phễu mua hàng"><h2>Phễu mua hàng</h2>
          <ol class="admin-funnel">
            <li><span>Phiên xem sản phẩm</span><strong>${N(f.viewSessions)}</strong></li>
            <li><span>Đơn được tạo</span><strong>${N(f.ordered)}</strong><small>${pct(f.ordered, f.viewSessions)} so với phiên xem</small></li>
            <li><span>Đơn đã thanh toán</span><strong>${N(f.paid)}</strong><small>${pct(f.paid, f.ordered)} đơn tạo được thanh toán</small></li>
          </ol><p class="muted">Đơn lấy từ dữ liệu đơn hàng thật; lượt xem do trình duyệt gửi về (không tính trình duyệt bật Do Not Track).</p></section>
        ${trafficChart(series)}
        <h2>Sản phẩm được xem nhiều</h2>${table(['Sản phẩm', 'Lượt xem', 'Phiên'], a.topProducts.map(x => `<tr><td><a href="product-detail.html?id=${encodeURIComponent(x.productId)}">${esc(x.name)}</a></td><td>${x.views}</td><td>${x.sessions}</td></tr>`))}
        <h2>Từ khóa tìm kiếm</h2>${table(['Từ khóa', 'Số lần'], a.topSearches.map(x => `<tr><td>${esc(x.term)}</td><td>${x.count}</td></tr>`))}
        <h2>Trang được xem nhiều</h2>${table(['Trang', 'Lượt xem'], a.topPages.map(x => `<tr><td>${esc(x.path)}</td><td>${x.views}</td></tr>`))}`;
    },
    async orders(request) {
      const f = {...filters[tab]};
      const res = cloud ? await API.admin.searchOrders({...f,limit}) : {items:local.orders().reverse()};
      const list = res.items;
      if (request === revision && cloud) {
        orders = new Map(list.map(o => [o.id,o]));
        delivery.watch(root,list,async()=>{
          const opened=new Set([...root.querySelectorAll('details[open] summary')].map(el=>el.textContent));
          await render();
          if (tab==='orders' || tab==='payments') root.querySelectorAll('details summary').forEach(el=>{
            if (opened.has(el.textContent)) el.parentElement.open=true;
          });
        },()=>['orders','payments'].includes(tab) && request===revision && !saving &&
          !root.querySelector('form:focus-within') &&
          [...(root.querySelector('form')?.elements || [])].every(el=>!el.name || el.value===f[el.name]));
      }
      return (cloud ? searchForm('orders',f) : '') +
        table(['Mã đơn và chi tiết', 'Ngày', 'Khách', 'Tổng', 'Thanh toán', 'Giao hàng', 'Thao tác'], list.map(o => `<tr>
        <td>${cloud ? orderDetails(o) : esc(o.id)}</td><td>${o.createdAt ? date(o.createdAt) : esc(o.date || '–')}</td>
        <td>${esc(o.shipping?.name)}</td><td>${money(o.total)}${o.voucherCode ? `<small> · ${esc(o.voucherCode)}</small>` : ''}</td>
        <td>${esc(o.status === 'CANCELLED' && o.refundedAt ? 'Đã hủy và hoàn tiền' : ORDER[o.status] || o.status)}</td><td>${delivery.progress(o,'mini')}${cloud ? delivery.summary(o) : esc(FUL[o.fulfillmentStatus] || o.fulfillmentStatus)}</td><td><div class="admin-actions">
        ${cloud ? delivery.controls(o) : o.status === 'PAID_DEMO' && NEXT[o.fulfillmentStatus] ? `<button class="btn btn-outline btn-sm" data-ship="${esc(o.id)}" data-next="${NEXT[o.fulfillmentStatus]}">→ ${FUL[NEXT[o.fulfillmentStatus]]}</button>` : ''}
        ${cloud && (o.status === 'PENDING' || (o.status === 'PAID_DEMO' && (delivery.state(o) === 'DELIVERED' || (delivery.state(o) === 'WAITING_GROUP' && !o.trackingCode)))) ? `<button class="plain-danger" data-admin-cancel="${esc(o.id)}">${o.status === 'PAID_DEMO' && delivery.state(o) === 'DELIVERED' ? 'Hoàn tiền mô phỏng' : o.status === 'PAID_DEMO' ? 'Hủy đơn và hoàn tiền' : 'Hủy đơn'}</button>` : ''}</div></td></tr>`)) +
        (cloud ? pagination(f,res.total) : '');
    },
    async products() {
      if (!cloud) {
        const list = products();
        return `<p class="muted">Danh sách đọc từ catalog. Thêm/sửa/lưu trữ sản phẩm cần chế độ Supabase và tài khoản admin.</p>
          ${table(['ID', 'Sản phẩm', 'Danh mục', 'Giá lẻ', 'Giá nhóm'], list.map(p => `<tr><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${esc(p.category)}</td><td>${money(p.retail)}</td><td>${money(p.group)}</td></tr>`))}`;
      }
      // BUG-06: CRUD sản phẩm. Sửa toàn bộ thông tin qua form; xóa mềm = Lưu trữ (status hidden)
      const [list, cats, pending] = await Promise.all([API.admin.products({ q: prodFilter.q || null, status: prodFilter.status || null, limit: 300 }), API.products.categories(),
        API.admin.pendingProducts ? API.admin.pendingProducts(100).catch(() => []) : []]);
      // DigiMar 17/12: sản phẩm người bán gửi lên phải được admin duyệt mới hiện trên sàn
      const approvalBox = `<section class="admin-approval">
          <h2>Sản phẩm chờ duyệt <b>${pending.length}</b></h2>
          ${pending.length ? table(['Ảnh', 'Sản phẩm', 'Cửa hàng', 'Giá lẻ / nhóm', 'Gửi lúc', ''], pending.map(p => `<tr>
            <td><img class="admin-thumb" src="${esc(API.imageUrl(p.image, p.id))}" alt="" width="48" height="48" loading="lazy"></td>
            <td><strong>${esc(p.name)}</strong><br><small>${esc(p.category)} · ${esc(p.id)}</small>${p.description ? `<br><small class="muted">${esc(String(p.description).slice(0, 140))}${String(p.description).length > 140 ? '…' : ''}</small>` : ''}</td>
            <td>${esc(p.storeName || p.store?.name || '')}</td>
            <td>${money(p.retail)}<br><small>${money(p.group)} · từ ${p.minMembers} người</small></td>
            <td>${p.approvalRequestedAt ? esc(new Date(p.approvalRequestedAt).toLocaleString('vi-VN')) : '–'}</td>
            <td class="admin-actions"><button class="btn btn-primary btn-sm" type="button" data-approve-product="${esc(p.id)}">Duyệt</button>
              <button class="plain-danger" type="button" data-reject-product="${esc(p.id)}">Từ chối</button></td></tr>`))
            : '<p class="muted">Không có sản phẩm nào đang chờ duyệt.</p>'}
        </section>`;
      categoryCache = cats;
      productCache = new Map(list.map(p => [String(p.id), p]));
      const STATUS = { published: 'Đang bán', hidden: 'Đã lưu trữ', draft: 'Nháp' };
      return `${approvalBox}<div class="admin-toolbar">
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
    async vouchers(request) {
      const list = cloud ? await API.admin.vouchers() : X().vouchers().map(v => ({ ...v, usedCount: X().redemptions().filter(r => r.code === v.code && r.status === 'USED').length }));
      if (request === revision) vouchers = new Map(list.map(v => [v.code,v]));
      return `<form class="admin-form" id="voucher-form">
          <h2 class="admin-wide">Tạo voucher</h2>
          <label>Mã<input name="code" required pattern="[A-Za-z0-9_-]{3,30}" placeholder="TET2027"></label>
          <label>Loại<select name="kind"><option value="percent">Phần trăm</option><option value="fixed">Số tiền</option></select></label>
          <label>Giá trị<input name="value" type="number" min="1" required></label><label>Giảm tối đa<input name="maxDiscount" type="number" min="1"></label>
          <label>Đơn tối thiểu<input name="minOrder" type="number" min="0" value="0"></label>
          <label>Đối tượng<select name="audience"><option value="all">Tất cả</option><option value="new_customer">Khách mới</option></select></label>
          <label>Bắt đầu (giờ VN)<input name="startsAt" type="datetime-local"></label>
          <label>Kết thúc (giờ VN)<input name="endsAt" type="datetime-local" required></label><label>Tổng lượt<input name="usageLimit" type="number" min="1"></label>
          <label>Lượt/người<input name="perUserLimit" type="number" min="1" max="100" value="1"></label>
          <label class="hub-check"><input name="active" type="checkbox" checked> Đang bật</label>
          <label class="admin-wide">Mô tả<input name="description" maxlength="200"></label>
          <button class="btn btn-primary" type="submit">Lưu voucher</button>
          <button class="btn btn-outline btn-sm" type="button" data-clear-voucher>Nhập mới</button></form>
        ${table(['Mã', 'Ưu đãi', 'Điều kiện', 'Hạn', 'Đã dùng', 'Trạng thái', 'Thao tác'], list.map(v => `<tr><td><strong>${esc(v.code)}</strong><br><small>${esc(v.description)}</small></td>
          <td>${v.kind === 'percent' ? `${v.value}%${v.maxDiscount ? ` (tối đa ${money(v.maxDiscount)})` : ''}` : money(v.value)}</td>
          <td>Từ ${money(v.minOrder)}${v.audience === 'new_customer' ? ' · khách mới' : ''}</td><td>${esc(vnTime(v.endsAt).replace('T',' '))} (VN)</td>
          <td>${v.usedCount}${v.usageLimit ? `/${v.usageLimit}` : ''} · ${v.perUserLimit}/người</td><td>${voucherState(v)}</td>
          <td><div class="admin-actions"><button type="button" class="btn btn-outline btn-sm" data-edit-voucher="${esc(v.code)}">Sửa</button>
          <button type="button" class="btn btn-outline btn-sm" data-toggle-voucher="${esc(v.code)}">${v.active ? 'Tắt' : 'Bật'}</button></div></td></tr>`))}`;
    },
    async sellers(request) {
      const rolesHtml=await views.users(request);
      if(!cloud) return rolesHtml;
      let shops;
      try{shops=await API.admin.storeReviews()}
      catch(e){
        const missing=e.code==='PGRST202'||e.status===404;
        return '<p role="status">'+(missing?'Máy chủ chưa bật duyệt gian hàng.':'Chưa tải được gian hàng. Hãy thử lại sau.')+'</p>'+rolesHtml;
      }
      const labels={pending:'Chờ duyệt',approved:'Hoạt động',suspended:'Đình chỉ'};
      return '<h2>Gian hàng</h2>'+table(['Tên shop','Đường dẫn','Trạng thái','Thao tác'],shops.map(s=>{
        const button=(state,label)=>`<button class="btn btn-outline btn-sm" data-shop-review="${esc(s.id)}" data-current="${esc(s.state)}" data-next="${state}">${label}</button>`;
        return '<tr>'+[esc(s.name),esc(s.slug),labels[s.state],
          (s.state==='approved'?'':button('approved',s.state==='pending'?'Duyệt':'Mở lại'))+
          (s.state==='suspended'?'':button('suspended','Đình chỉ'))].map(cell=>'<td>'+cell+'</td>') .join('')+'</tr>';
      }))+'<h2>Tài khoản người bán</h2>'+rolesHtml;
    },
    coins(request) { return views.users(request); },
    async payments(request) {
      return '<p class="muted">Đối soát theo đơn hàng. Hoàn tiền chỉ áp dụng trong môi trường mô phỏng.</p>' + await views.orders(request);
    },
    async auctions() {
      if (!cloud) return '<p>Chức năng cần Supabase.</p>';
      const items = await API.bids('admin_list');
      return '<p>100 yêu cầu gần nhất. Đóng yêu cầu đang mở bằng cách kết thúc thời hạn; không thay đổi báo giá đã chốt.</p>' + table(['Yêu cầu','Người mua','Số người','Giá mục tiêu','Hết hạn','Trạng thái','Báo giá','Thao tác'], items.map(b=>`<tr><td>${esc(b.productType)}</td><td>${esc(b.buyerId)}</td><td>${esc(b.people)}</td><td>${esc(b.targetPrice)}đ</td><td>${date(b.deadline)}</td><td>${esc(({open:'Đang mở',expired:'Đã đóng / hết hạn',locked:'Đã chốt'})[b.status]||b.status)}</td><td>${(b.quotes||[]).map(q=>`<div><b>${esc(q.seller)}</b> · ${esc(q.price)}đ · ${esc(q.leadTime)} ngày<br>${esc(q.note)}<br>${q.hidden?'Đã ẩn':'Đang hiển thị'} ${b.status!=='locked'?`<button class="btn btn-outline btn-sm" data-moderate-quote="${esc(q.id)}" data-hidden="${!q.hidden}">${q.hidden?'Khôi phục':'Ẩn báo giá'}</button>`:''}</div>`).join('')||'Chưa có'}</td><td>${b.status==='open'?`<button class="btn btn-outline btn-sm" data-close-demand="${esc(b.id)}">Đóng yêu cầu</button>`:'—'}</td></tr>`));
    },
    async groups() {
      if (cloud) {
        return groupPanel(await API.admin.groups());
      }
      return table(['Sản phẩm', 'Khu vực', 'Thành viên', 'Trạng thái', 'Hết hạn'], get('groups', []).map(g => {
        const n = (g.demoCount || 0) + (g.members || []).length;
        return `<tr><td>${esc(products().find(p => p.id === g.productId)?.name || g.productId)}${g.isDemo ? ' <small>(mẫu)</small>' : ''}</td><td>${esc(g.regionCode || 'all')}</td>
          <td>${n}/${g.need}</td><td>${Date.now() > g.endsAt ? 'EXPIRED' : n >= g.need ? 'FULL' : 'OPEN'}</td><td>${date(g.endsAt)}</td></tr>`;
      }));
    },
    async users(request) {
      if (!cloud) return '<p class="muted">Quản lý người dùng và phân quyền chỉ có ở chế độ Supabase (tài khoản thật).</p>';
      const f = {...filters[tab]};
      if (tab === 'sellers') f.role='seller';
      const { items, total } = await API.admin.searchUsers({...f,limit});
      if (request === revision) users = new Map(items.map(u => [u.id,u]));
      const exportButton = items.length ? '<button class="btn btn-outline btn-sm" data-export-users>Xuất CSV trang này</button>' : '';
      if (tab === 'coins') return searchForm(tab,f) + '<p class="muted">Số dư hiện tại. Admin có thể tặng Xu cho tài khoản khác.</p>' +
        table(['Tài khoản','Họ tên','Vai trò','Số dư Xu','Thao tác'],items.map(u=>`<tr><td>${esc(u.email)}</td><td>${esc(u.name)}</td><td>${esc(roles[u.role])}</td><td>${u.coins ?? '–'}</td><td>${u.id===currentUser?'–':`<button class="btn btn-outline btn-sm" data-grant-coins="${esc(u.id)}">+ Thêm Xu</button>`}</td></tr>`)) + pagination(f,total);
      return searchForm(tab,f) + exportButton + `<p class="muted">${tab==='sellers'?'Phân quyền tài khoản người bán.':'API hỗ trợ phân quyền. Chưa có chức năng khóa tài khoản hoặc xem lịch sử hoạt động.'}</p>` + table(['Tài khoản', 'Họ tên', 'Vai trò', 'Cửa hàng', 'Đơn', 'Xu', 'Thao tác'], items.map(u => {
        const self = u.id === currentUser;
        return `<tr><td>${esc(u.email)}${self ? '<br><strong>Bạn</strong>' : ''}</td><td>${esc(u.name)}<br><small>${esc(u.phone)}</small></td>
          <td><select aria-label="Vai trò của ${esc(u.email)}" data-role-user="${esc(u.id)}" ${self?'disabled':''}>${options(roles,u.role)}</select></td>
          <td>${esc(u.storeName || '–')}</td><td>${u.orderCount}</td><td>${u.coins ?? 0}</td>
          <td>${self?'–':`<button class="btn btn-outline btn-sm" data-save-role="${esc(u.id)}" disabled>Lưu</button>`}</td></tr>`;
      })) + pagination(f,total);
    },
    async reviews() {
      const list = cloud ? await API.admin.reviews() : get('reviews', []).map(r => ({ ...r, productName: products().find(p => p.id === r.productId)?.name, createdAt: r.at }));
      return table(['Sản phẩm', 'Sao', 'Nội dung', 'Ngày', 'Trạng thái', ''], list.map(r => `<tr><td>${esc(r.productName)}</td><td>${r.rating}★</td><td>${esc(r.content)}</td>
        <td>${date(r.createdAt)}</td><td>${r.status === 'hidden' ? 'Đã ẩn' : 'Hiển thị'}</td>
        <td><button class="btn btn-outline btn-sm" data-review="${esc(r.id)}" data-status="${r.status === 'hidden' ? 'visible' : 'hidden'}">${r.status === 'hidden' ? 'Hiện lại' : 'Ẩn'}</button></td></tr>`));
    },
    // Hưng 16/12: hỏi đáp trang Chính sách, liên hệ, góp ý, cảm nhận (trang Giới thiệu)
    async community() {
      if (!cloud) return '<p class="muted">Chức năng này cần chế độ Supabase.</p>';
      const C = API.community;
      const [qa, contacts, ideas, reviews] = await Promise.all([C.questions('newest'), C.adminContacts(), C.ideas('newest'), C.siteReviews()]);
      const QS = { pending: 'Chờ trả lời', answered: 'Đã trả lời', hidden: 'Đã ẩn' };
      const IS = { reviewing: 'Đang xem xét', building: 'Đang làm', done: 'Đã có', hidden: 'Đã ẩn' };
      const RS = { pending: 'Chờ duyệt', approved: 'Đã duyệt', hidden: 'Đã ẩn' };
      const pending = qa.items.filter(q => q.status === 'pending').length;
      const fresh = contacts.filter(c => c.status === 'new').length;
      const questions = [...qa.items].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1));
      return `<p class="muted">Câu hỏi từ trang Chính sách (mục 10) và nội dung từ trang Giới thiệu (mục Cộng đồng). Trả lời xong, người gửi nhận thông báo ở chuông.</p>
        <h2>Câu hỏi về chính sách <small>(${pending} chờ trả lời)</small></h2>
        ${table(['Câu hỏi', 'Lượt hỏi', 'Ngày', 'Trạng thái', 'Trả lời'], questions.map(q => `<tr><td>${esc(q.question)}</td><td>${q.votes}</td>
          <td>${date(q.createdAt)}</td><td>${QS[q.status]}</td>
          <td><form data-cm-answer="${q.id}"><textarea name="answer" rows="2" maxlength="2000" required placeholder="Nhập câu trả lời...">${esc(q.answer || '')}</textarea>
          <button class="btn btn-primary btn-sm" type="submit">${q.answer ? 'Sửa trả lời' : 'Trả lời'}</button>
          <button class="btn btn-outline btn-sm" type="button" data-cm-hide="${q.id}" data-hidden="${q.status !== 'hidden'}">${q.status === 'hidden' ? 'Hiện lại' : 'Ẩn'}</button></form></td></tr>`))}
        <h2>Tin liên hệ <small>(${fresh} chưa phản hồi)</small></h2>
        ${table(['Người gửi', 'Nội dung', 'Ngày', 'Trạng thái', 'Phản hồi'], contacts.map(c => `<tr><td>${esc(c.name)}<br><small>${esc(c.email)}</small></td>
          <td>${esc(c.message)}</td><td>${date(c.createdAt)}</td><td>${c.status === 'new' ? 'Chưa phản hồi' : 'Đã phản hồi'}</td>
          <td><form data-cm-reply="${c.id}"><textarea name="reply" rows="2" maxlength="2000" required placeholder="Nhập phản hồi...">${esc(c.reply || '')}</textarea>
          <button class="btn btn-primary btn-sm" type="submit">Phản hồi</button></form>${c.hasAccount ? '' : '<small class="muted">Khách không có tài khoản: không nhận được thông báo.</small>'}</td></tr>`))}
        <h2>Góp ý tính năng</h2>
        ${table(['Góp ý', 'Người gửi', 'Bình chọn', 'Ngày', 'Trạng thái'], ideas.items.map(i => `<tr><td>${esc(i.content)}</td><td>${esc(i.author)}</td><td>${i.votes}</td>
          <td>${date(i.createdAt)}</td><td><select data-cm-idea="${i.id}" aria-label="Trạng thái góp ý">${Object.keys(IS).map(k => `<option value="${k}"${k === i.status ? ' selected' : ''}>${IS[k]}</option>`).join('')}</select></td></tr>`))}
        <h2>Cảm nhận về WeBuy</h2>
        ${table(['Người gửi', 'Sao', 'Nội dung', 'Ngày', 'Trạng thái', ''], reviews.items.map(r => `<tr><td>${esc(r.name)}</td><td>${r.rating}★</td><td>${esc(r.content)}</td>
          <td>${date(r.createdAt)}</td><td>${RS[r.status]}</td>
          <td>${r.status !== 'approved' ? `<button class="btn btn-primary btn-sm" data-cm-review="${r.id}" data-status="approved">Duyệt</button>` : ''}
          ${r.status !== 'hidden' ? `<button class="btn btn-outline btn-sm" data-cm-review="${r.id}" data-status="hidden">Ẩn</button>` : ''}</td></tr>`))}`;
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

  function lockAdmin(message, denied = false) {
    ++revision;
    currentUser = null;
    orders.clear(); users.clear(); vouchers.clear(); productCache.clear();
    filters.shipping=initialShipping();
    filters.orders = {q:'',status:'',fulfillment:'',offset:0};
    filters.users = {q:'',role:'',offset:0};
    tab = 'dashboard';
    filters.sellers = {...filters.users,role:'seller'};
    filters.coins = {...filters.users};
    filters.payments = {...filters.orders};
    setMenu(false);
    toggle.hidden = tools.hidden = tabs.hidden = true;
    document.getElementById('console-title').textContent = 'Quản trị WeBuy';
    note.textContent = message;
    root.innerHTML = `<section class="admin-access">
      <h2>${denied ? 'Tài khoản chưa có quyền quản trị' : 'Đăng nhập để tiếp tục'}</h2>
      <p>${denied ? 'Chỉ quản trị viên mới được xem và thay đổi dữ liệu tại đây.' : 'Dùng tài khoản WeBuy đã được cấp vai trò quản trị viên.'}</p>
      <a class="btn btn-primary" href="login.html?next=admin.html&stay=1">${denied ? 'Đổi tài khoản' : 'Đăng nhập Admin'}</a>
      <a class="btn btn-outline" href="index.html">Về trang chủ</a></section>`;
  }

  function permissionError(err) {
    if (!cloud || ![401,403].includes(err.status)) return false;
    lockAdmin(errText(err), err.status === 403);
    return true;
  }
  async function render() {
    if (!currentUser) return;
    const request = ++revision;
    menu.querySelectorAll('button').forEach(b => b.setAttribute('aria-current', b.dataset.adminTab === tab ? 'page' : 'false'));
    const label = menu.querySelector('[aria-current="page"]').textContent;
    document.getElementById('console-title').textContent = tab === 'dashboard' ? 'Tổng quan hệ thống' : label;
    root.innerHTML = '<p class="muted" role="status">Đang tải dữ liệu…</p>';
    try {
      const html = await views[tab](request);
      if (request === revision) root.innerHTML = html;
    } catch (err) {
      if (request !== revision || permissionError(err)) return;
      root.innerHTML = `<p role="alert" class="form-error">${esc(errText(err))}</p><button type="button" data-admin-refresh class="btn btn-outline">Thử lại</button>`;
    }
  }
  const act = async (fn, okText) => {
    if (!currentUser || saving) return;
    const actor = currentUser;
    saving = true;
    root.setAttribute('aria-busy', 'true');
    try {
      await fn();
      if (actor !== currentUser) return;
      flash(okText);
      await render();
    } catch (err) {
      if (actor !== currentUser || permissionError(err)) return;
      flash(errText(err), true);
      if (['ORDER_CHANGED','VOUCHER_CHANGED','STALE_SHIPMENT','INVALID_FULFILLMENT_CHANGE','ORDER_NOT_PAID'].includes(err.code)) await render();
    } finally {
      saving = false;
      root.removeAttribute('aria-busy');
    }
  };
  const flash = (msg, error) => { const el = document.getElementById('app-toast'); if (!el) return; el.textContent = msg; el.className = 'app-toast show' + (error ? ' is-error' : ''); setTimeout(() => el.classList.remove('show'), 3200); };

  // Hưng 16/12: thao tác của tab "Hỏi đáp & cộng đồng" (chặn lan ra các trình xử lý chung bên dưới)
  root.addEventListener('submit', e => {
    const f = e.target, C = API.community;
    if (!f.matches('[data-cm-answer],[data-cm-reply]')) return;
    e.preventDefault(); e.stopPropagation();
    if (f.dataset.cmAnswer) act(() => C.answer(Number(f.dataset.cmAnswer), f.elements.answer.value), 'Đã trả lời và gửi thông báo cho người hỏi.');
    else act(() => C.replyContact(Number(f.dataset.cmReply), f.elements.reply.value), 'Đã gửi phản hồi.');
  });
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-cm-hide],[data-cm-review]'); if (!b) return;
    e.stopPropagation();
    if (b.dataset.cmHide) act(() => API.community.hideQuestion(Number(b.dataset.cmHide), b.dataset.hidden === 'true'), 'Đã cập nhật câu hỏi.');
    else act(() => API.community.setSiteReviewStatus(Number(b.dataset.cmReview), b.dataset.status), 'Đã cập nhật đánh giá.');
  });
  root.addEventListener('change', e => {
    const s = e.target.closest('[data-cm-idea]'); if (!s) return;
    e.stopPropagation();
    act(() => API.community.setIdeaStatus(Number(s.dataset.cmIdea), s.value), 'Đã đổi trạng thái góp ý.');
  });

  root.addEventListener('change', e => {
    if (e.target.name === 'preset' && e.target.closest('[data-dash-filter]')) {
      const form = e.target.form, custom = e.target.value === 'custom';
      form.querySelectorAll('input[type=date]').forEach(el => { el.closest('label').hidden = !custom; });
      if (!custom) form.requestSubmit();
      return;
    }
    const id = e.target.dataset.roleUser;
    if (id && id !== currentUser && users.has(id)) {
      e.target.closest('tr').querySelector('[data-save-role]').disabled = users.get(id).role === e.target.value;
    }
  });

  function editVoucher(v) {
    const form = document.getElementById('voucher-form');
    form.reset();
    form.dataset.edit = v?.code || '';
    form.elements.code.readOnly = !!v;
    form.querySelector('h2').textContent = v ? 'Sửa voucher ' + v.code : 'Tạo voucher';
    if (v) {
      for (const k of ['code','kind','value','maxDiscount','minOrder','audience','usageLimit','perUserLimit','description']) form.elements[k].value = v[k] ?? '';
      form.elements.startsAt.value = vnTime(v.startsAt);
      form.elements.endsAt.value = vnTime(v.endsAt);
      form.elements.active.checked = !!v.active;
    }
    form.elements[v ? 'kind' : 'code'].focus();
  }
  function persistVoucher(action, v, expected) {
    if (cloud) return API.admin.manageVoucher(action,v,expected || null);
    const list = X().vouchers().filter(x => x.code !== v.code);
    list.unshift(v);
    X().saveVouchers(list);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t || !currentUser || saving) return;
    if (t.hasAttribute('data-grant-coins')) {
      const u=users.get(t.dataset.grantCoins); if(!u || u.id===currentUser) return;
      const raw=prompt('Số Xu muốn thêm cho '+u.email+' (1–100000):'); if(raw===null)return;
      const amount=Number(raw); if(!Number.isInteger(amount)||amount<1||amount>100000){flash('Số Xu không hợp lệ.',true);return;}
      const reason=prompt('Lý do tặng Xu:','Hỗ trợ khách hàng'); if(!reason?.trim()||reason.length>100)return;
      if(confirm('Thêm '+amount+' Xu cho '+u.email+'?')) act(()=>API.admin.grantCoins(u.id,amount,reason.trim(),crypto.randomUUID()),'Đã thêm Xu.');
      return;
    }
    if(t.dataset.shopReview){
      const name=t.closest('tr').cells[0].textContent;
      const detail=t.dataset.next==='suspended'?' Sản phẩm đang bán sẽ bị ẩn và shop không thể nhận đơn mới.':t.dataset.current==='suspended'?' Shop cần đăng lại sản phẩm đã ẩn.':'';
      if(confirm(t.textContent+' gian hàng “'+name+'”?'+detail))
        act(()=>API.admin.reviewStore(t.dataset.shopReview,t.dataset.current,t.dataset.next),'Đã cập nhật gian hàng.');
      return;
    }
    if(t.hasAttribute('data-dashboard-report')){
      const rows=Array.from(document.querySelectorAll('.dashboard-metrics .admin-kpi'),el=>Array.from(el.children,c=>c.textContent.trim()));
      window.WeBuyCSV('webuy-tong-quan',[['Kỳ',t.dataset.dashboardReport],['Từ',t.dataset.from],['Đến',t.dataset.to],['Chỉ số','Giá trị','Chi tiết'],...rows,['Giá trị giao dịch là tổng đơn đã trả trước chi phí. Các số liệu nhóm và tài khoản tính tại thời điểm xem.']]);
      return;
    }
    if (t.hasAttribute('data-export-users')) {
      const cell = v => {
        let value = String(v ?? '').replace(/[\r\n\t]/g,' ');
        if (/^\s*[=+\-@]/.test(value)) value = "'" + value;
        return '"' + value.replaceAll('"','""') + '"';
      };
      const rows = [['Tài khoản','Họ tên','Vai trò','Cửa hàng','Đơn','Xu'],
        ...Array.from(users.values(),u=>[u.email,u.name,roles[u.role],u.storeName,u.orderCount,u.coins])];
      const file = new Blob(['\ufeff',rows.map(row=>row.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});
      const a = document.createElement('a');
      a.href=URL.createObjectURL(file); a.download='webuy-'+tab+'.csv'; a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
      return;
    }
    if (t.dataset.adminTab) {
      tab=t.dataset.adminTab;
      if (narrow.matches && !tabs.inert) closeMenu();
      window.scrollTo(0,0);
      if (tab==='shipping' || location.hash==='#shipping') history.replaceState(null,'',location.pathname+location.search+(tab==='shipping'?'#shipping':''));
      render(); return;
    }
    if (t.hasAttribute('data-waiting')) { filters.shipping=initialShipping(); render(); return; }
    if (t.dataset.syncGhn) {
      act(()=>API.shipping.syncStatus(t.dataset.syncGhn),'Đã đồng bộ trạng thái từ GHN.');
      return;
    }
    if (t.dataset.createShipment) {
      const id=t.dataset.createShipment;
      if (confirm('Tạo vận đơn GHN thử nghiệm cho đơn '+id+'?')) {
        act(()=>API.shipping.createShipment(id),'Đã có vận đơn GHN.');
      }
      return;
    }
    if (t.hasAttribute('data-admin-refresh')) { render(); return; }
    if (t.hasAttribute('data-reset-filter')) {
      Object.keys(filters[tab]).forEach(k => filters[tab][k] = k === 'offset' ? 0 : '');
      render(); return;
    }
    if (t.dataset.page) {
      filters[tab].offset = Math.max(0,filters[tab].offset+Number(t.dataset.page)*limit);
      render(); return;
    }
    if (t.hasAttribute('data-clear-voucher')) { editVoucher(null); return; }
    if (t.dataset.editVoucher) { editVoucher(vouchers.get(t.dataset.editVoucher)); return; }
    if (t.dataset.toggleVoucher) {
      const v = vouchers.get(t.dataset.toggleVoucher);
      if (v && confirm(`${v.active ? 'Tắt' : 'Bật'} voucher ${v.code}?`)) {
        act(() => persistVoucher('toggle',{...v,active:!v.active},v), 'Đã cập nhật voucher.');
      }
      return;
    }
    if (t.dataset.ship) {
      const {ship,next} = t.dataset;
      if (confirm(delivery.confirmation(ship,next))) {
        act(() => cloud ? API.fulfillment.update(ship,next) : local.setFulfillment(ship,next), 'Đã cập nhật giao hàng.');
      }
      return;
    }
    if (t.dataset.adminCancel) {
      const o = orders.get(t.dataset.adminCancel);
      if (!o) return;
      const refund = o.status === 'PAID_DEMO' && delivery.state(o) === 'DELIVERED';
      if (refund && !confirm(`Hoàn tiền mô phỏng đơn ${o.id} (${money(o.total)})? Xu và lượt voucher sẽ được hoàn.`)) return;
      const reason = refund ? 'Hoàn tiền mô phỏng' : prompt(`${o.status === 'PAID_DEMO' ? 'Hủy và hoàn tiền mô phỏng cho' : 'Hủy'} đơn ${o.id} (${money(o.total)})? Nhập lý do hoặc bấm Hủy để quay lại.`, 'Quản trị viên xử lý');
      if (reason === null) return;
      if (!reason.trim() || reason.length > 200) return flash('Nhập lý do từ 1 đến 200 ký tự.',true);
      act(() => refund ? API.orders.refundDemo(o.id) : API.admin.resolveOrder(o.id,o.status,reason.trim()),refund ? 'Đã hoàn tiền mô phỏng.' : o.status === 'PAID_DEMO' ? 'Đã hủy và hoàn tiền mô phỏng.' : 'Đã hủy đơn.');
      return;
    }
    if (t.dataset.approveProduct) {
      act(() => API.admin.reviewProduct(t.dataset.approveProduct, true), 'Đã duyệt, sản phẩm đã lên sàn.');
      return;
    }
    if (t.dataset.rejectProduct) {
      const note = prompt('Lý do từ chối (người bán sẽ thấy để sửa lại):', '');
      if (note === null) return;
      if (note.trim().length < 3) return flash('Hãy ghi lý do từ chối (ít nhất 3 ký tự).', true);
      act(() => API.admin.reviewProduct(t.dataset.rejectProduct, false, note.trim()), 'Đã từ chối và báo cho người bán.');
      return;
    }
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
    if (t.dataset.saveRole) {
      const u = users.get(t.dataset.saveRole);
      if (!u || u.id === currentUser) return;
      const next = t.closest('tr').querySelector('[data-role-user]').value;
      if (next === u.role) return;
      const warning = next === 'admin' ? ' Tài khoản này sẽ được xem dữ liệu khách hàng, xử lý đơn và phân quyền.' : '';
      if (confirm(`Đổi ${u.email} từ ${roles[u.role]} sang ${roles[next]}?${warning}`)) {
        act(() => API.admin.setRole(u.id,next),'Đã đổi vai trò.');
      }
      return;
    }
    if (t.dataset.review && confirm(t.dataset.status==='hidden' ? 'Ẩn đánh giá này?' : 'Hiển thị lại đánh giá này?')) act(async () => {
      if (cloud) return API.admin.setReviewStatus(Number(t.dataset.review), t.dataset.status);
      const list = get('reviews', []); const r = list.find(x => x.id === t.dataset.review); if (r) r.status = t.dataset.status; put('reviews', list);
    }, 'Đã cập nhật đánh giá.');
  });
  document.addEventListener('submit', e => {
    // Dùng getAttribute: form có ô name="id" thì e.target.id trả về ô đó chứ không phải id của form
    if (!root.contains(e.target)) return;
    e.preventDefault();
    if (!currentUser || saving) return;
    if (e.target.hasAttribute('data-dash-filter')) {
      const fd = Object.fromEntries(new FormData(e.target));
      if (fd.preset === 'custom') {
        const D = 86400000, a = vnMidnight(fd.from), b = vnMidnight(fd.to);
        if (!fd.from || !fd.to || Number.isNaN(a) || Number.isNaN(b)) return flash('Chọn đủ ngày bắt đầu và ngày kết thúc.', true);
        if (a > b) return flash('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.', true);
        if (a > Date.now()) return flash('Ngày bắt đầu không được ở tương lai.', true);
        if ((b - a) / D + 1 > 366) return flash('Chỉ xem tối đa 366 ngày mỗi lần.', true);
      }
      Object.assign(dashFilter, { preset: DASH_PRESETS[fd.preset] ? fd.preset : '30d', from: fd.from || '', to: fd.to || '' });
      render(); return;
    }
    if (e.target.dataset.adminFilter) {
      const form = Object.fromEntries(new FormData(e.target));
      filters[tab] = {...form,q:form.q.trim(),offset:0};
      render(); return;
    }
    const formId = e.target.getAttribute('id');
    if (formId === 'product-form') { e.preventDefault(); void submitProduct(e.target); return; }
    if (formId === 'product-filter') { e.preventDefault(); const f = new FormData(e.target); prodFilter.q = String(f.get('q') || '').trim(); prodFilter.status = String(f.get('status') || ''); render(); return; }
    const fd = Object.fromEntries(new FormData(e.target));
    if (formId === 'category-form') { e.preventDefault(); act(() => API.admin.saveCategory(fd.id, fd.name, Number(fd.sort) || 0), 'Đã lưu danh mục.'); }
    if (formId === 'voucher-form') {
      const current = vouchers.get(e.target.dataset.edit);
      const code = fd.code.toUpperCase();
      if (!current && vouchers.has(code)) return flash('Mã đã tồn tại. Hãy dùng nút Sửa.',true);
      const time = k => current && vnTime(current[k]) === fd[k] ? current[k] : fd[k] ? isoTime(fd[k]) : new Date().toISOString();
      const v = { code, kind:fd.kind, value:Number(fd.value), maxDiscount:fd.maxDiscount ? Number(fd.maxDiscount) : null,
        minOrder:Number(fd.minOrder)||0, audience:fd.audience, startsAt:time('startsAt'), endsAt:time('endsAt'),
        usageLimit:fd.usageLimit ? Number(fd.usageLimit) : null, perUserLimit:Number(fd.perUserLimit)||1,
        active:!!fd.active, description:fd.description.trim() };
      if (v.kind === 'percent' && v.value > 100) return flash('Phần trăm giảm từ 1 đến 100.',true);
      if (Date.parse(v.endsAt) <= Math.max(Date.now(),Date.parse(v.startsAt))) return flash('Thời điểm kết thúc phải sau lúc bắt đầu và sau hiện tại.',true);
      if (v.usageLimit && v.usageLimit < current?.usedCount) return flash('Giới hạn không thể thấp hơn số lượt đã dùng.',true);
      act(() => persistVoucher(current?'edit':'create',v,current),'Đã lưu voucher ' + code + '.');
    }
  });

  function access({session,profile}) {
    if (!session) return lockAdmin('Bạn chưa đăng nhập.');
    if (!profile || profile.id !== session.user.id || profile.role !== 'admin') {
      return lockAdmin('403 · Chỉ quản trị viên được truy cập.',true);
    }
    if (currentUser === profile.id) return;
    if (currentUser) lockAdmin('');
    currentUser = profile.id;
    if (location.hash==='#shipping') tab='shipping';
    toggle.hidden = tabs.hidden = tools.hidden = false;
    setMenu(!narrow.matches);
    note.textContent = `${profile.email} · Quản trị viên`;
    render();
  }
  if (cloud) {
    window.addEventListener('webuy:session', e => access(e.detail));
    if (window.WeBuyAuthUI?.getSession()) access({session:WeBuyAuthUI.getSession(),profile:WeBuyAuthUI.getProfile()});
    window.addEventListener('pageshow', e => {
      if (e.persisted) { lockAdmin('Đang kiểm tra lại quyền…'); window.WeBuyAuthUI.refresh(); }
    });
  } else if (API && window.WEBUY_API_CONFIG?.mode === 'mock') {
    currentUser = 'demo';
    toggle.hidden = tabs.hidden = tools.hidden = false;
    setMenu(!narrow.matches);
    note.textContent = 'Bản thử trên trình duyệt. Không kết nối dữ liệu quản trị WeBuy.';
    render();
  } else lockAdmin('Không thể kết nối với máy chủ. Hãy tải lại trang.');
})();

document.addEventListener('click', async e=>{const b=e.target.closest('[data-close-demand]');if(!b||!confirm('Đóng yêu cầu đấu giá này?'))return;b.disabled=true;try{await window.WeBuyAPI.bids('admin_close',{id:b.dataset.closeDemand});location.reload();}catch(err){alert(err.message||'Không thể đóng yêu cầu');b.disabled=false;}});

document.addEventListener('click',async e=>{const b=e.target.closest('[data-moderate-quote]');if(!b||!confirm(b.textContent.trim()+'?'))return;b.disabled=true;try{await window.WeBuyAPI.bids('admin_moderate',{quoteId:b.dataset.moderateQuote,hidden:b.dataset.hidden==='true'});location.reload();}catch(err){alert(err.message||'Không thể kiểm duyệt');b.disabled=false;}});
