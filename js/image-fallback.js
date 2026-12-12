/* Dùng ảnh trong catalog nếu liên kết của sản phẩm cũ không còn hoạt động. */
(() => {
  'use strict';
  const logo = 'images/logo-mark.png';
  const resolve = path => new URL(path, document.baseURI).href;

  function productId(img) {
    const card = img.closest('[data-product-id], [data-product-ref]');
    const id = img.dataset.productImage || card?.dataset.productId || card?.dataset.productRef;
    if (id) return id;
    const link = img.closest('a[href^="product-detail.html?"]');
    return link && new URL(link.href).searchParams.get('id');
  }

  function recover(img) {
    if (!img.hasAttribute('src') || img.hasAttribute('onerror')) return;
    const id = productId(img);
    const isProduct = id || img.matches(
      '[data-product-image], .wb-product-thumb, .admin-thumb, .sc-product-line img, .ct-item img, .cmp-head img, .hv2-gtop img'
    );
    if (isProduct && img.src !== resolve(logo)) {
      const local = id && window.WEBUY_PRODUCTS?.find(p => String(p.id) === id)?.image;
      // Không lấy ảnh của sản phẩm khác và không thử lại URL vừa lỗi.
      const next = local?.startsWith('images/') && resolve(local) !== img.src ? local : logo;
      if (next === logo) img.setAttribute('aria-label', 'Ảnh sản phẩm chưa khả dụng');
      img.src = next;
      return;
    }
    img.removeAttribute('src');
    img.setAttribute('aria-label', 'Ảnh sản phẩm chưa khả dụng');
    const host = img.closest('.product-image,.product-card-image,.wish-thumb,.related-image,.hub-group-image,.cart-item-image,.detail-main-image') || img.parentElement;
    host?.classList.add('wb-image-error');
  }

  document.addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement) recover(event.target);
  }, true);
  document.addEventListener('load', event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    img.closest('.fx-skeleton')?.classList.remove('is-error');
    img.closest('.wb-image-error')?.classList.remove('wb-image-error');
    if (img.src !== resolve(logo) && img.getAttribute('aria-label') === 'Ảnh sản phẩm chưa khả dụng') {
      img.removeAttribute('aria-label');
    }
  }, true);
  // Các trang dùng defer có thể đã nhận lỗi từ bộ nhớ đệm trước khi nạp script này.
  for (const img of document.images) {
    if (img.complete && !img.naturalWidth && img.getAttribute('src')) recover(img);
  }
})();
