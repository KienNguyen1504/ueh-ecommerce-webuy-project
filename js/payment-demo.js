/* WeBuy | Trang đơn hàng & thanh toán qua cổng VNPAY Sandbox (order-payment.html). */
(() => {
  'use strict';
  const API = window.WeBuyAPI;
  const VNPAY_GATEWAY_URL = 'https://exctqbouxwywidgeufaq.supabase.co/functions/v1/vnpay-gateway';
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
    PAID_DEMO: 'Đã thanh toán qua VNPAY',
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
      root.innerHTML = `
        <section class="wb-card">
          <h1>Đơn hàng của tôi</h1>
          <p>Đơn được lưu trên tài khoản, mở trên máy khác vẫn thấy.</p>
          ${orders.length ? `<ul class="wb-order-list">${orders.map(o => `
            <li><a href="order-payment.html?id=${encodeURIComponent(o.id)}">
              <strong>${esc(o.id)}</strong>
              <span class="wb-status wb-status-${esc(o.status)}">${STATUS[o.status] || esc(o.status)}</span>
              <span>${o.items.length} sản phẩm · ${money(o.total)}</span>
              <time>${new Date(o.createdAt).toLocaleString('vi-VN')}</time></a></li>`).join('')}</ul>`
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
      if (left <= 0) { clearInterval(timer); renderOrder(); }
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function orderHtml(o) {
    const actions = {
      PENDING: `<button type="button" class="wb-btn wb-btn-primary" data-action="pay">Thanh toán VNPAY ${money(o.total)}</button>
                <button type="button" class="wb-btn wb-btn-danger" data-action="cancel">Hủy đơn</button>`,
      PAID_DEMO: '<button type="button" class="wb-btn wb-btn-ghost" data-action="refund">Hoàn tiền mô phỏng</button>'
    }[o.status] || '';
    return `
      <div class="wb-pay">
        <section class="wb-card">
          <p class="wb-alert wb-alert-info"><strong>Cổng thanh toán VNPAY Sandbox.</strong> Môi trường thử nghiệm: dùng thẻ test NCB để trải nghiệm quy trình thanh toán tự động.</p>
          <h1>Đơn ${esc(o.id)}</h1>
          <p><span class="wb-status wb-status-${esc(o.status)}">${STATUS[o.status] || esc(o.status)}</span>
             · Tạo lúc ${new Date(o.createdAt).toLocaleString('vi-VN')}</p>
          ${o.status === 'PENDING' ? `<p>Giữ hàng cho bạn trong <span class="wb-countdown" data-countdown>--:--</span>. Quá thời gian này đơn sẽ tự hủy và trả hàng về kho.</p>` : ''}
          ${o.status === 'CANCELLED' && o.cancelReason ? `<p>Lý do hủy: ${esc(o.cancelReason)}</p>` : ''}
          <ul class="wb-items">${o.items.map(i => `
            <li><img src="${esc(i.image?.startsWith('images/') || !i.image ? '../' + API.imageUrl(i.image) : API.imageUrl(i.image))}" alt="">
              <div><strong>${esc(i.name)}</strong>
                <small>${i.kind === 'group' ? 'Mua chung · Giá lúc giữ suất' : 'Mua lẻ · Giá lúc đặt'} · ${i.quantity} × ${money(i.unitPrice)}</small></div>
              <strong>${money(i.lineTotal)}</strong></li>`).join('')}</ul>
        </section>
        <aside class="wb-card">
          <div class="wb-sum">
            <div class="wb-sum-row"><span>Tạm tính</span><strong>${money(o.subtotal)}</strong></div>
            ${o.discount ? `<div class="wb-sum-row"><span>Giảm giá</span><strong>−${money(o.discount)}</strong></div>` : ''}
            <div class="wb-sum-row wb-sum-total"><span>Tổng</span><span>${money(o.total)}</span></div>
            <div><strong>Giao tới</strong><br>${esc(o.shipping?.name)} · ${esc(o.shipping?.phone)}<br>${esc(o.shipping?.address)}</div>
          </div>
          <p class="wb-alert" id="pay-message" role="alert" hidden></p>
          <div class="wb-actions">${actions}<a class="wb-btn wb-btn-ghost" href="order-payment.html">Tất cả đơn hàng</a></div>
        </aside>
      </div>`;
  }

  // Xử lý khi VNPAY chuyển hướng trình duyệt quay lại trang sau khi thanh toán
  async function handleVnpayReturn() {
    if (!params.has('vnp_ResponseCode')) return null;
    const rspCode = params.get('vnp_ResponseCode');

    // Gọi sang Edge Function để xác thực chữ ký HMAC-SHA512 và cập nhật DB (PAID_DEMO)
    try {
      await fetch(`${VNPAY_GATEWAY_URL}?${params.toString()}`);
    } catch (_) {
      // Bỏ qua lỗi mạng nếu IPN server-to-server đã cập nhật trước đó
    }

    // Dọn sạch tham số VNPAY trên thanh địa chỉ để F5 không chạy lại
    if (id) {
      history.replaceState(null, '', `order-payment.html?id=${encodeURIComponent(id)}`);
    }
    return rspCode;
  }

  async function renderOrder() {
    try {
      const vnpRspCode = await handleVnpayReturn();
      const o = await API.orders.get(id);
      document.title = `Đơn ${o.id} | WeBuy`;
      root.innerHTML = orderHtml(o);
      if (o.status === 'PENDING') countdown(o.paymentExpiresAt);

      if (vnpRspCode !== null) {
        const msg = root.querySelector('#pay-message');
        if (vnpRspCode === '00') {
          msg.textContent = 'Thanh toán VNPAY thành công! Đơn hàng đã được xác nhận tự động.';
          msg.className = 'wb-alert wb-alert-ok';
        } else {
          msg.textContent = `Giao dịch VNPAY chưa hoàn tất (Mã phản hồi: ${vnpRspCode}). Bạn có thể thử thanh toán lại.`;
          msg.className = 'wb-alert wb-alert-error';
        }
        msg.hidden = false;
      }
    } catch (err) {
      root.innerHTML = errorBox(err, err.status !== 404);
    }
  }

  root.addEventListener('click', async e => {
    if (e.target.closest('[data-retry]')) { id ? renderOrder() : renderList(); return; }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    // Nhánh thanh toán qua cổng VNPAY Sandbox
    if (action === 'pay') {
      root.querySelectorAll('[data-action]').forEach(b => { b.disabled = true; });
      const msg = root.querySelector('#pay-message');
      try {
        await API.ui.withLoading(btn, async () => {
          const res = await fetch(VNPAY_GATEWAY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ orderId: id })
          });
          const data = await res.json();
          if (!res.ok || !data.paymentUrl) {
            throw new Error(data.error || 'Không tạo được liên kết thanh toán VNPAY');
          }
          // Chuyển hướng sang cổng thanh toán VNPAY Sandbox
          location.href = data.paymentUrl;
        });
      } catch (err) {
        msg.textContent = err.message || API.ui.errorMessage(err);
        msg.className = 'wb-alert wb-alert-error';
        msg.hidden = false;
        root.querySelectorAll('[data-action]').forEach(b => { b.disabled = false; });
      }
      return;
    }

    if (action === 'cancel' && !confirm('Hủy đơn này? Hàng đang giữ sẽ được trả về kho.')) return;
    if (action === 'refund' && !confirm('Hoàn tiền mô phỏng cho đơn này?')) return;
    root.querySelectorAll('[data-action]').forEach(b => { b.disabled = true; });
    const msg = root.querySelector('#pay-message');
    try {
      await API.ui.withLoading(btn, () => ({ cancel: API.orders.cancel, refund: API.orders.refundDemo }[action])(id));
      await renderOrder();
      const done = root.querySelector('#pay-message');
      done.textContent = { cancel: 'Đã hủy đơn và trả hàng về kho.', refund: 'Đã hoàn tiền mô phỏng.' }[action];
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
