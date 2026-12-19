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

/* Banner trình chiếu: lấy tên, giá và ảnh từ cùng danh mục với lưới bên dưới.
 * Tự chuyển sản phẩm mỗi 3 giây; dừng khi rê chuột / đang focus trong banner / tab bị ẩn;
 * người dùng bật "giảm chuyển động" thì không tự chạy (vẫn bấm nút để chuyển). */
(() => {
  const root = document.querySelector('.showcase');
  if (!root) return;
  const INTERVAL = 3000;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Dùng mặt nạ cho phông trắng nối với cạnh ảnh, giữ chi tiết sáng bên trong sản phẩm.
  const masks = new Map();
  function maskProp(img) {
    if(masks.has(img.src)) return masks.get(img.src);
    const canvas = document.createElement('canvas');
    const w = canvas.width = Math.min(640,img.naturalWidth), h = canvas.height = Math.round(w * img.naturalHeight / img.naturalWidth);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0,w,h);
    const pixels = ctx.getImageData(0,0,w,h), data = pixels.data;
    const queue = new Uint32Array(w*h), seen = new Uint8Array(w*h);
    let count = 0;
    function visit(i) {
      if (seen[i]) return;
      seen[i] = 1;
      const k = 4*i, low = Math.min(data[k],data[k+1],data[k+2]);
      if (data[k+3] && low < 210) return;
      data[k+3] *= Math.max(0,(242-low)/32);
      queue[count++] = i;
    }
    for(let x=0;x<w;x++){visit(x);visit(w*(h-1)+x)}
    for(let y=0;y<h;y++){visit(y*w);visit(y*w+w-1)}
    for(let k=0;k<count;k++){
      const i=queue[k];
      if(i%w) visit(i-1);
      if(i%w!==w-1) visit(i+1);
      if(i>=w) visit(i-w);
      if(i<w*(h-1)) visit(i+w);
    }
    ctx.putImageData(pixels,0,0);
    const mask = 'url('+canvas.toDataURL()+') center/contain no-repeat';
    if(masks.size>=32) masks.delete(masks.keys().next().value);
    masks.set(img.src,mask);
    return mask;
  }
  root.querySelectorAll('.prop-tile img').forEach(async img=>{
    try {
      await img.decode();
      img.style.webkitMask=img.style.mask=maskProp(img);
      img.style.visibility='visible';
    } catch { img.parentElement.style.display='none'; }
  });
  const disc = root.querySelector('.show-disc');
  const image = disc.querySelector('img');
  const link = root.querySelector('#show-link');
  const name = root.querySelector('#show-name');
  const price = root.querySelector('#show-price');
  const wheel = root.querySelector('.show-wheel');
  let index = 0, timer = null, held = false, animation, source = window.WEBUY_PRODUCTS;


  const items = () => (window.WEBUY_PRODUCTS || []).filter(p => p.image && Number(p.group) > 0);

  let revision = 0;
  async function show(step) {
    const list = items();
    if (!list.length) return;
    index = (index + step + list.length) % list.length;
    const product = list[index];
    // Chỉ lượt chuyển mới nhất được cập nhật ảnh, tên và giá.
    const turn = ++revision;
    const ready = new Image();
    ready.src = product.image;
    try { await ready.decode(); } catch { return; }
    if (turn !== revision) return;
    name.textContent = product.name;
    price.textContent = 'Giá nhóm từ ' + Number(product.group).toLocaleString('vi-VN') + ' đ';
    link.href = 'product-detail.html?id=' + encodeURIComponent(product.id);
    link.setAttribute('aria-label', product.name + ', giá nhóm từ ' + Number(product.group).toLocaleString('vi-VN') + ' đồng. Xem sản phẩm');
    // Ảnh từ cửa hàng bên ngoài có thể không cho đọc điểm ảnh.
    let mask='none';
    if(ready.src.startsWith(location.origin+'/images/') || ready.src.startsWith(new URL('images/',document.baseURI).href)){
      try { mask=maskProp(ready); } catch { /* Dùng chế độ hòa nền của CSS. */ }
    }
    image.style.webkitMask=image.style.mask=mask;
    image.src = product.image;
    image.alt = product.name;
    // chuẩn bị sẵn ảnh kế tiếp để chuyển không bị giật
    const nextItem = list[(index + 1) % list.length];
    if (nextItem) new Image().src = nextItem.image;
    animation?.cancel();
    if (step && !reduce) {
      // translate và scale độc lập với transform phóng to khi rê chuột.
      animation = image.animate([
        {opacity:0,translate:step*36+'px 0',scale:'.93'},
        {opacity:1,translate:'0px 0',scale:'1'}
      ],{duration:460,easing:'cubic-bezier(.22,.75,.2,1)'});
    }
  }
  function schedule() {
    clearTimeout(timer);
    if (reduce || held || document.hidden) return;
    timer = setTimeout(() => { show(1); schedule(); }, INTERVAL);
  }
  function go(step) { show(step); schedule(); }
  function hold(v) {
    held = v;
    root.classList.toggle('is-paused', v || reduce);
    if (v) clearTimeout(timer); else schedule();
  }

  disc.onclick = () => go(1);
  root.querySelectorAll('.show-controls > button').forEach((b, i) => b.onclick = () => go(i ? 1 : -1));
  wheel.addEventListener('mouseenter', () => hold(true));
  wheel.addEventListener('mouseleave', () => hold(false));
  wheel.addEventListener('focusin', () => hold(true));
  wheel.addEventListener('focusout', () => hold(false));
  document.addEventListener('visibilitychange', () => document.hidden ? clearTimeout(timer) : schedule());
  let start;
  disc.addEventListener('touchstart', e => start = e.touches[0].clientX, { passive: true });
  disc.addEventListener('touchend', e => { const dx = e.changedTouches[0].clientX - start; if (Math.abs(dx) > 48) { e.preventDefault(); go(dx < 0 ? 1 : -1); } }, { passive: false });

  show(0);
  schedule();
  // dữ liệu sản phẩm được nạp lại (Supabase) -> chiếu lại từ đầu
  new MutationObserver(() => { if (source !== window.WEBUY_PRODUCTS) { source = window.WEBUY_PRODUCTS; index = 0; show(0); schedule(); } })
    .observe(document.getElementById('product-grid'), { childList: true });
})();

