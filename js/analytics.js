/* WeBuy | P2-10 (Hưng, 13/12/2026): Analytics tự lưu trên Supabase (RPC track_event).
 * - Chỉ ghi: xem trang, xem sản phẩm, tìm kiếm, xem Nhóm mua, chia sẻ nhóm. Không ghi email, IP hay nội dung nhập khác.
 * - Mã phiên ngẫu nhiên trong trình duyệt, đổi sau 30 phút không hoạt động. Tôn trọng "Do Not Track".
 * - Chạy ở chế độ Supabase; lỗi mạng không ảnh hưởng trang. Gọi thêm: window.WeBuyAnalytics.track(event, data).
 */
(() => {
  'use strict';
  const CFG = window.WEBUY_API_CONFIG || {};
  const mode = (() => { try { return localStorage.getItem('webuy_api_mode') || CFG.mode; } catch { return CFG.mode; } })();
  const off = mode !== 'supabase' || !CFG.supabaseUrl || !CFG.supabaseKey || window.WeBuyLan
    || navigator.doNotTrack === '1' || window.doNotTrack === '1' || /HeadlessChrome/.test(navigator.userAgent) && !window.__WEBUY_TRACK_TEST__;
  const KEY = 'webuy_analytics_session', IDLE = 30 * 60 * 1000, STOP = 'webuy_analytics_off';
  const uuid = () => crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  function session() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      const id = s && Date.now() - s.at < IDLE ? s.id : uuid();
      localStorage.setItem(KEY, JSON.stringify({ id, at: Date.now() }));
      return id;
    } catch { return uuid(); }
  }
  function token() {
    try {
      const t = window.WeBuyAuthUI?.getSession?.()?.access_token;
      if (t) return t;
      const k = Object.keys(localStorage).find(x => /^sb-.*-auth-token$/.test(x));
      return k ? JSON.parse(localStorage.getItem(k))?.access_token || null : null;
    } catch { return null; }
  }
  function track(event, data = {}) {
    if (off) return;
    try { if (sessionStorage.getItem(STOP)) return; } catch {}
    const body = JSON.stringify({ p_event: event, p_session_id: session(), p_path: location.pathname.split('/').pop() || 'index.html',
      p_product_id: data.productId != null ? String(data.productId) : null, p_term: data.term || null });
    fetch(CFG.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/track_event', {
      method: 'POST', keepalive: true, body,
      headers: { 'content-type': 'application/json', apikey: CFG.supabaseKey, authorization: 'Bearer ' + (token() || CFG.supabaseKey) }
    }).then(res => {
      // Máy chủ chưa có hàm (chưa chạy migration) -> ngừng gửi trong phiên này.
      if (res.status === 404) try { sessionStorage.setItem(STOP, '1'); } catch {}
    }).catch(() => {});
  }
  window.WeBuyAnalytics = { track };
  if (off) return;
  const page = location.pathname.split('/').pop() || 'index.html', params = new URLSearchParams(location.search);
  const start = () => {
    track('page_view');
    if (page === 'product-detail.html' && params.get('id')) track('product_view', { productId: params.get('id') });
    if (page === 'products.html' && params.get('q')?.trim()) track('search', { term: params.get('q').trim() });
    if (page === 'groups.html') track('group_view');
  };
  // Đợi Auth khôi phục phiên (nếu có) để gắn đúng tài khoản; tối đa 1,5 giây.
  let done = false;
  const go = () => { if (!done) { done = true; start(); } };
  window.addEventListener('webuy:session', go, { once: true });
  setTimeout(go, 1500);
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-share-group],[data-live-action="share"]');
    if (btn) track('share_group', { productId: btn.dataset.shareProduct || params.get('id') });
  }, true);
})();
