/*
 * WeBuy - Danh sach san pham (products.html).
 * - Sinh khu "Toan bo danh muc" tu window.WEBUY_CATEGORIES (nut data-filter, js/app.js xu ly loc).
 * - Sinh the san pham tu window.WEBUY_PRODUCTS (cung nguon voi trang chu, chi tiet, gio hang).
 * - Hien so ket qua, cac bo loc dang ap dung (doc tu URL) va nut Dat lai.
 * File nay chi chay tren products.html, tai SAU catalog-data.js va TRUOC app.js.
 */
(() => {
  'use strict';
  const grid = document.querySelector('.product-grid');
  if (!grid) return;

  const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);
  const money = value => new Intl.NumberFormat('vi-VN').format(Number(value) || 0) + 'đ';
  const all = () => window.WEBUY_PRODUCTS || [];
  const categories = window.WEBUY_CATEGORIES || [];
  const SORT_LABEL = {
    'price-asc': 'Giá lẻ tăng dần', 'price-desc': 'Giá lẻ giảm dần',
    'group-asc': 'Giá nhóm tăng dần', 'group-desc': 'Giá nhóm giảm dần', 'savings-desc': 'Tiết kiệm nhiều nhất'
  };
  const STATUS_LABEL = { open: 'Có nhóm đang mở', needs_one: 'Nhóm chỉ thiếu 1 người', none: 'Chưa có nhóm' };

  /* ---------- Khu "Toàn bộ danh mục" ---------- */
  function renderCategoryGrid() {
    const box = document.getElementById('catalog-cat-grid');
    if (!box || !categories.length) return;
    const count = name => all().filter(p => p.category === name).length;
    box.innerHTML = `
      <button class="cat-filter fx-tilt" data-filter="all" type="button" aria-pressed="true">
        <span class="cat-filter-img cat-filter-all" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="7" height="7" rx="2"></rect><rect x="13.5" y="3.5" width="7" height="7" rx="2"></rect><rect x="3.5" y="13.5" width="7" height="7" rx="2"></rect><rect x="13.5" y="13.5" width="7" height="7" rx="2"></rect></svg></span>
        <span class="cat-filter-name">Tất cả</span><span class="cat-filter-count">${all().length} sản phẩm</span>
      </button>` + categories.map(c => `
      <button class="cat-filter fx-tilt" data-filter="${escapeHTML(c.id)}" type="button" aria-pressed="false">
        <span class="cat-filter-img fx-skeleton" aria-hidden="true"><img src="images/categories/${encodeURIComponent(c.id)}.webp" data-fallback="${escapeHTML(c.image)}" onerror="this.onerror=null;this.src=this.dataset.fallback" alt="" width="64" height="64" loading="lazy" decoding="async"></span>
        <span class="cat-filter-name">${escapeHTML(c.name)}</span><span class="cat-filter-count">${count(c.name)} sản phẩm</span>
      </button>`).join('');
  }

  /* ---------- Trạng thái lọc: số kết quả, bộ lọc đang áp dụng, nút Đặt lại ---------- */
  function renderStatus(shown) {
    const params = new URLSearchParams(location.search);
    const chips = [];
    const cat = categories.find(c => c.id === params.get('category'));
    if (cat) chips.push(['category', 'Danh mục: ' + cat.name]);
    const q = (params.get('q') || '').trim();
    if (q) chips.push(['q', `Tên: “${q}”`]);
    const min = params.get('groupMin'), max = params.get('groupMax');
    if (min || max) chips.push(['groupMin,groupMax', 'Giá nhóm: ' + (min ? money(min) : '0đ') + ' – ' + (max ? money(max) : 'không giới hạn')]);
    if (params.get('savings')) chips.push(['savings', `Tiết kiệm từ ${params.get('savings')}%`]);
    if (params.get('maxMembers')) chips.push(['maxMembers', `Nhóm tối đa ${params.get('maxMembers')} người`]);
    if (STATUS_LABEL[params.get('groupStatus')]) chips.push(['groupStatus', STATUS_LABEL[params.get('groupStatus')]]);
    if (params.get('region') === 'mine') chips.push(['region', 'Nhóm tại khu vực của tôi']);
    const sort = params.get('sort');
    if (SORT_LABEL[sort]) chips.push(['sort', 'Sắp xếp: ' + SORT_LABEL[sort]]);

    const active = document.getElementById('catalog-active');
    if (active) active.innerHTML = chips.map(([key, label]) =>
      `<button type="button" class="active-chip fx-press" data-clear-param="${key}" aria-label="Bỏ điều kiện ${escapeHTML(label)}">${escapeHTML(label)} <span aria-hidden="true">×</span></button>`).join('');
    const reset = document.getElementById('catalog-reset-all');
    if (reset) reset.hidden = chips.length === 0;
    const count = document.getElementById('catalog-count');
    if (count) count.innerHTML = `Hiển thị <b>${shown}</b>/${all().length} sản phẩm`;
  }

  /**
   * Render a product list to the existing products.html grid.
   * @param {Array<object>} list - filter/sort results or the complete WEBUY_PRODUCTS array.
   * @returns {number} number of rendered products
   */
  function renderProducts(list) {
    const items = Array.isArray(list) ? list : [];
    grid.innerHTML = items.map(window.WeBuyCard.productCard).join('');

    const empty = document.getElementById('empty-search');
    if (empty) empty.hidden = items.length !== 0;
    renderStatus(items.length);
    return items.length;
  }

  // Public function for search/filter/sort (js/app.js) to reuse instead of duplicating markup.
  window.renderProducts = renderProducts;
  renderCategoryGrid();
  renderProducts(all());

  // Mở từ menu/hero (#tat-ca-danh-muc): đưa tiêu điểm vào khu danh mục để dùng bàn phím ngay
  if (location.hash === '#tat-ca-danh-muc') {
    window.addEventListener('load', () => document.getElementById('tat-ca-danh-muc')?.focus({ preventScroll: true }), { once: true });
  }
})();

/* Lấy tên, giá và ảnh từ cùng danh mục với lưới bên dưới. */
(() => {
  const root = document.querySelector('.showcase');
  if (!root) return;
  let index = 0, animation;
  const disc = root.querySelector('.show-disc');
  const image = disc.querySelector('img');
  const link = root.querySelector('#show-link');
  function show(step) {
    const list = (window.WEBUY_PRODUCTS || []).filter(p => p.image && Number(p.group)>0);
    if (!list.length) return;
    index = (index + step + list.length) % list.length;
    const product = list[index];
    root.querySelector('#show-name').textContent = product.name;
    root.querySelector('#show-price').textContent = 'Giá nhóm từ ' + Number(product.group).toLocaleString('vi-VN') + ' đ';
    root.querySelector('.show-controls span').textContent = (index+1)+' / '+list.length;
    link.href = 'product-detail.html?id=' + encodeURIComponent(product.id);
    link.textContent = 'Xem sản phẩm →';
    image.src = product.image;
    image.alt = product.name;
    animation?.cancel();
    if (step && !matchMedia('(prefers-reduced-motion: reduce)').matches)
      animation = image.animate([{opacity:.1,transform:'rotate('+step*55+'deg) scale(.58)'},{opacity:1,transform:'rotate(0deg) scale(1)'}],{duration:550,easing:'cubic-bezier(.18,.8,.24,1)'});
  }
  disc.onclick = () => show(1);
  root.querySelectorAll('.show-controls button').forEach((b,i)=> b.onclick = () => show(i?1:-1));
  let start;
  disc.addEventListener('touchstart',e=>start=e.touches[0].clientX,{passive:true});
  disc.addEventListener('touchend',e=>{const dx=e.changedTouches[0].clientX-start;if(Math.abs(dx)>48){e.preventDefault();show(dx<0?1:-1)}},{passive:false});
  show(0);
  let source = window.WEBUY_PRODUCTS;
  new MutationObserver(()=>{if(source !== window.WEBUY_PRODUCTS){source=window.WEBUY_PRODUCTS;show(0)}}).observe(document.getElementById('product-grid'),{childList:true});
})();
