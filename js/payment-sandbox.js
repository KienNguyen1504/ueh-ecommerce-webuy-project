/* WeBuy | Trang cổng thanh toán VNPAY Sandbox (payment-sandbox.html). */
(() => {
  'use strict';
  const root = document.getElementById('sandbox-root');
  const API = window.WeBuyAPI;
  const simulate = window.WEBUY_API_CONFIG?.simulatePayments === true;
  const params = new URLSearchParams(location.search);
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = {
    PENDING: 'Chờ thanh toán',
    FAILED: 'Thanh toán thất bại',
    CANCELLED: 'Đã hủy giao dịch'
  };

  let currentOrderId = null;
  let currentPaymentId = null;
  let orderItems = [];

  if (!API || API.mode !== 'supabase') {
    root.innerHTML = `<h2>Cần backend Supabase</h2><p>Cổng thanh toán chưa được bật. Đơn hàng được lưu ở <a href="profile.html">Hồ sơ</a>.</p>`;
    return;
  }

  function show(p) {
    const orderStatus = p.orderStatus;
    currentOrderId = p.orderId;
    currentPaymentId = p.paymentId;
    const isPaid = orderStatus === 'PAID_DEMO';
    const done = orderStatus !== 'PENDING' || p.status !== 'PENDING';
    const displayStatus = isPaid ? 'Đã thanh toán (sandbox)'
      : orderStatus === 'REFUNDED_DEMO' ? 'Đã hoàn tiền'
      : orderStatus === 'CANCELLED' ? 'Đã hủy đơn'
      : p.status === 'SUCCEEDED' ? 'Đang kiểm tra trạng thái đơn' : (STATUS[p.status] || p.status);

    const items = orderItems.map(item => `<li>${API.ui.productThumbnail(item)}<span>${esc(item.name)} × ${esc(item.quantity)}</span></li>`).join('');
    root.innerHTML = `${items ? `<ul class="wb-sandbox-products">${items}</ul>` : ''}<dl class="sandbox-facts"><div><dt>Mã đơn</dt><dd>${esc(p.orderId)}</dd></div><div><dt>Số tiền</dt><dd><strong>${money(p.amount)}</strong></dd></div>
      <div><dt>Giao dịch</dt><dd>${esc(String(p.paymentId).slice(0, 8))}…</dd></div><div><dt>Trạng thái</dt><dd class="sandbox-status is-${isPaid ? 'succeeded' : esc(p.status.toLowerCase())}">${esc(displayStatus)}</dd></div></dl>
      ${p.failureReason === 'ORDER_NOT_PAYABLE_REFUND_REQUIRED'
        ? '<p role="alert">Giao dịch cần đối soát. Vui lòng liên hệ hỗ trợ trước khi thanh toán lại.</p>' : ''}
      ${orderStatus === 'PENDING' && p.failureReason !== 'ORDER_NOT_PAYABLE_REFUND_REQUIRED' && ['FAILED','CANCELLED'].includes(p.status) ? `<a class="btn btn-primary" href="payment-sandbox.html?order=${encodeURIComponent(p.orderId)}">Thử thanh toán lại</a>` : ''}
      ${done ? `<a class="btn btn-primary" href="order-payment.html?id=${encodeURIComponent(p.orderId)}">Xem chi tiết đơn hàng</a>` : `<div class="sandbox-actions">
        <button class="btn btn-primary" type="button" data-outcome="vnpay">Thanh toán qua VNPAY (${money(p.amount)})</button>
        ${simulate ? '<button class="btn btn-outline" type="button" data-outcome="success">Mô phỏng thành công</button><button class="btn btn-outline" type="button" data-outcome="fail">Mô phỏng thất bại</button>' : ''}
        <button class="btn btn-outline" type="button" data-outcome="cancel">Hủy giao dịch</button></div>`}
      <p id="sandbox-msg" role="alert"></p>`;
  }

  async function start() {
    try {
      const session = await API.auth.getSession();
      if (!session) {
        location.href = 'login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search);
        return;
      }
      let payment;
      if (params.get('payment')) {
        payment = await API.payments.get(params.get('payment'));
      } else if (params.get('order')) {
        const created = await API.payments.create(params.get('order'));
        history.replaceState(null, '', '?payment=' + encodeURIComponent(created.paymentId));
        payment = await API.payments.get(created.paymentId);
      } else {
        throw new API.ApiError(400, 'NO_ORDER', 'Thiếu mã đơn hàng.');
      }

      const order = await API.orders.get(payment.orderId);
      orderItems = order.items || [];
      show({ ...payment, orderStatus: order.status });
    } catch (err) {
      root.innerHTML = `<p role="alert" class="form-error">${esc(API.ui.errorMessage(err))}</p><a class="btn btn-outline" href="order-payment.html">Kiểm tra đơn hàng</a>`;
    }
  }

  root.addEventListener('click', async e => {
    const btn = e.target.closest('[data-outcome]');
    if (!btn) return;
    const outcome = btn.dataset.outcome;
    const id = currentPaymentId;
    const msg = document.getElementById('sandbox-msg');
    root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = true; });

    if (outcome === 'vnpay') {
      try {
        await API.ui.withLoading(btn, async () => {
          const data = await API.payments.vnpay(currentOrderId);
          location.href = data.paymentUrl;
        }, 'Đang chuyển sang cổng VNPAY…');
      } catch (err) {
        msg.textContent = err.message || API.ui.errorMessage(err);
        root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = false; });
      }
      return;
    }

    try {
      await API.ui.withLoading(btn, () => API.payments.sandboxPay(id, outcome), 'Đang xử lý giao dịch…');
      show(await API.payments.get(id));
    } catch (err) {
      msg.textContent = API.ui.errorMessage(err);
      root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = false; });
    }
  });

  start();
})();
