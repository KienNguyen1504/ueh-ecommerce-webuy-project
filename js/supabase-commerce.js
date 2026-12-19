/* Mua chung trên các trang root. Cùng API client với Auth, catalog, giỏ và đơn của Nhi. */
(() => {
  'use strict';

  const API = window.WeBuyAPI;
  if (window.WeBuyLan || API?.mode !== 'supabase') return;

  const page = location.pathname.split('/').pop();
  const params = new URLSearchParams(location.search);
  const byId = id => document.getElementById(id);
  const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let invitedGroup = params.get('group')?.toLowerCase();
  const loginUrl = () => 'login.html?' + new URLSearchParams({
    next: (page || 'index.html') + location.search + location.hash
  });
  const paymentUrl = orderId => 'order-payment.html?id=' + encodeURIComponent(orderId);
  const gatewayUrl = orderId => 'payment-sandbox.html?order=' + encodeURIComponent(orderId);
  const active = slot => ['HOLD', 'CONFIRMED', 'ORDERED'].includes(slot?.status);
  const canPay = (group, slot) => (group.isCreator || Number(group.confirmedCount)>0) && (slot?.status === 'HOLD'
    ? ['OPEN', 'FULL'].includes(group.status)
    : group.status === 'OPEN' && !active(slot));
  const payLabel = slot => slot?.orderId && slot.status === 'HOLD' ? 'Tiếp tục thanh toán' : 'Xác nhận suất';
  const detailUrl = (productId, groupId) => 'product-detail.html?' + new URLSearchParams(
    groupId ? { id: productId, group: groupId } : { id: productId }
  );
  const loginLink = () => `<a class="btn btn-outline" href="${esc(loginUrl())}">Đăng nhập</a>`;
  const errorText = error => error?.status === 0
    ? 'Chưa nhận được kết quả từ máy chủ. Hãy thử lại.'
    : API.ui.errorMessage(error);

  let session;
  let product;
  let snapshots = [];
  let cart = { items: [], count: 0 };
  let clockOffset = 0;
  let polling;
  let busy = false;
  let checkoutRequest;
  let toastTimer;
  window.WeBuyLiveCommerce = { get product() { return product; } };

  function toast(text, error = false) {
    const box = byId('app-toast');
    if (!box) return;
    box.textContent = text;
    box.className = 'app-toast show' + (error ? ' is-error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove('show'), 3600);
  }

  function updateHeader() {
    document.querySelectorAll('[data-cart-count]').forEach(node => {
      node.textContent = String(cart.count);
      node.setAttribute('aria-label', `${cart.count} sản phẩm trong giỏ hàng`);
    });
    document.querySelectorAll('.header-avatar').forEach(link => {
      link.href = session ? 'profile.html' : loginUrl();
    });
  }

  function updateClocks() {
    document.querySelectorAll('[data-live-deadline]').forEach(node => {
      const remaining = Math.max(0, Math.ceil((Date.parse(node.dataset.liveDeadline) - Date.now() - clockOffset) / 1000));
      const minutes = Math.floor(remaining / 60);
      if (!remaining && page === 'checkout.html' && !checkoutRequest && promo.quote) {
        promo.quote = null;
        byId('checkout-form').querySelector('[type="submit"]').disabled = true;
        byId('live-order-status').textContent = 'Đã hết thời gian giữ suất. Hãy quay lại sản phẩm để chọn nhóm còn chỗ.';
      }
      node.textContent = minutes >= 1440 ? `${Math.floor(minutes/1440)} ngày ${Math.floor(minutes/60)%24} giờ` : minutes >= 60 ? Math.floor(minutes / 60) + ' giờ ' + (minutes % 60) + ' phút' : remaining ? `${minutes}:${String(remaining % 60).padStart(2, '0')}` : 'Hết giờ';
    });
  }

  const region = () => {
    try { return JSON.parse(localStorage.getItem('webuy_demo_v2_location') || '{}')?.code || 'all'; }
    catch { return 'all'; }
  };
  const groupAction = (action, id, label) => `<button type="button" class="group-action-link"
    data-live-action="${action}" data-target="${esc(id)}" ${busy ? 'disabled' : ''}>${label}</button>`;

  function renderGroups() {
    if (!product) return;
    const list = byId('available-groups');
    const requested = invitedGroup;
    const area = region();
    const sorted = snapshots.filter(({group:g,myReservation:r})=>g.isCreator || Number(g.confirmedCount)>0 || r?.paid).sort((a, b) =>
      Number(b.group.id === requested) - Number(a.group.id === requested)
      || Number(b.group.regionCode === area) - Number(a.group.regionCode === area));
    const joinable = sorted.find(({ group, myReservation }) =>
      (!requested || group.id === requested) && canPay(group, myReservation));
    const join = byId('join-group-btn');
    join.dataset.liveAction = 'groupCheckout';
    join.dataset.target = joinable?.group.id || '';
    join.disabled = busy || !joinable;
    join.textContent = joinable ? payLabel(joinable.myReservation) : 'Chưa có nhóm phù hợp';
    join.hidden = !joinable;
    byId('create-group-btn').disabled = busy;
    byId('missing-group').hidden = !requested || sorted.some(({ group }) => group.id === requested);

    const html = sorted.map(({ group: g, myReservation: r }) => {
      const label = g.isCreator && !Number(g.confirmedCount) && ['OPEN','FULL'].includes(g.status) ? 'Chờ bạn thanh toán để mở nhóm' : ({
        OPEN: 'Đang ghép nhóm', FULL: 'Đã đủ chỗ · Chờ thanh toán',
        COMPLETED: 'Đã chốt nhóm', EXPIRED: 'Đã hết hạn', CANCELLED: 'Đã hủy'
      })[g.status];
      const actions = [];
      if (canPay(g, r)) actions.push(groupAction('groupCheckout', g.id, payLabel(r)));
      if (r?.status === 'HOLD' && !r.orderId) actions.push(groupAction('cancelReservation', r.id, 'Hủy suất'));
      if (g.canCancel) actions.push(groupAction('cancel', g.id, 'Hủy nhóm'));
      if (r?.orderId) actions.push(`<a class="group-action-link" href="${esc(paymentUrl(r.orderId))}">Xem đơn ${esc(r.orderId)}</a>`);
      const regionName = window.WeBuyRegions?.find(item => item.code === g.regionCode)?.name || g.regionCode;
      const end = ['OPEN', 'FULL'].includes(g.status) ? ` · Hạn nhóm <span data-live-deadline="${esc(g.endsAt)}"></span>` : '';
      const slot = r ? `<p>Suất của bạn · ${money(r.unitPriceSnapshot)} · ${({
        HOLD: 'Giữ tạm · Chưa thanh toán', CONFIRMED: 'Chưa thanh toán', ORDERED: r.paid ? 'Đã thanh toán · Đã xác nhận suất' : 'Đã tạo đơn', CANCELLED: 'Đã hủy', EXPIRED: 'Đã hết hạn'
      })[r.status]}${['HOLD', 'CONFIRMED'].includes(r.status) ? ` · Còn <span data-live-deadline="${esc(r.expiresAt)}"></span>` : ''}</p>` : '';
      return `<article class="available-group" data-group-status="${esc(g.status)}" id="group-${esc(g.id)}">
        <div class="group-row"><strong>Nhóm ${esc(g.id.slice(-6).toUpperCase())}</strong><span class="group-status-label">${label}</span><b>${g.occupied}/${g.capacity} chỗ</b></div>
        <div class="mini-track"><span style="width:${100 * g.occupied / g.capacity}%"></span></div>
        <small>${esc(regionName)} · ${g.confirmedCount}/${g.capacity} đã thanh toán${end}</small>${slot}
        <div class="group-tools">${actions.join('')}</div>
        ${Number(g.confirmedCount) > 0 || active(r) || g.canCancel ? `<div class="group-social">
          ${Number(g.confirmedCount) > 0 ? `<button type="button" class="group-social-btn is-share" data-live-action="share" data-target="${esc(g.id)}" ${busy ? 'disabled' : ''}><span aria-hidden="true">🔗</span>Chia sẻ nhóm</button>` : ''}
          ${active(r) || g.canCancel ? `<button type="button" class="group-social-btn is-chat" data-chat-group="${esc(g.id)}" data-chat-product="${esc(product.id)}"><span aria-hidden="true">💬</span>Chat nhóm</button>` : ''}
        </div>` : ''}
      </article>`;
    }).join('') || '<p class="muted">Chưa có nhóm mua đang hoạt động.</p>';
    if (list.dataset.liveMarkup !== html) {
      list.innerHTML = html;
      list.dataset.liveMarkup = html;
    }
    updateClocks();
  }

  function refreshGroups() {
    if (!product) return Promise.resolve();
    if (polling) return polling;
    const userId = session?.user.id;
    polling = (async () => {
      try {
        const result = await API.groups.list(product.id);
        const requested = invitedGroup;
        if (uuid.test(requested || '') && !result.items.some(item => item.group.id === requested)) {
          const invited = await API.groups.get(requested).catch(error => {
            if (error.status !== 404) throw error;
            return null;
          });
          if (invited?.group.productId === product.id) result.items.push(invited);
        }
        if (session?.user.id !== userId) return;
        snapshots = result.items;
        clockOffset = Date.parse(result.serverNow) - Date.now();
        renderGroups();
      } catch (error) {
        toast(errorText(error), true);
      }
    })().finally(() => { polling = null; });
    return polling;
  }

  function showGroupFull(groupId) {
    const suggested = snapshots.filter(({ group, myReservation }) =>
      group.id !== groupId && group.status === 'OPEN' && !active(myReservation));
    const dialog = document.createElement('dialog');
    dialog.className = 'app-modal';
    dialog.innerHTML = `<h2>Nhóm đã đầy</h2>${suggested.length
      ? `<p>Bạn có thể tham gia nhóm còn chỗ.</p><ul>${suggested.map(({ group }) =>
        `<li><a href="${esc(detailUrl(product.id, group.id))}">Nhóm ${esc(group.id.slice(-6).toUpperCase())} · ${group.occupied}/${group.capacity}</a></li>`).join('')}</ul>`
      : '<p>Hiện chưa có nhóm khác còn chỗ. Bạn có thể tạo nhóm ở khu vực khác.</p>'}
      <form method="dialog"><button class="btn btn-outline">Đóng</button></form>`;
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
  }

  async function groupRequest(operation, args) {
    const storageKey = 'webuy_group_request:' + JSON.stringify([session.user.id, operation, ...args]);
    let key;
    try { key = sessionStorage.getItem(storageKey); } catch { /* Chế độ riêng tư có thể chặn bộ nhớ. */ }
    if (!key) {
      key = API.newRequestId();
      try { sessionStorage.setItem(storageKey, key); } catch { /* SDK vẫn retry cùng key trong request này. */ }
    }
    try {
      return await API.groups[operation](...args, key);
    } catch (error) {
      if (!error.status || error.status >= 500) key = null;
      throw error;
    } finally {
      if (key) {
        try { sessionStorage.removeItem(storageKey); } catch { /* Không có dữ liệu lưu để xóa. */ }
      }
    }
  }

  async function loadDetail() {
    const grid = document.querySelector('.detail-grid');
    const missing = byId('detail-not-found');
    missing.querySelector('h2').textContent = 'Không tìm thấy sản phẩm';
    missing.querySelector('p').textContent = 'Sản phẩm bạn đang tìm không tồn tại hoặc liên kết không hợp lệ.';
    missing.hidden = true;
    grid.hidden = true;
    try {
      const result = await API.products.get(params.get('id') || '');
      product = result.status === 'published' ? { ...result, image: API.imageUrl(result.image, result.id) } : null;
    } catch (error) {
      if (error.status === 404) product = null;
      else {
        missing.querySelector('h2').textContent = 'Chưa tải được sản phẩm';
        missing.querySelector('p').textContent = errorText(error);
        missing.hidden = false;
        return;
      }
    }
    document.dispatchEvent(new Event('webuy:live-product'));
    if (!product) return;
    if(params.get('createGroup')==='1') setTimeout(()=>byId('create-group-btn')?.scrollIntoView({block:'center'}),500);
    document.querySelector('.available-groups-section h3').textContent = 'Nhóm mua';
    byId('create-group-btn').dataset.liveAction = 'create';
    byId('detail-add-cart').dataset.liveAction = 'retailCart';
    byId('join-group-btn').disabled = true;
    await refreshGroups();
  }

  const chosen = params.get('item') || params.get('itemIds') || params.get('items');
  const requestedLines = chosen ? new Set(chosen.split(',').map(s => s.trim())) : null;
  const selectedItems = () => cart.items.filter(item => item.available && (!requestedLines || requestedLines.has(item.id)));

  function renderCart() {
    const list = byId('cart-items');
    list.innerHTML = !session ? `<div class="empty-panel"><h2>Đăng nhập để xem giỏ hàng</h2><p>Giỏ hàng và các suất mua chung được lưu theo tài khoản của bạn.</p>${loginLink()}</div>` : cart.items.map(item => `<article class="cart-item ${item.kind === 'group' ? (item.available ? 'is-ready' : 'is-blocked') : 'is-retail'}">
      <a class="cart-thumb" href="${esc(detailUrl(item.productId, item.groupId))}"><img data-product-image="${esc(item.productId)}" src="${esc(API.imageUrl(item.image, item.productId))}" alt=""></a>
      <div class="cart-item-main"><span class="cart-kind">${item.kind === 'group' ? 'Mua chung' : 'Chưa chọn nhóm'}</span>
      <a class="cart-item-title" href="${esc(detailUrl(item.productId, item.groupId))}">${esc(item.name)}</a>
      <span class="cart-item-state">${item.kind === 'retail' ? 'Chọn một nhóm để nhận giá mua chung' : item.available ? 'Sẵn sàng đặt đơn' : 'Chưa thể đặt đơn'}</span>
      <div class="cart-item-bottom"><div class="qty-inline">
        <span>1 suất</span>
      </div>${groupAction('remove', item.id, 'Xóa khỏi giỏ')}</div></div>
      ${item.kind === 'retail' ? `<a class="cart-line-price cart-pick-group" href="${esc(detailUrl(item.productId, item.groupId))}">Chọn nhóm →</a>` : `<strong class="cart-line-price">${item.lineTotal == null ? '—' : money(item.lineTotal)}</strong>`}</article>`).join('')
      || '<div class="empty-panel"><h2>Giỏ hàng của bạn đang trống</h2><p>Khám phá những món đồ bạn thích và rủ bạn bè mua chung nhé.</p><a class="btn btn-primary" href="products.html">Khám phá sản phẩm</a></div>';
    const ready = selectedItems();
    byId('cart-subtotal').textContent = money(ready.filter(item=>item.kind==='group').reduce((total, item) => total + item.lineTotal, 0));
    byId('cart-ready-count').textContent = ready.filter(item=>item.kind==='group').length + ' mục sẵn sàng';
    byId('cart-pending-note').textContent = 'Tạm tính chỉ gồm suất mua chung hợp lệ. Các món chưa chọn nhóm chưa được tính.';
    const checkout = byId('cart-checkout');
    checkout.setAttribute('aria-disabled', String(!ready.length));
    checkout.classList.toggle('is-disabled', !ready.length);
  }

  function renderCheckout() {
    const form = byId('checkout-form');
    const summary = byId('checkout-summary');
    const ready = selectedItems().filter(item => item.kind === 'group');
    ++quoteSeq;
    promo.quote = null;
    const groupItems = ready.filter(item => item.kind === 'group');
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    submit.textContent = groupItems.length ? 'Tiếp tục thanh toán' : 'Đặt hàng và thanh toán';
    form.hidden = !ready.length || !session;
    if (!session || !ready.length) {
      summary.innerHTML = session ? '<p>Chưa có sản phẩm có thể đặt đơn.</p>' : loginLink();
      return;
    }
    if (groupItems.length) {
      document.querySelector('.page-title-row h1').textContent = 'Thanh toán mua chung';
      document.querySelector('.page-title-row h1 + p').textContent = 'Bạn nhận suất khi thanh toán thành công. Nếu hết hạn mà nhóm chưa đủ người thanh toán, bạn được hoàn 100% số tiền đã trả.';
    }
    const deadline = groupItems.map(i => i.holdExpiresAt).filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    summary.innerHTML = (deadline ? `<p>Giữ tạm · Chưa thanh toán · Còn <strong data-live-deadline="${esc(deadline)}"></strong></p>` : '') + ready.map(item => `<div class="checkout-line wb-checkout-product">${API.ui.productThumbnail(item)}<span>${esc(item.name)} <small>× ${item.quantity}</small></span>
      <strong>${money(item.lineTotal)}</strong></div>`).join('') +
      `<div class="checkout-total"><span>Tạm tính</span><strong>${money(ready.reduce((sum, item) => sum + item.lineTotal, 0))}</strong></div>
      <div class="voucher-box"><label for="voucher-code">Mã giảm giá</label><div class="voucher-row"><input id="voucher-code" autocomplete="off" maxlength="30" placeholder="VD: WEBUY10" value="${esc(promo.voucher)}"><button type="button" class="btn btn-outline" id="voucher-apply">Áp dụng</button></div>
        <label class="voucher-coins"><input type="checkbox" id="use-coins" ${promo.coins ? 'checked' : ''}> Dùng Xu (1 Xu = 100đ, tối đa 10% tiền hàng, tối thiểu 10 Xu)</label><div id="coin-choice" ${promo.coins ? '' : 'hidden'}><label for="coin-amount">Số Xu muốn dùng</label><div class="voucher-row"><input id="coin-amount" type="number" min="10" step="1" value="${promo.coinAmount}" ${promo.coins ? '' : 'disabled'}><button type="button" class="btn btn-outline" id="coin-apply">Áp dụng Xu</button></div><p id="coin-limit" class="muted"></p></div></div>
      <div id="checkout-quote" aria-live="polite"><p class="muted">Đang tính phí ship và giảm giá trên máy chủ…</p></div>`;
    updateClocks();
    void refreshQuote();
  }

  /* QC V2: server tính phí ship theo khu vực, voucher và Xu. Trình duyệt chỉ hiển thị kết quả. */
  const promo = { voucher: '', coins: false, coinAmount: 10, quote: null };
  let quoteSeq = 0;
  let destinationSeq = 0;
  const usesGhn = () => Boolean(byId('use-ghn')?.checked);
  const destination = () => ({
    province_id: Number(byId('ghn-province').value),
    to_district_id: Number(byId('ghn-district').value),
    to_ward_code: byId('ghn-ward').value
  });

  // Address selectors are optional. A partial address must never submit a stale price.
  async function changeDestination(event) {
    if (checkoutRequest) return;
    const seq = ++destinationSeq;
    const note = byId('ghn-note');
    const retry = byId('ghn-retry');
    retry.hidden = true;
    retry.onclick = () => changeDestination({ target: event.target });
    byId('checkout-address').placeholder = usesGhn() ? 'Số nhà, tên đường, tòa nhà' : 'Số nhà, đường, phường/xã, tỉnh/thành';
    const fields = [
      ['ghn-province','provinces','provinceId','provinceName','Chọn tỉnh / thành phố'],
      ['ghn-district','districts','districtId','districtName','Chọn quận / huyện'],
      ['ghn-ward','wards','wardCode','wardName','Chọn phường / xã']
    ];
    const index = fields.findIndex(([id]) => id === event.target.id) + 1;
    byId('ghn-destination').hidden = !usesGhn();
    byId('zone-destination').hidden = usesGhn();
    for (const [id,,,,label] of fields.slice(index)) {
      const el = byId(id);
      el.replaceChildren(new Option(label, ''));
      el.disabled = true;
    }
    note.textContent = '';
    void refreshQuote();
    if (!usesGhn() || !fields[index] || (index && !event.target.value)) return;
    const [id,action,key,label] = fields[index];
    note.textContent = 'Đang tải danh sách…';
    try {
      const { data } = await API.checkout.shipping(action, {
        province_id: destination().province_id, district_id: destination().to_district_id
      });
      if (seq !== destinationSeq) return;
      const el = byId(id);
      const hasHanoi = index === 0 && data.some(row => row[key] && /^(?:thành phố )?hà nội$/i.test(row[label]?.trim()));
      const options = data.filter(row => !(hasHanoi && /^(?:thành phố )?hà nội\s*0?2$/i.test(row[label]?.trim())) && row[key] && row[label] && !/^test\b/i.test(row[label]));
      options.sort((a, b) => a[label].localeCompare(b[label], 'vi'));
      for (const row of options) el.add(new Option(row[label], String(row[key])));
      retry.hidden = options.length > 0;
      el.disabled = !options.length;
      note.textContent = options.length ? '' : 'Không có dữ liệu khu vực. Bạn có thể bỏ chọn GHN để dùng phí theo vùng.';
    } catch (error) {
      if (seq !== destinationSeq) return;
      note.textContent = errorText(error);
      retry.hidden = false;
    }
  }

  // Only a server quote can authorize a discount. Refresh even after a rejected
  // quote (promo.quote is null in that case) when the wallet changes.
  let observedBalance, checkingWallet = false;
  function walletBalance() {
    const state = window.WeBuyRewards?.getState?.();
    return state?.checkin ? state.balance : undefined;
  }

  function onWalletChange() {
    const balance = walletBalance();
    if (balance === undefined || balance === observedBalance) return;
    observedBalance = balance;
    if (byId('checkout-quote') && !checkoutRequest) void refreshQuote();
  }

  async function refreshQuote(retryWallet = true) {
    const box = byId('checkout-quote');
    const ready = selectedItems().filter(item => item.kind === 'group');
    if (!box || !ready.length || !session) return;
    if (checkoutRequest) return;
    const seq = ++quoteSeq;
    const delivery = byId('delivery-info');
    delivery.hidden = true;
    observedBalance = walletBalance();
    promo.quote = null;
    const submit = byId('checkout-form').querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      const ids = ready.map(item => item.id);
      const waitingAddress = usesGhn() && !destination().to_ward_code;
      box.innerHTML = '<p class="muted">Đang tính phí giao hàng…</p>';
      const area = byId('checkout-zone')?.value || region();
      const [q, ship] = await Promise.all([
        API.checkout.quote(ids, area, promo.voucher || null, promo.coins ? promo.coinAmount : 0),
        usesGhn() && !waitingAddress ? API.checkout.shipping('quote_shipping', { ...destination(), cart_item_ids: ids, voucher_code: promo.voucher || null, use_coins: promo.coins ? promo.coinAmount : 0 }) : null
      ]);
      if (seq !== quoteSeq) return;
      if (observedBalance !== undefined && observedBalance !== Number(q.coinBalance)) {
        if (retryWallet) {
          await window.WeBuyRewards.sync();
          // A changed balance already started a newer quote via webuy:wallet.
          if (seq === quoteSeq) return refreshQuote(false);
          return;
        }
        box.innerHTML = '<p class="form-error" role="alert">Số dư ví và báo giá chưa đồng bộ. Hãy tính lại trước khi thanh toán.</p>' +
          '<button type="button" class="btn btn-outline" id="quote-retry">Tính lại phí</button>';
        return;
      }
      if (ship) {
        if (retryWallet && ship.discount != null && ship.discount !== q.voucherDiscount + q.coinDiscount) {
          return refreshQuote(false);
        }
        if (!ship.shippingQuoteId || (ship.subtotal ?? ship.netGoods) !== q.subtotal || (ship.discount != null && ship.discount !== q.voucherDiscount + q.coinDiscount)) throw new API.ApiError(409,'CART_CHANGED','Hãy tải lại giỏ hàng để tính lại phí.');
        q.total = ship.discount == null ? q.total + ship.shippingFee - q.shippingFee : ship.total;
        q.shippingFee = ship.shippingFee;
        q.shipping = { ...ship, baseFee: ship.rawShippingFee };
        q.shippingQuoteId = ship.shippingQuoteId;
      }
      q.regionCode = ship?.regionCode || area;
      if (seq !== quoteSeq) return;
      const limit = Math.min(Number(q.coinBalance)||0, Number(q.coinCap)||0);
      if (byId('coin-amount')) { byId('coin-amount').max = String(limit); }
      if (byId('coin-limit')) byId('coin-limit').textContent = `Số dư ${q.coinBalance} Xu · Tối đa ${limit} Xu cho đơn này.`;
      const invalidCoins = promo.coins && (promo.coinAmount > limit || promo.coinAmount < 10 || Number(q.coinUsed) !== promo.coinAmount);
      const err = q.voucherError || q.coinError || (invalidCoins ? {message:'Số Xu đã chọn không hợp lệ. Hãy chọn lại trong giới hạn cho phép.'} : null);
      const insufficient = err?.code === 'COINS_NOT_APPLICABLE' && Number(q.coinBalance) < 10;
      if (!err && !waitingAddress) {
        promo.quote = q;
        submit.disabled = false;
        updateClocks();
      }
      const zoneText = ship ? (ship.fallbackUsed ? 'GHN chưa có giá, dùng phí theo vùng' : 'GHN') : (q.shipping?.zone || '');
      if (!err && promo.quote) {
        const carrier = ship && !ship.fallbackUsed ? 'GHN' : 'Giao theo khu vực';
        const eta = q.shipping?.expectedDeliveryAt;
        const days = Number(q.shipping?.etaDays);
        let schedule = days > 0 ? `Dự kiến ${days} ngày` : '';
        if (eta && Number.isFinite(Date.parse(eta))) {
          const date = new Date(eta).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
          schedule = 'Dự kiến giao ' + date;
        }
        const fee = q.shippingFee ? money(q.shippingFee) : 'Miễn phí';
        delivery.innerHTML = `<div class="ship-head">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 17H2V5h13v12H8m7-9h4l3 5v4h-2m-5 0h1m-1-4h7"/><circle cx="5.5" cy="17.5" r="2.3"/><circle cx="18" cy="17.5" r="2.3"/>
          </svg>
          <div><strong>${carrier}</strong>${esc(schedule)}</div>
        </div>
        <div class="ship-line"><span>Phí giao hàng</span><b>${fee}</b></div>
        <div class="ship-line ship-total"><span>Tổng thanh toán</span><b>${money(q.total)}</b></div>`;
        delivery.hidden = false;
      }
      const support = Math.max(0, Number(q.shipping?.baseFee || 0) - q.shippingFee);
      const freeText = q.shipping?.freeThreshold ? ` · miễn phí từ ${money(q.shipping.freeThreshold)}` : '';
      const errHtml = err ? `<p class="form-error" role="alert">${esc(insufficient ? 'Ví chưa đủ 10 Xu. Bỏ chọn Dùng Xu để tiếp tục hoặc tích thêm Xu.' : err.message || err.code)}</p>` : '';
      const voucherHtml = q.voucher ? `<p class="voucher-ok">✓ ${esc(q.voucher.code)}: ${esc(q.voucher.description)}</p>` : '';
      const vDiscHtml = q.voucherDiscount ? `<div class="checkout-line"><span>Giảm giá voucher</span><strong>−${money(q.voucherDiscount)}</strong></div>` : '';
      const coinHtml = q.coinUsed
        ? `<div class="checkout-line"><span>Dùng ${q.coinUsed} Xu</span><strong>−${money(q.coinDiscount)}</strong></div>`
        : `<p class="muted">Số dư: ${Number(q.coinBalance)} Xu · Đơn này dùng được tối đa ${Number(q.coinCap)} Xu.</p>`;
      if (waitingAddress) {
        box.innerHTML = errHtml + voucherHtml + vDiscHtml + coinHtml + `<div class="checkout-line"><span>Tiền hàng sau ưu đãi</span><strong>${money(q.subtotal - (q.voucherDiscount || 0) - (q.coinDiscount || 0))}</strong></div><p class="muted">Chọn đủ địa chỉ nhận hàng để tính phí GHN và tiếp tục thanh toán.</p>`;
        return;
      }
      box.innerHTML = errHtml + voucherHtml + vDiscHtml + coinHtml +
        (support ? `<div class="checkout-line"><span>Phí vận chuyển gốc</span><strong>${money(q.shipping.baseFee)}</strong></div>
          <div class="checkout-line"><span>Hỗ trợ vận chuyển</span><strong>−${money(support)}</strong></div>` : '') +
        `<div class="checkout-line"><span>Phí vận chuyển <small>${esc(zoneText)}${freeText}</small></span><strong>${q.shippingFee ? money(q.shippingFee) : 'Miễn phí'}</strong></div>` +
        `<div class="checkout-total"><span>Tổng thanh toán</span><strong>${money(q.total)}</strong></div>` +
        `<p class="muted">Số tiền cuối cùng do máy chủ tính lại khi đặt đơn.</p>`;
    } catch (error) {
      if (seq !== quoteSeq) return;
      box.innerHTML = `<p class="form-error" role="alert">${esc(errorText(error))}</p><button type="button" class="btn btn-outline" id="quote-retry">Tính lại phí</button>`;
    }
  }

  function displayCart() {
    updateHeader();
    if (page === 'cart.html') renderCart();
    if (page === 'checkout.html') renderCheckout();
  }

  async function loadCart() {
    const userId = session?.user.id;
    const result = userId ? await API.cart.get() : { items: [], count: 0 };
    if (session?.user.id !== userId) return;
    cart = result;
    if (cart.serverNow) clockOffset = Date.parse(cart.serverNow) - Date.now();
    displayCart();
  }

  /* Bắt nút thêm vào giỏ trên danh sách sản phẩm (index.html, products.html) và đẩy lên Supabase */
  async function catalogAddToCart(event) {
    const btn = event.target.closest('[data-add-cart]');
    if (!btn) return;
    const rawId = String(btn.dataset.addCart || '').trim();
    if (!rawId) return;

    event.preventDefault();
    event.stopImmediatePropagation();

    if (!session) {
      location.href = loginUrl();
      return;
    }
    if (busy) return;

    const productId = rawId;
    const quantity = 1;

    busy = true;
    btn.disabled = true;
    try {
      cart = await API.cart.add(productId, 'retail', quantity);
      updateHeader();
      toast('Đã thêm vào giỏ hàng.');
    } catch (error) {
      if (error.status === 401) {
        location.href = loginUrl();
        return;
      }
      toast(errorText(error), true);
    } finally {
      busy = false;
      btn.disabled = false;
    }
  }

  async function groupOrCartAction(event) {
    const button = event.target.closest('[data-live-action]');
    if (!button || busy) return;
    const { liveAction: action, target } = button.dataset;
    if (action === 'share') {
      if (window.WeBuyGroupCloud) { window.WeBuyGroupCloud.share(product.id, target); return; }
      const link = new URL(detailUrl(product.id, target), location.href);
      try {
        const token = session && await API.groups.inviteLink(target);
        if (token) link.searchParams.set('invite', token);
        else return window.prompt('Link thường, không tính Xu', link.href);
      } catch (err) { toast(errorText(err), true); return; }
      const href = link.href;
      try { await navigator.clipboard.writeText(href); toast('Đã sao chép liên kết nhóm.'); }
      catch { window.prompt('Sao chép liên kết nhóm', href); }
      return;
    }
    if (!session) { location.href = loginUrl(); return; }
    busy = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    let full = false;
    let createdGroup;
    try {
      if (action === 'create') {
        const hours = window.readGroupHours();
        if (hours === null) return;
        const { data } = await groupRequest('create', [product.id, region(), hours]);
        createdGroup = data.group.id;
        invitedGroup = createdGroup;
        history.replaceState(null, '', detailUrl(product.id, invitedGroup));
        toast('Đã tạo nhóm. Bấm “Xác nhận suất” để thanh toán.');
      } else if (action === 'cancelReservation' || action === 'cancel') {
        await API.groups[action](target);
        toast('Đã hủy.');
      } else if (action === 'groupCheckout') {
        const token = params.get('invite');
        const invited = params.get('group')?.toLowerCase() === target && uuid.test(token || '');
        const result = await API.groups.startCheckout(target, invited ? token : null);
        if (result.orderId) {
          location.href = result.paid ? paymentUrl(result.orderId) : gatewayUrl(result.orderId);
        } else if (result.itemId && result.groupId === target) {
          location.href = 'checkout.html?' + new URLSearchParams({ item: result.itemId });
        } else {
          throw new API.ApiError(500, 'CART_ITEM_MISSING', 'Chưa tìm thấy dòng mua chung trong giỏ.');
        }
      } else if (action === 'retailCart' || action === 'retailCheckout') {
        const quantity = 1;
        cart = await API.cart.add(product.id, 'retail', quantity);
        updateHeader();
        if (action === 'retailCheckout') location.href = 'cart.html';
        else toast('Đã thêm vào giỏ hàng.');
      } else {
        const item = cart.items.find(line => line.id === target);
        if (item) cart = action === 'remove' ? await API.cart.remove(item.id)
          : await API.cart.setQuantity(item.id, Math.min(99, item.quantity + (action === 'increase' ? 1 : -1)));
      }
    } catch (error) {
      if (error.status === 401) { location.href = loginUrl(); return; }
      if (error.code === 'INVALID_DURATION') toast('Máy chủ chưa nhận thời hạn này. Hãy chọn một mốc có sẵn.', true);
      else if (error.status === 409 && error.code === 'FULL') full = true;
      else toast(errorText(error), true);
    } finally {
      busy = false;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      if (product) {
        if (polling) await polling;
        await refreshGroups();
      } else displayCart();
      if (full) showGroupFull(target);
      if (createdGroup) byId('group-' + createdGroup)?.scrollIntoView({ block: 'center' });
    }
  }

  function lockCheckoutShipping(form, locked) {
    for (const field of ['name', 'phone', 'address']) form.elements.namedItem(field).readOnly = locked;
    for (const id of ['voucher-code', 'voucher-apply', 'use-coins','coin-amount','coin-apply','use-ghn','checkout-zone']) {
      if (byId(id)) byId(id).disabled = locked;
    }
    if (usesGhn()) for (const el of form.querySelectorAll('#ghn-destination select')) el.disabled = locked;
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (busy || checkingWallet || !event.target.reportValidity()) return;
    const form = event.target;
    if (!checkoutRequest) {
      if (!promo.quote) return;
      if (byId('voucher-code').value.trim().toUpperCase() !== promo.voucher) {
        byId('live-order-status').textContent = 'Hãy bấm Áp dụng để cập nhật mã giảm giá trước khi đặt hàng.';
        return;
      }
      // Another device may have spent Xu since the last quote. Never send a
      // changed total without showing it first. Preserve idempotent order retries.
      if (promo.coins && Number(byId('coin-amount')?.value) !== promo.coinAmount) { byId('live-order-status').textContent = 'Hãy bấm Áp dụng Xu trước khi thanh toán.'; return; }
      if (promo.coins) {
        const quoted = promo.quote;
        const owner = session?.user.id;
        const submit = form.querySelector('[type="submit"]');
        const status = byId('live-order-status');
        checkingWallet = true;
        submit.disabled = true;
        let current;
        try {
          current = await window.WeBuyRewards?.sync();
        } finally {
          checkingWallet = false;
          if (quoted === promo.quote) submit.disabled = false;
        }
        if (owner !== session?.user.id) return;
        if (!current || current.account !== owner) {
          status.textContent = 'Chưa xác nhận được ví Xu. Kiểm tra kết nối rồi thử lại.';
          return;
        }
        if (quoted !== promo.quote || current.balance !== Number(quoted.coinBalance)) {
          status.textContent = 'Báo giá đã thay đổi. Kiểm tra lại tổng tiền trước khi tiếp tục.';
          if (quoted === promo.quote) void refreshQuote();
          return;
        }
        if (!form.reportValidity() || byId('voucher-code').value.trim().toUpperCase() !== promo.voucher) return;
      }
      const itemIds = selectedItems().filter(item => item.kind === 'group').map(item => item.id);
      if (!itemIds.length) return;
      const input = new FormData(form);
      const shipping = Object.fromEntries(['name', 'phone', 'address'].map(name => [name, input.get(name)]));
      if (usesGhn()) {
        const locality = ['ghn-ward', 'ghn-district', 'ghn-province'].map(id => byId(id).selectedOptions[0].text);
        const street = shipping.address.trim();
        shipping.address = [street, ...locality].join(', ');
        if (!street || shipping.address.length > 200) {
          byId('live-order-status').textContent = street
            ? 'Vui lòng rút gọn địa chỉ. Tổng độ dài tối đa 200 ký tự.'
            : 'Vui lòng nhập số nhà và tên đường.';
          byId('checkout-address').focus();
          return;
        }
      }
      shipping.regionCode = promo.quote.regionCode;
      if (promo.quote.shippingQuoteId) shipping.shippingQuoteId = promo.quote.shippingQuoteId;
      const coins = promo.coins ? Number(promo.quote?.coinUsed || 0) : 0;
      checkoutRequest = { itemIds, shipping, id: API.newRequestId(), extras: { voucherCode: promo.quote?.voucher ? promo.voucher : null, useCoins: coins } };
    }
    const request = checkoutRequest;
    busy = true;
    lockCheckoutShipping(form, true);
    const status = byId('live-order-status');
    status.textContent = '';
    try {
      const { id, itemIds: items, shipping: details, extras } = request;
      const order = await API.ui.withLoading(form.querySelector('[type="submit"]'), () => API.orders.place(items, details, id, extras));
      if (checkoutRequest !== request) return;
      if (!order?.id) throw new API.ApiError(500, 'ORDER_ID_MISSING', 'Máy chủ chưa trả mã đơn. Hãy thử lại.');
      checkoutRequest = null;
      form.hidden = true;
      // Both carts and group slots use the saved order and its server-calculated total.
      location.replace(order.status === 'PENDING' ? gatewayUrl(order.id) : paymentUrl(order.id));
    } catch (error) {
      if (checkoutRequest !== request) return;
      if (error.status > 0 && error.status < 500) checkoutRequest = null;
      if (error.status === 401) location.href = loginUrl();
      if (!checkoutRequest && (error.code === 'SHIPPING_QUOTE_EXPIRED' || /COIN/.test(error.code))) {
        void refreshQuote();
      }
      status.textContent = checkoutRequest
        ? 'Chưa nhận được kết quả. Bấm đặt đơn lần nữa để thử lại với thông tin đã gửi.'
        : error.code === 'OUT_OF_STOCK' ? 'Sản phẩm đã hết hàng. Chưa tạo đơn.' : errorText(error);
    } finally {
      busy = false;
      lockCheckoutShipping(form, Boolean(checkoutRequest));
    }
  }

  document.addEventListener('DOMContentLoaded', async () => {
    document.addEventListener('click', catalogAddToCart, true);
    document.addEventListener('click', groupOrCartAction);
    document.addEventListener('click', async event => {
      const btn=event.target.closest('#cart-checkout');
      if(!btn) return;
      const pending=selectedItems().filter(x=>x.kind==='retail');
      if(!pending.length) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if(busy || !session || document.getElementById('cart-group-dialog')) return;
      busy=true;
      try {
        const dialog=document.createElement('dialog');
        dialog.id='cart-group-dialog';
        dialog.style.cssText='border:1px solid #ddd;border-radius:18px;padding:24px;max-width:min(520px,90vw);max-height:80vh;overflow:auto;color:#104d39';
        dialog.innerHTML='<h2>Chọn nhóm mua</h2><p>Chọn nhóm cho từng sản phẩm. Xác nhận và thanh toán từng suất theo luồng mua chung.</p>';
        const add=(parent,label,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn btn-outline';b.style.margin='5px';b.textContent=label;b.onclick=fn;parent.append(b);};
        for(const item of pending){
          const section=document.createElement('section');
          const heading=document.createElement('h3');heading.textContent=item.name;section.append(heading);
          try {
            const result=await API.groups.list(item.productId);
            const groups=result.items.filter(x=>canPay(x.group,x.myReservation) && Date.parse(x.group.endsAt)>Date.now());
            for(const [i,g] of groups.entries()) add(section,'Tham gia nhóm '+(i+1),()=>{location.href=detailUrl(item.productId,g.group.id);});
            if(!groups.length) add(section,'Tạo nhóm',()=>{location.href=detailUrl(item.productId)+'&createGroup=1';});
          } catch(error) { const note=document.createElement('p');note.textContent=errorText(error);section.append(note); }
          dialog.append(section);
        }
        add(dialog,'Quay lại giỏ hàng',()=>dialog.close());
        dialog.addEventListener('close',()=>dialog.remove(),{once:true});document.body.append(dialog);dialog.showModal();
      }catch(error){toast(errorText(error),true);}finally{busy=false;}
    },true);

    const form = byId('checkout-form');
    if (form) {
      form.hidden = true;
      setInterval(updateClocks, 1000);
      form.querySelector('[name="address"]').maxLength = 200;
      form.insertAdjacentHTML('beforeend', '<p id="live-order-status" role="alert"></p>');
      form.addEventListener('submit', submitOrder);
      document.addEventListener('webuy:wallet', onWalletChange);
      if (byId('shipping-options') && API.checkout.shipping) {
        byId('shipping-options').hidden = false;
        const toggle = byId('use-ghn');
        toggle.checked = true;
        const zone = byId('checkout-zone');
        const loadZones = async () => {
          try {
            const zones = await API.checkout.shippingZones();
            const code = zones.some(z => z.regionCode === region()) ? region() : 'all';
            zone.replaceChildren(...zones.map(z => new Option(z.name,z.regionCode,false,z.regionCode === code)));
          } catch { zone.replaceChildren(new Option('Theo khu vực đã chọn',region())); }
        };
        void loadZones();
        byId('shipping-options').addEventListener('change', e => {
          if (e.target === zone) void refreshQuote();
          else void changeDestination(e);
        });
        void changeDestination({target: toggle});
      }
      document.addEventListener('click', e => {
        if (e.target.closest('#quote-retry')) void refreshQuote();
        if (e.target.closest('#coin-apply')) { const input=byId('coin-amount'); if (!promo.coins || !input.reportValidity()) return; promo.coinAmount=Number(input.value); void refreshQuote(); }
        if (e.target.closest('#voucher-apply')) { byId('live-order-status').textContent = ''; promo.voucher = (byId('voucher-code')?.value || '').trim().toUpperCase(); void refreshQuote(); }
      });
      document.addEventListener('change', e => { if (e.target.id === 'use-coins') { promo.coins = e.target.checked; byId('coin-choice').hidden = !promo.coins; byId('coin-amount').disabled = !promo.coins; void refreshQuote(); } });
      document.addEventListener('webuy:location', () => {
        if (checkoutRequest || usesGhn()) return;
        const zone = byId('checkout-zone');
        if (zone) zone.value = region();
        void refreshQuote();
      });
    }
    const banner = document.querySelector('.demo-banner span');
    if (banner) banner.textContent = 'Dữ liệu được lưu trong tài khoản WeBuy.';
    try { session = await API.auth.getSession(); }
    catch (error) { toast(errorText(error), true); }
    updateHeader();
    if (page === 'product-detail.html') {
      await loadDetail();
      const onVisible = () => { if (!document.hidden && !busy) void refreshGroups(); };
      setInterval(onVisible, 2000);
      setInterval(updateClocks, 1000);
      document.addEventListener('visibilitychange', onVisible);
      document.addEventListener('webuy:location', renderGroups);
      window.addEventListener('focus', onVisible);
      window.addEventListener('online', () => { if (product === undefined) void loadDetail(); else onVisible(); });
    }
    loadCart().catch(error => toast(errorText(error), true));
    // Khôi phục bằng nút Quay lại có thể mang theo trạng thái trước thanh toán.
    window.addEventListener('pageshow', e => {
      if (e.persisted && (product || form)) location.reload();
    });
    API.auth.onChange(next => {
      const changed = next?.user.id !== session?.user.id;
      session = next;
      if (!changed) return;
      checkoutRequest = null;
      if (form) lockCheckoutShipping(form, false);
      snapshots = [];
      observedBalance = undefined;
      promo.voucher = ''; promo.coins = false; promo.coinAmount = 10; promo.quote = null;
      cart = { items: [], count: 0 };
      displayCart();
      renderGroups();
      setTimeout(() => {
        loadCart().catch(error => toast(errorText(error), true));
        Promise.resolve(polling).then(refreshGroups);
      }, 0);
    });
  }, { once: true });
})();
