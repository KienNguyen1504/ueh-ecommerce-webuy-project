/* WeBuy | Trang cổng thanh toán VNPAY Sandbox (payment-sandbox.html). */
(() => {
  'use strict';
  const root = document.getElementById('sandbox-root');
  const API = window.WeBuyAPI;
  const VNPAY_GATEWAY_URL = 'https://exctqbouxwywidgeufaq.supabase.co/functions/v1/vnpay-gateway';
  const params = new URLSearchParams(location.search);
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = {
    PENDING: 'Chờ thanh toán',
    SUCCEEDED: 'Thanh toán thành công',
    PAID_DEMO: 'Đã thanh toán qua VNPAY',
    FAILED: 'Thanh toán thất bại',
    CANCELLED: 'Đã hủy giao dịch'
  };

  let currentOrderId = null;

  if (!API || API.mode !== 'supabase') {
    root.innerHTML = `<h2>Cần backend Supabase</h2><p>Cổng thanh toán chưa được bật. Đơn hàng được lưu ở <a href="profile.html">Hồ sơ</a>.</p>`;
    return;
  }

  function show(p, orderStatus) {
    currentOrderId = p.orderId;
    const isPaid = p.status === 'SUCCEEDED' || orderStatus === 'PAID_DEMO';
    const done = isPaid || p.status !== 'PENDING';
    const displayStatus = isPaid ? 'Đã thanh toán qua VNPAY' : (STATUS[p.status] || p.status);

    root.innerHTML = `<dl class="sandbox-facts"><div><dt>Mã đơn</dt><dd>${esc(p.orderId)}</dd></div><div><dt>Số tiền</dt><dd><strong>${money(p.amount)}</strong></dd></div>
      <div><dt>Giao dịch</dt><dd>${esc(String(p.paymentId).slice(0, 8))}…</dd></div><div><dt>Trạng thái</dt><dd class="sandbox-status is-${isPaid ? 'succeeded' : esc(p.status.toLowerCase())}">${esc(displayStatus)}</dd></div></dl>
      ${p.failureReason ? `<p class="form-error">Lý do: ${esc(p.failureReason)}</p>` : ''}
      ${done ? `<a class="btn btn-primary" href="order-payment.html?id=${encodeURIComponent(p.orderId)}">Xem chi tiết đơn hàng</a>` : `<div class="sandbox-actions">
        <button class="btn btn-primary" type="button" data-outcome="vnpay">Thanh toán qua VNPAY (${money(p.amount)})</button>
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

      let orderStatus = null;
      try {
        const order = await API.orders.get(payment.orderId);
        orderStatus = order?.status || null;
      } catch (_) {}

      show(payment, orderStatus);
    } catch (err) {
      root.innerHTML = `<p role="alert" class="form-error">${esc(API.ui.errorMessage(err))}</p><a class="btn btn-outline" href="profile.html">Về hồ sơ</a>`;
    }
  }

  root.addEventListener('click', async e => {
    const btn = e.target.closest('[data-outcome]');
    if (!btn) return;
    const outcome = btn.dataset.outcome;
    const id = new URLSearchParams(location.search).get('payment');
    const msg = document.getElementById('sandbox-msg');
    root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = true; });

    if (outcome === 'vnpay') {
      try {
        await API.ui.withLoading(btn, async () => {
          const res = await fetch(VNPAY_GATEWAY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: currentOrderId })
          });
          const data = await res.json();
          if (!res.ok || !data.paymentUrl) {
            throw new Error(data.error || 'Không tạo được liên kết thanh toán VNPAY');
          }
          location.href = data.paymentUrl;
        }, 'Đang chuyển sang cổng VNPAY…');
      } catch (err) {
        msg.textContent = err.message || API.ui.errorMessage(err);
        root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = false; });
      }
      return;
    }

    try {
      await API.ui.withLoading(btn, () => API.payments.sandboxPay(id, outcome), 'Đang hủy giao dịch…');
      show(await API.payments.get(id), 'CANCELLED');
    } catch (err) {
      msg.textContent = API.ui.errorMessage(err);
      root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = false; });
    }
  });

  start();
})();
