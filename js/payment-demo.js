/* WeBuy | Trang đơn hàng & thanh toán qua cổng VNPAY Sandbox (order-payment.html). */
(() => {
  'use strict';
  const API = window.WeBuyAPI;
  const VNPAY_GATEWAY_URL = window.WEBUY_API_CONFIG?.supabaseUrl + '/functions/v1/vnpay-gateway';
  const delivery = window.WeBuyShipping;
  const root = document.getElementById('pay-root');
  const params = new URLSearchParams(location.search);
  // Lấy id đơn hàng từ ?id=WB... hoặc tách từ ?vnp_TxnRef=WB..._123456 khi VNPAY redirect về
  const txnRef = params.get('vnp_TxnRef') || '';
  const id = params.get('id') || (txnRef ? txnRef.split('_')[0] : null);

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const STATUS = {
    DRAFT: 'Nháp',
    PENDING: 'Chờ thanh toán',
    PAID_DEMO: 'Đã thanh toán (sandbox)',
    CANCELLED: 'Đã hủy',
    REFUNDED_DEMO: 'Đã hoàn tiền (mô phỏng)'
  };
  let timer = null;

  const errorBox = (err, retry = true) => `
    <section class="wb-card"><h1>Không tải được dữ liệu</h1>
      <p class="wb-error">${esc(API.ui.errorMessage(err))}</p>
      ${retry ? '<button type="button" class="wb-btn wb-btn-ghost" data-retry>Thử lại</button>' : ''}
      <a class="wb-btn wb-btn-ghost" href="order-payment.html">Xem tất cả đơn</a></section>`;

  async function renderList() {
    document.title = 'Đơn hàng của tôi | WeBuy';
    try {
      const orders = await API.orders.list(30);
      delivery.watch(root,orders,renderList);
      root.innerHTML = `
        <section class="wb-card">
          <h1>Đơn hàng của tôi</h1>
          <p>Đơn được lưu trên tài khoản, mở trên máy khác vẫn thấy.</p>
          ${orders.length ? `<ul class="wb-order-list">${orders.map(o => `
            <li><a href="order-payment.html?id=${encodeURIComponent(o.id)}">
              <strong class="wb-order-ref">${API.ui.productThumbnail(o.items[0])}${esc(o.id)}</strong>
              <span class="wb-status wb-status-${esc(o.status)}">${o.status === 'CANCELLED' && o.refundedAt ? 'Đã hủy và hoàn tiền (mô phỏng)' : STATUS[o.status] || esc(o.status)}</span>
              <span>${o.items.length} sản phẩm · ${money(o.total)}</span>
              <time>${new Date(o.createdAt).toLocaleString('vi-VN')}</time></a>
              ${delivery.progress(o)}${o.status==='PAID_DEMO' ? delivery.summary(o) : ''}</li>`).join('')}</ul>`
          : '<p class="muted">Chưa có đơn hàng nào. <a href="products.html">Khám phá sản phẩm</a></p>'}
        </section>`;
    } catch (err) {
      root.innerHTML = errorBox(err);
    }
  }

  function countdown(expiresAt) {
    clearInterval(timer);
    const el = root.querySelector('[data-countdown]');
    if (!el) return;
    const tick = () => {
      const left = Math.max(0, new Date(expiresAt).getTime() - Date.now());
      el.textContent = `${String(Math.floor(left / 60000)).padStart(2, '0')}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
      if (left <= 0) {
        clearInterval(timer);
        const pay = root.querySelector('[data-action="pay"]');
        if (pay) pay.disabled = true;
        el.textContent = '00:00 · Tải lại để kiểm tra trạng thái';
      }
    };
    timer = setInterval(tick, 1000);
    tick();
  }

  function orderHtml(o) {
    const paid = o.status === 'PAID_DEMO';
    const delivered = delivery.state(o) === 'DELIVERED';
    const actions = {
      PENDING: `<button type="button" class="wb-btn wb-btn-primary" data-action="pay">Thanh toán ${money(o.total)}</button>
                <button type="button" class="wb-btn wb-btn-danger" data-action="cancel">Hủy đơn</button>`,
      PAID_DEMO: delivered
        ? '<button type="button" class="wb-btn wb-btn-ghost" data-action="refund">Hoàn tiền mô phỏng</button>'
        : delivery.state(o) === 'WAITING_GROUP' && !o.trackingCode
          ? `<button type="button" class="wb-btn wb-btn-ghost" data-action="cancel" data-return="${money(o.total)}">Hủy đơn và hoàn tiền</button>` : ''
    }[o.status] || '';
    const retryShipment = delivery.needsWaybill(o) && o.shipping?.wardCode;
    return `
      ${paid ? `<header class="paid-hero wb-status-PAID_DEMO">
        <svg aria-hidden="true" viewBox="0 0 48 48"><circle cx="24" cy="24" r="23" fill="#ccfaab"/><path d="m14 24 7 7 14-15" stroke="#075442" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>
        <div><h1>Thanh toán thành công</h1>
          <span>Đơn ${esc(o.id)} · VNPAY Sandbox</span>
          <small>${new Date(o.paidAt || o.createdAt).toLocaleString('vi-VN')}</small>
        </div>
        <div class="paid-value">Đã thanh toán<strong>${money(o.total)}</strong></div>
      </header>` : ''}
      ${delivery.progress(o,'full')}
      <div class="wb-pay">
        <section class="wb-card">
          ${paid ? '<h2>Sản phẩm trong đơn</h2>' : `${o.status === 'PENDING' ? '<p class="wb-alert wb-alert-info"><strong>Cổng thanh toán VNPAY Sandbox.</strong> Môi trường thử nghiệm: dùng thẻ test NCB để trải nghiệm quy trình thanh toán tự động.</p>' : ''}
          <h1>Đơn ${esc(o.id)}</h1>
          <p><span class="wb-status wb-status-${esc(o.status)}">${o.status === 'CANCELLED' && o.refundedAt ? 'Đã hủy và hoàn tiền (mô phỏng)' : STATUS[o.status] || esc(o.status)}</span>
             · Tạo lúc ${new Date(o.createdAt).toLocaleString('vi-VN')}</p>`}
          ${o.status === 'PENDING' ? `<p>Giữ hàng cho bạn trong <span class="wb-countdown" data-countdown>--:--</span>. Quá thời gian này đơn sẽ tự hủy và trả hàng về kho.</p>` : ''}
          ${o.status === 'CANCELLED' && o.cancelReason ? `<p>Lý do hủy: ${esc(o.cancelReason)}</p>` : ''}
          ${o.refundedAt ? `<p class="wb-alert wb-alert-ok">Đã hoàn ${money(o.total)} (mô phỏng) · ${new Date(o.refundedAt).toLocaleString("vi-VN")}</p>` : ""}
          <ul class="wb-items">${o.items.map(i => `
            <li>${API.ui.productThumbnail(i)}
              <div><strong>${esc(i.name)}</strong>
                <small>${i.kind === 'group' ? 'Mua chung · Giá lúc giữ suất' : 'Mua lẻ · Giá lúc đặt'} · ${i.quantity} × ${money(i.unitPrice)}</small></div>
              <strong>${money(i.lineTotal)}</strong></li>`).join('')}</ul>
        </section>
        <aside class="wb-card">
          <h2>Chi tiết thanh toán</h2>
          <div class="wb-sum">
            <div class="wb-sum-row"><span>Tạm tính</span><strong>${money(o.subtotal)}</strong></div>
            ${o.shippingDiscount ? `<div class="wb-sum-row"><span>Phí vận chuyển gốc${o.shippingFeeEstimated ? ' (ước tính)' : ''}</span><strong>${money(o.rawShippingFee)}</strong></div>
              <div class="wb-sum-row"><span>Hỗ trợ vận chuyển</span><strong>−${money(o.shippingDiscount)}</strong></div>` : ''}
            <div class="wb-sum-row"><span>Phí vận chuyển${o.shippingDiscount ? ' phải trả' : ''}</span><strong>${money(o.shippingFee)}</strong></div>
            ${o.discount ? `<div class="wb-sum-row"><span>Giảm giá</span><strong>−${money(o.discount)}</strong></div>` : ''}
            <div class="wb-sum-row wb-sum-total"><span>Tổng</span><span>${money(o.total)}</span></div>
            <div><strong>Vận chuyển${o.carrier === 'GHN' ? ' GHN' : ''}</strong>
              ${delivery.summary(o)}${delivery.syncButton(o)}
            </div>
            <div><strong>Giao tới</strong><br>${esc(o.shipping?.name)} · ${esc(o.shipping?.phone)}<br>${esc(o.shipping?.address)}</div>
          </div>
          <p class="wb-alert" id="pay-message" role="alert" hidden></p>
          <div class="wb-actions">${retryShipment ? '<button type="button" class="wb-btn wb-btn-ghost" data-action="shipment">Kiểm tra vận đơn GHN</button>' : ''}${actions}<a class="wb-btn wb-btn-primary" href="order-payment.html">Tất cả đơn hàng</a></div>
        </aside>
      </div>`;
  }

  // Xử lý khi VNPAY chuyển hướng trình duyệt quay lại trang sau khi thanh toán
  let returnProcessed = false;
  async function handleVnpayReturn() {
    if (returnProcessed || !params.has('vnp_ResponseCode')) return null;
    const rspCode = params.get('vnp_ResponseCode');

    // Gọi sang Edge Function để xác thực chữ ký HMAC-SHA512 và cập nhật DB (PAID_DEMO)
    try {
      const response = await fetch(`${VNPAY_GATEWAY_URL}?${params.toString()}`);
      const result = await response.json();
      returnProcessed = response.ok && result.RspCode === '00';
    } catch (_) {
      // Bỏ qua lỗi mạng nếu IPN server-to-server đã cập nhật trước đó
    }

    // Dọn sạch tham số VNPAY trên thanh địa chỉ để F5 không chạy lại
    if (id && returnProcessed) history.replaceState(null, '', `order-payment.html?id=${encodeURIComponent(id)}`);
    // Keep the signed parameters intact when the confirmation request fails.
    return rspCode;
  }

  async function renderOrder() {
    clearInterval(timer);
    try {
      const vnpRspCode = await handleVnpayReturn();
      const o = await API.orders.get(id);
      document.title = `Đơn ${o.id} | WeBuy`;
      root.innerHTML = orderHtml(o);
      delivery.watch(root,[o],renderOrder);
      if (o.status === 'PENDING') countdown(o.paymentExpiresAt);

      if (vnpRspCode !== null && o.status !== 'PAID_DEMO') {
        const msg = root.querySelector('#pay-message');
          if (o.status === 'PENDING' && vnpRspCode === '00') {
            const pay = root.querySelector('[data-action="pay"]');
            pay.dataset.retry = '';
            delete pay.dataset.action;
            pay.textContent = 'Kiểm tra lại trạng thái';
          }
          msg.textContent = o.status === 'PENDING' && vnpRspCode === '00'
            ? 'Đang chờ máy chủ xác nhận thanh toán. Vui lòng kiểm tra lại đơn trước khi trả tiền lần nữa.'
            : 'Giao dịch chưa hoàn tất. Hãy kiểm tra trạng thái đơn hàng.';
          msg.className = 'wb-alert wb-alert-error';
        msg.hidden = false;
      }
    } catch (err) {
      root.innerHTML = errorBox(err, err.status !== 404);
    }
  }

  root.addEventListener('click', async e => {
    if (e.target.closest('[data-retry]')) { id ? renderOrder() : renderList(); return; }
    const sync = e.target.closest('[data-sync-ghn]');
    if (sync) {
      const msg = root.querySelector('#pay-message');
      try {
        await API.ui.withLoading(sync,()=>API.shipping.syncStatus(sync.dataset.syncGhn),'Đang đồng bộ…');
        await renderOrder();
      } catch (err) {
        msg.textContent=API.ui.errorMessage(err);
        msg.className='wb-alert wb-alert-error';
        msg.hidden=false;
      }
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'shipment') {
      const msg = root.querySelector('#pay-message');
      try {
        await API.ui.withLoading(btn, async () => {
          const latest = await API.orders.get(id);
          if (delivery.needsWaybill(latest)) await API.shipping.createShipment(id);
        }, 'Đang kiểm tra GHN…');
        await renderOrder();
      } catch (err) {
        // A concurrent payment callback may have finished while this request was in flight.
        const latest = await API.orders.get(id).catch(() => null);
        if (latest && !delivery.needsWaybill(latest)) return renderOrder();
        msg.textContent = API.ui.errorMessage(err);
        msg.className = 'wb-alert wb-alert-error';
        msg.hidden = false;
      }
      return;
    }
    if (action === 'pay') {
      location.href = 'payment-sandbox.html?order=' + encodeURIComponent(id);
      return;
    }

    if (action === 'cancel' && !confirm(btn.dataset.return ? `Bạn sẽ mất suất mua chung. Hệ thống sẽ hoàn toàn bộ ${btn.dataset.return} (mô phỏng), trả lại Xu và lượt voucher đã dùng. Xác nhận hủy?` : 'Bạn có chắc muốn hủy đơn này?')) return;
    if (action === 'refund' && !confirm('Hoàn tiền mô phỏng cho đơn này?')) return;
    root.querySelectorAll('[data-action]').forEach(b => { b.disabled = true; });
    const msg = root.querySelector('#pay-message');
    try {
      await API.ui.withLoading(btn, () => ({ cancel: API.orders.cancel, refund: API.orders.refundDemo }[action])(id));
      await renderOrder();
      const done = root.querySelector('#pay-message');
      if (!done) return;
      done.textContent = { cancel: btn.dataset.return ? 'Đã hủy đơn và hoàn tiền mô phỏng.' : 'Đã hủy đơn hàng.', refund: 'Đã hoàn tiền mô phỏng.' }[action];
      done.className = 'wb-alert wb-alert-ok';
      done.hidden = false;
    } catch (err) {
      msg.textContent = API.ui.errorMessage(err);
      msg.className = 'wb-alert wb-alert-error';
      msg.hidden = false;
      root.querySelectorAll('[data-action]').forEach(b => { b.disabled = false; });
      if (err.status === 409) setTimeout(renderOrder, 1500);
    }
  });

  window.addEventListener('webuy:session', e => {
    if (!e.detail.session) { clearInterval(timer); root.innerHTML = ''; return; }
    id ? renderOrder() : renderList();
  });
})();
