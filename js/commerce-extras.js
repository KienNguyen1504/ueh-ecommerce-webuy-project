/* WeBuy | Bổ sung theo QC backlog V2 (08/12/2026).
 * - Phí vận chuyển theo khu vực + voucher (P0-08, P0-09): quy tắc GIỐNG bảng shipping_zones / vouchers trên server.
 * - Đánh giá có điều kiện mua (P0-04), lịch sử đã xem, gợi ý mua thêm trong giỏ (P0-12).
 * Chế độ Supabase: đọc/ghi qua WeBuyAPI (server tính tiền, kiểm quyền). Chế độ demo: lưu localStorage, có nhãn DEMO.
 * Nạp sau js/catalog-data.js (và api-client.js nếu trang có).
 */
(() => {
  'use strict';
  const P = 'webuy_demo_v2_';
  const api = window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' && !window.WeBuyLan ? window.WeBuyAPI : null;
  const products = () => window.WEBUY_PRODUCTS || [];
  const byId = id => products().find(p => String(p.id) === String(id));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (k, f) => { try { const v = localStorage.getItem(P + k); return v ? JSON.parse(v) : f; } catch { return f; } };
  const put = (k, v) => { try { localStorage.setItem(P + k, JSON.stringify(v)); return true; } catch { return false; } };
  const page = location.pathname.split('/').pop() || 'index.html';
  const uid = () => get('uid', 'guest');

  /* ------------------------------------------------------------------ Vận chuyển */
  // Đồng bộ với migration 20261208000200 (bảng shipping_zones). Khu vực khác dùng mức 'all'.
  const SHIPPING_ZONES = {
    all: { name: 'Toàn quốc', baseFee: 32000, freeThreshold: 499000, etaDays: 5 },
    hcm: { name: 'TP.HCM', baseFee: 18000, freeThreshold: 299000, etaDays: 2 },
    hn: { name: 'TP. Hà Nội', baseFee: 18000, freeThreshold: 299000, etaDays: 2 },
    dn: { name: 'Đà Nẵng', baseFee: 25000, freeThreshold: 399000, etaDays: 3 },
    dna: { name: 'Đồng Nai', baseFee: 22000, freeThreshold: 399000, etaDays: 3 },
    hp: { name: 'Hải Phòng', baseFee: 25000, freeThreshold: 399000, etaDays: 3 },
    ct: { name: 'Cần Thơ', baseFee: 25000, freeThreshold: 399000, etaDays: 3 },
    hue: { name: 'TP. Huế', baseFee: 25000, freeThreshold: 399000, etaDays: 3 }
  };
  function shippingQuote(region, subtotal) {
    const code = SHIPPING_ZONES[region] ? region : 'all';
    const z = SHIPPING_ZONES[code];
    const fee = subtotal <= 0 ? 0 : subtotal >= z.freeThreshold ? 0 : z.baseFee;
    return { regionCode: code, zone: z.name, fee, baseFee: z.baseFee, freeThreshold: z.freeThreshold, etaDays: z.etaDays };
  }
  const currentRegion = () => get('location', { code: 'all' })?.code || 'all';

  /* ------------------------------------------------------------------ Voucher (demo) */
  const DEFAULT_VOUCHERS = [
    { code: 'WEBUY10', description: 'Giảm 10% tối đa 30.000đ cho đơn từ 200.000đ', kind: 'percent', value: 10, maxDiscount: 30000, minOrder: 200000, audience: 'all', usageLimit: 500, perUserLimit: 1, usedCount: 0, active: true, endsAt: '2027-06-30T00:00:00Z' },
    { code: 'GIAM20K', description: 'Giảm 20.000đ cho đơn từ 150.000đ', kind: 'fixed', value: 20000, maxDiscount: null, minOrder: 150000, audience: 'all', usageLimit: 300, perUserLimit: 2, usedCount: 0, active: true, endsAt: '2027-06-30T00:00:00Z' },
    { code: 'BANMOI50K', description: 'Khách mới: giảm 50.000đ cho đơn từ 300.000đ', kind: 'fixed', value: 50000, maxDiscount: null, minOrder: 300000, audience: 'new_customer', usageLimit: 200, perUserLimit: 1, usedCount: 0, active: true, endsAt: '2027-06-30T00:00:00Z' }
  ];
  const vouchers = () => { const v = get('vouchers', null); if (Array.isArray(v)) return v; put('vouchers', DEFAULT_VOUCHERS); return DEFAULT_VOUCHERS.slice(); };
  const redemptions = () => get('voucher_redemptions', []);
  class VoucherError extends Error { constructor(code, message) { super(message); this.code = code; } }
  function voucherQuote(code, subtotal) {
    const c = String(code || '').trim().toUpperCase();
    if (!c) return null;
    const v = vouchers().find(x => x.code === c && x.active);
    if (!v) throw new VoucherError('VOUCHER_NOT_FOUND', 'Mã giảm giá không tồn tại.');
    if (v.startsAt && Date.now() < Date.parse(v.startsAt)) throw new VoucherError('VOUCHER_NOT_STARTED', 'Mã giảm giá chưa đến thời gian áp dụng.');
    if (Date.now() >= Date.parse(v.endsAt)) throw new VoucherError('VOUCHER_EXPIRED', 'Mã giảm giá đã hết hạn.');
    if (subtotal < v.minOrder) throw new VoucherError('VOUCHER_MIN_ORDER', `Đơn cần tối thiểu ${money(v.minOrder)} tiền hàng để dùng mã này.`);
    const used = redemptions().filter(r => r.code === c && r.status === 'USED');
    if (v.usageLimit && used.length >= v.usageLimit) throw new VoucherError('VOUCHER_SOLD_OUT', 'Mã giảm giá đã hết lượt sử dụng.');
    if (used.filter(r => r.uid === uid()).length >= v.perUserLimit) throw new VoucherError('VOUCHER_ALREADY_USED', 'Bạn đã dùng hết lượt của mã này.');
    if (v.audience === 'new_customer' && get('orders', []).some(o => o.status !== 'cancelled')) throw new VoucherError('VOUCHER_NEW_CUSTOMER_ONLY', 'Mã này chỉ dành cho khách hàng mới.');
    let discount = v.kind === 'percent' ? Math.floor(subtotal * v.value / 100) : v.value;
    if (v.maxDiscount) discount = Math.min(discount, v.maxDiscount);
    return { code: v.code, description: v.description, discount: Math.min(discount, subtotal) };
  }
  function redeemVoucher(code, orderId, discount) {
    const list = redemptions();
    if (list.some(r => r.orderId === orderId)) return;
    list.push({ code, orderId, uid: uid(), discount, status: 'USED', at: Date.now() });
    put('voucher_redemptions', list);
  }
  function releaseVoucher(orderId) {
    const list = redemptions();
    const r = list.find(x => x.orderId === orderId && x.status === 'USED');
    if (!r) return false;
    r.status = 'RELEASED'; r.releasedAt = Date.now();
    put('voucher_redemptions', list);
    return true;
  }

  /* ------------------------------------------------------------------ Đã xem gần đây */
  const RECENT_MAX = 12;
  function recordView(id) {
    if (!byId(id)) return;
    const list = get('recently_viewed', []).filter(x => x.id !== String(id));
    list.unshift({ id: String(id), at: Date.now() });
    put('recently_viewed', list.slice(0, RECENT_MAX));
  }
  const recent = () => get('recently_viewed', []).map(x => byId(x.id)).filter(Boolean);
  const purchased = () => {
    const seen = new Set();
    get('orders', []).filter(o => o.status !== 'cancelled').slice().reverse()
      .forEach(o => (o.items || []).forEach(it => seen.add(String(it.productId))));
    return [...seen].map(byId).filter(Boolean);
  };
  const miniCard = (p, note = '') => `<a class="extras-card" href="product-detail.html?id=${encodeURIComponent(p.id)}">
    <img src="${esc(p.image)}" alt="" loading="lazy"><span class="extras-card-name">${esc(p.name)}</span>
    <span class="extras-card-price"><strong>${money(p.group)}</strong> <del>${money(p.retail)}</del></span>${note ? `<small>${esc(note)}</small>` : ''}</a>`;

  /* ------------------------------------------------------------------ Gợi ý mua thêm trong giỏ */
  function cartSuggestions(cartIds, limit = 4) {
    const inCart = new Set(cartIds.map(String));
    const cats = new Set(cartIds.map(id => byId(id)?.category).filter(Boolean));
    const saving = p => (p.retail - p.group) / p.retail;
    return products().filter(p => !inCart.has(String(p.id)) && !p.shopId)
      .map(p => ({ p, rank: (cats.has(p.category) ? 1 : 0) + saving(p) }))
      .sort((a, b) => b.rank - a.rank || String(a.p.id).localeCompare(String(b.p.id)))
      .slice(0, limit).map(x => ({ p: x.p, reason: cats.has(x.p.category) ? `Cùng danh mục ${x.p.category}` : `Tiết kiệm ${Math.round(saving(x.p) * 100)}% khi mua chung` }));
  }
  function renderCartSuggestions() {
    const host = document.querySelector('.cart-layout, .app-section .container, main');
    if (!host) return;
    let box = document.getElementById('cart-suggestions');
    if (!box) {
      box = document.createElement('section');
      box.id = 'cart-suggestions';
      box.className = 'extras-section container';
      box.setAttribute('aria-labelledby', 'cart-suggestions-title');
      (document.querySelector('main') || host).appendChild(box);
    }
    const ids = api ? [...document.querySelectorAll('[data-product-id]')].map(el => el.dataset.productId)
      : (get('cart', []) || []).map(it => it.productId);
    const list = cartSuggestions(ids);
    box.innerHTML = list.length ? `<h2 id="cart-suggestions-title">Gợi ý mua thêm</h2><p class="muted">Ưu tiên sản phẩm cùng danh mục với giỏ của bạn, sau đó đến mức tiết kiệm khi mua chung.</p>
      <div class="extras-grid">${list.map(x => miniCard(x.p, x.reason)).join('')}</div>` : '';
  }

  /* ------------------------------------------------------------------ Đánh giá sản phẩm */
  const stars = n => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
  const maskName = name => { const s = String(name || '').trim(); return s.length >= 2 ? s[0] + '***' + s.slice(-1) : 'Người mua WeBuy'; };
  function localReviews(productId) {
    const all = get('reviews', []).filter(r => r.productId === String(productId));
    const visible = all.filter(r => r.status !== 'hidden');
    const avg = visible.length ? Math.round(visible.reduce((s, r) => s + r.rating, 0) / visible.length * 10) / 10 : 0;
    const mine = all.find(r => r.uid === uid());
    const canReview = get('orders', []).some(o => o.status !== 'cancelled' && (o.items || []).some(it => String(it.productId) === String(productId)));
    return { average: avg, count: visible.length, canReview, myReview: mine || null,
      items: visible.sort((a, b) => b.at - a.at).map(r => ({ ...r, author: maskName(r.name), createdAt: new Date(r.at).toISOString(), mine: r.uid === uid() })) };
  }
  function saveLocalReview(productId, rating, content) {
    const data = localReviews(productId);
    if (!data.canReview) throw new VoucherError('PURCHASE_REQUIRED', 'Chỉ người đã đặt mua sản phẩm này mới đánh giá được.');
    if (!(rating >= 1 && rating <= 5)) throw new VoucherError('INVALID_RATING', 'Hãy chọn từ 1 đến 5 sao.');
    const text = String(content || '').replace(/[<>]/g, '').trim().slice(0, 1000);
    const list = get('reviews', []).filter(r => !(r.productId === String(productId) && r.uid === uid()));
    list.push({ id: 'rv-' + Date.now().toString(36), productId: String(productId), uid: uid(), name: get('profile', {}).name || '', rating, content: text, status: 'visible', at: Date.now() });
    put('reviews', list);
  }

  // P1-05: chỉ người đã mua và thanh toán (server kiểm tra) mới viết, sửa, xóa đánh giá của chính mình.
  const REVIEW_PAGE = 10;
  let reviewRun = 0, reviewShown = REVIEW_PAGE;
  function deleteLocalReview(productId) {
    put('reviews', get('reviews', []).filter(r => !(r.productId === String(productId) && r.uid === uid())));
  }
  const reviewTitle = '<h2 id="reviews-title">Đánh giá từ người mua</h2>';
  function reviewDistribution(data) {
    if (!data.count || !data.distribution) return '';
    return `<ul class="reviews-dist" aria-label="Phân bố số sao">${[5, 4, 3, 2, 1].map(n => {
      const c = Number(data.distribution[n] || 0), pct = Math.round(c * 100 / data.count);
      return `<li><span>${n}★</span><span class="reviews-dist-bar" aria-hidden="true"><span style="width:${pct}%"></span></span><span>${c}</span></li>`;
    }).join('')}</ul>`;
  }
  function reviewForm(data) {
    const signedIn = !api || !!window.WeBuyAuthUI?.getSession?.();
    if (!data.canReview) {
      if (api && !signedIn) return `<p class="muted review-hint">Chỉ người đã mua và thanh toán sản phẩm này mới viết được đánh giá. <a href="login.html?next=${encodeURIComponent('product-detail.html' + location.search)}">Đăng nhập</a> để đánh giá.</p>`;
      return `<p class="muted review-hint">Chỉ người đã ${api ? 'mua và thanh toán' : 'đặt mua'} sản phẩm này mới viết được đánh giá.${data.myReview ? ' Đơn mua của bạn không còn hợp lệ nên không sửa được đánh giá cũ, bạn vẫn có thể xóa.' : ''}</p>
        ${data.myReview ? '<button class="btn btn-outline btn-sm" type="button" data-review-delete>Xóa đánh giá của tôi</button>' : ''}`;
    }
    const mine = data.myReview;
    return `<form class="review-form" id="review-form"><fieldset><legend>${mine ? 'Sửa đánh giá của bạn' : 'Viết đánh giá'}</legend>
        ${mine && mine.status === 'hidden' ? '<p class="review-hidden-note" role="note">Đánh giá này đang bị quản trị viên ẩn nên người khác không thấy. Bạn vẫn sửa hoặc xóa được.</p>' : ''}
        <div class="review-stars" role="radiogroup" aria-label="Số sao">${[5, 4, 3, 2, 1].map(n => `<label><input type="radio" name="rating" value="${n}" ${mine?.rating === n ? 'checked' : ''} required> ${n}★</label>`).join('')}</div>
        <label class="sr-only" for="review-content">Nội dung</label><textarea id="review-content" name="content" maxlength="1000" rows="3" placeholder="Chất lượng, đóng gói, trải nghiệm mua chung...">${esc(mine?.content || '')}</textarea>
        <div class="review-actions"><button class="btn btn-primary" type="submit">${mine ? 'Lưu thay đổi' : 'Gửi đánh giá'}</button>
        ${mine ? '<button class="btn btn-outline" type="button" data-review-delete>Xóa đánh giá</button>' : ''}</div>
        <p class="form-error" role="alert" data-review-error hidden></p></fieldset></form>`;
  }
  async function renderReviews(opts = {}) {
    const id = new URLSearchParams(location.search).get('id');
    const anchor = document.querySelector('.details-description') || document.querySelector('main');
    if (!id || !anchor || !byId(id) && !api) return;
    let box = document.getElementById('product-reviews');
    if (!box) {
      box = document.createElement('section');
      box.id = 'product-reviews';
      box.className = 'extras-section reviews-section';
      box.setAttribute('aria-labelledby', 'reviews-title');
      anchor.insertAdjacentElement('afterend', box);
    }
    const run = ++reviewRun;
    if (!opts.keep) { reviewShown = REVIEW_PAGE; box.innerHTML = reviewTitle + '<div class="fx-skeleton reviews-skeleton" aria-hidden="true"></div>'; }
    let data;
    try { data = api ? await api.reviews.list(id, reviewShown, 0) : localReviews(id); }
    catch (err) { if (run === reviewRun) box.innerHTML = `${reviewTitle}<p role="alert" class="muted">${esc(api ? api.ui.errorMessage(err) : err.message)}</p>`; return; }
    if (run !== reviewRun) return;
    const items = api ? data.items : data.items.slice(0, reviewShown);
    box.innerHTML = `${reviewTitle}
      <div class="reviews-summary"><strong class="reviews-avg">${data.count ? Number(data.average).toFixed(1) : '–'}</strong>
        <span class="reviews-stars" aria-label="${data.average} trên 5 sao">${data.count ? stars(data.average) : '☆☆☆☆☆'}</span>
        <span>${data.count} đánh giá</span></div>
      ${reviewDistribution(data)}
      ${reviewForm(data)}
      <ul class="reviews-list">${items.length ? items.map(r => `<li${r.mine ? ' class="is-mine"' : ''}><div><strong>${esc(r.author)}</strong> <span class="reviews-stars" aria-label="${r.rating} sao">${stars(r.rating)}</span>
        <small>${new Date(r.createdAt).toLocaleDateString('vi-VN')}${r.mine ? ' · của bạn' : ''} · Đã mua hàng</small></div>${r.content ? `<p>${esc(r.content)}</p>` : ''}</li>`).join('')
        : '<li class="muted">Chưa có đánh giá. Đánh giá chỉ đến từ người đã mua, WeBuy không tạo đánh giá mẫu.</li>'}</ul>
      ${data.count > items.length ? `<button class="btn btn-outline btn-sm reviews-more" type="button" data-review-more>Xem thêm đánh giá (${data.count - items.length})</button>` : ''}`;
    const fail = (err, target) => {
      const msg = api ? api.ui.errorMessage(err) : err.message;
      if (err && err.code === 'PURCHASE_REQUIRED') { toast(msg, true); renderReviews({ keep: true }); return; }
      const slot = box.querySelector('[data-review-error]');
      if (slot) { slot.textContent = msg; slot.hidden = false; }
      else toast(msg, true);
    };
    box.querySelector('#review-form')?.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = e.target.querySelector('[type=submit]');
      const rating = Number(fd.get('rating')), content = String(fd.get('content') || '');
      if (!(rating >= 1 && rating <= 5)) return fail(new Error('Hãy chọn từ 1 đến 5 sao.'));
      try {
        if (api) await api.ui.withLoading(btn, () => api.reviews.save(id, rating, content));
        else saveLocalReview(id, rating, content);
        await renderReviews({ keep: true });
        toast('Đã lưu đánh giá của bạn.');
      } catch (err) { fail(err); }
    });
    box.querySelectorAll('[data-review-delete]').forEach(btn => btn.addEventListener('click', async () => {
      if (!confirm('Xóa đánh giá của bạn cho sản phẩm này?')) return;
      try {
        if (api) await api.ui.withLoading(btn, () => api.reviews.remove(id));
        else deleteLocalReview(id);
        await renderReviews({ keep: true });
        toast('Đã xóa đánh giá.');
      } catch (err) { fail(err, btn); }
    }));
    box.querySelector('[data-review-more]')?.addEventListener('click', () => { reviewShown = Math.min(reviewShown + REVIEW_PAGE, 50); renderReviews({ keep: true }); });
  }
  function toast(msg, error) {
    const el = document.getElementById('app-toast');
    if (!el) return;
    el.textContent = msg; el.className = 'app-toast show' + (error ? ' is-error' : '');
    setTimeout(() => el.classList.remove('show'), 2600);
  }

  /* ------------------------------------------------------------------ Hồ sơ: đã xem / đã mua */
  function renderProfileHistory() {
    const anchor = document.getElementById('yeu-thich') || document.getElementById('profile-orders')?.closest('section') || document.querySelector('main .container');
    if (!anchor) return;
    let box = document.getElementById('profile-history');
    if (!box) {
      box = document.createElement('section');
      box.id = 'profile-history';
      box.className = 'panel profile-panel extras-section';
      anchor.insertAdjacentElement('afterend', box);
    }
    const r = recent(), b = purchased();
    box.innerHTML = `<h2>Sản phẩm đã xem gần đây</h2>${r.length ? `<div class="extras-grid">${r.slice(0, 8).map(p => miniCard(p)).join('')}</div>` : '<p class="muted">Bạn chưa xem sản phẩm nào.</p>'}
      <h2>Đã mua</h2>${b.length ? `<div class="extras-grid">${b.slice(0, 8).map(p => miniCard(p, 'Mua lại')).join('')}</div>` : '<p class="muted">Chưa có đơn hàng.</p>'}`;
  }

  /* ------------------------------------------------------------------ Khởi động theo trang */
  function boot() {
    if (page === 'product-detail.html') {
      const id = new URLSearchParams(location.search).get('id');
      if (id) recordView(id);
      renderReviews();
      // Đăng nhập/đăng xuất ở tab này: tải lại quyền đánh giá theo tài khoản mới.
      let lastUser;
      window.addEventListener('webuy:session', e => {
        const u = e.detail?.session?.user?.id || null;
        if (lastUser !== undefined && u !== lastUser) renderReviews();
        lastUser = u;
      });
    }
    if (page === 'cart.html') {
      renderCartSuggestions();
      document.addEventListener('webuy:cart', renderCartSuggestions);
      window.addEventListener('storage', e => { if (e.key === P + 'cart') renderCartSuggestions(); });
    }
    if (page === 'profile.html') renderProfileHistory();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();

  window.WeBuyExtras = {
    SHIPPING_ZONES, shippingQuote, currentRegion,
    vouchers, voucherQuote, redeemVoucher, releaseVoucher, saveVouchers: list => put('vouchers', list), redemptions,
    recordView, recent, purchased, cartSuggestions, localReviews, saveLocalReview, deleteLocalReview
  };
})();
