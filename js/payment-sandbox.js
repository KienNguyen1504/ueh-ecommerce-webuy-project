/* WeBuy | Trang cổng thanh toán SANDBOX (QC V2 P0-07). Không thu tiền thật.
 * Luồng: đơn PENDING -> create_payment (server ghi số tiền) -> người dùng chọn kết quả -> Edge Function
 * "payment-sandbox" ký HMAC và gọi payment_callback -> trang này chỉ ĐỌC lại trạng thái giao dịch.
 */
(() => {
  'use strict';
  const root = document.getElementById('sandbox-root');
  const API = window.WeBuyAPI;
  const params = new URLSearchParams(location.search);
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { PENDING: 'Chờ thanh toán', SUCCEEDED: 'Thanh toán thành công', FAILED: 'Thanh toán thất bại', CANCELLED: 'Đã hủy giao dịch' };

  if (!API || API.mode !== 'supabase') {
    root.innerHTML = `<h2>Cần backend Supabase</h2><p>Bản demo trên trình duyệt không có cổng thanh toán. Đơn demo được lưu ở <a href="profile.html">Hồ sơ</a>.
      Khi bật Supabase (xem README), trang này tạo giao dịch sandbox có chữ ký server.</p>`;
    return;
  }

  function show(p) {
    const done = p.status !== 'PENDING';
    root.innerHTML = `<dl class="sandbox-facts"><div><dt>Mã đơn</dt><dd>${esc(p.orderId)}</dd></div><div><dt>Số tiền</dt><dd><strong>${money(p.amount)}</strong></dd></div>
      <div><dt>Giao dịch</dt><dd>${esc(String(p.paymentId).slice(0, 8))}…</dd></div><div><dt>Trạng thái</dt><dd class="sandbox-status is-${esc(p.status.toLowerCase())}">${esc(STATUS[p.status] || p.status)}</dd></div></dl>
      ${p.failureReason ? `<p class="form-error">Lý do: ${esc(p.failureReason)}</p>` : ''}
      ${done ? `<a class="btn btn-primary" href="profile.html">Về đơn hàng của tôi</a>` : `<div class="sandbox-actions">
        <button class="btn btn-primary" type="button" data-outcome="success">Mô phỏng thanh toán thành công</button>
        <button class="btn btn-outline" type="button" data-outcome="fail">Mô phỏng thất bại</button>
        <button class="btn btn-outline" type="button" data-outcome="cancel">Hủy giao dịch</button></div>`}
      <p id="sandbox-msg" role="alert"></p>`;
  }

  async function start() {
    try {
      const session = await API.auth.getSession();
      if (!session) { location.href = 'webuy-backend-nhi/login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search); return; }
      let payment;
      if (params.get('payment')) payment = await API.payments.get(params.get('payment'));
      else if (params.get('order')) {
        const created = await API.payments.create(params.get('order'));
        history.replaceState(null, '', '?payment=' + encodeURIComponent(created.paymentId));
        payment = await API.payments.get(created.paymentId);
      } else throw new API.ApiError(400, 'NO_ORDER', 'Thiếu mã đơn hàng.');
      show(payment);
    } catch (err) {
      root.innerHTML = `<p role="alert" class="form-error">${esc(API.ui.errorMessage(err))}</p><a class="btn btn-outline" href="profile.html">Về hồ sơ</a>`;
    }
  }

  root.addEventListener('click', async e => {
    const btn = e.target.closest('[data-outcome]');
    if (!btn) return;
    const id = new URLSearchParams(location.search).get('payment');
    root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = true; });
    try {
      await API.ui.withLoading(btn, () => API.payments.sandboxPay(id, btn.dataset.outcome), 'Đang chờ cổng sandbox…');
      show(await API.payments.get(id));   // luôn đọc lại từ server, không tin phản hồi hiển thị
    } catch (err) {
      document.getElementById('sandbox-msg').textContent = API.ui.errorMessage(err);
      root.querySelectorAll('[data-outcome]').forEach(b => { b.disabled = false; });
    }
  });
  start();
})();
