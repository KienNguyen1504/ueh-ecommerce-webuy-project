/* WeBuy | Trang chủ: khối "Deal nổi bật".
 * Lấy sản phẩm tiết kiệm nhất của mỗi danh mục, tự chuyển sau 4 giây (chỉ dừng khi rê vào cột giá / thêm vào giỏ).
 * Nút "Thêm vào giỏ" dùng data-add-cart của js/app.js nên số trên giỏ hàng cập nhật như mọi nơi khác. */
(() => {
  'use strict';
  const root = document.getElementById('spot');
  const products = (window.WEBUY_PRODUCTS || []).filter(p => p && p.id && p.retail > 0);
  if (!root || !products.length) return;
  const $ = id => document.getElementById(id);
  const DURATION = 4000;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const money = n => new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0)) + 'đ';
  const saving = p => Math.round((1 - p.group / p.retail) * 100);
  const detail = p => `product-detail.html?id=${encodeURIComponent(p.id)}`;
  /* các tông xanh WeBuy cho từng slide: [sáng giữa, đầu gradient, cuối gradient, quầng sáng] */
  const TONES = [
    ['#1fa36b', '#0d6b47', '#06341f', 'rgba(217,255,79,.24)'],  // xanh thương hiệu
    ['#2bb5a0', '#0f7d6e', '#063b35', 'rgba(160,255,230,.22)'], // xanh ngọc
    ['#7cc242', '#2f8a3c', '#123d1b', 'rgba(230,255,120,.26)'], // xanh lá non
    ['#3aa37a', '#145c4a', '#0a2b24', 'rgba(180,255,200,.20)'], // xanh rêu
    ['#4fbf8f', '#187a5a', '#083d2c', 'rgba(217,255,79,.22)']   // xanh bạc hà
  ];
  function tone(i) {
    const t = TONES[i % TONES.length];
    root.style.setProperty('--spot-a', t[0]); root.style.setProperty('--spot-b', t[1]);
    root.style.setProperty('--spot-c', t[2]); root.style.setProperty('--spot-glow', t[3]);
  }
  const LINES = {
    'Balo & túi ví': ['Đi học, đi làm,', 'nhẹ cả ví.'],
    'Áo thun': ['Áo đẹp mặc chung,', 'giá chia đôi.'],
    'Thiết bị gia dụng': ['Nhà gọn gàng,', 'giá gọn hơn.'],
    'Trang sức': ['Lấp lánh mỗi ngày,', 'rủ bạn cùng đeo.'],
    'Thiết bị điện tử': ['Công nghệ xịn,', 'mua chung mới rẻ.'],
    'Sắc đẹp': ['Đẹp cùng bạn,', 'giá nhẹ hơn.']
  };

  /* nhóm đang mở của sản phẩm (đọc dữ liệu nhóm mà js/app.js đã lưu) */
  function bestGroup(p) {
    let groups = [];
    try { groups = JSON.parse(localStorage.getItem('webuy_demo_v2_groups') || '[]'); } catch { groups = []; }
    return groups.filter(g => String(g.productId) === String(p.id) && Date.now() < g.endsAt)
      .map(g => { const count = (Number(g.demoCount) || 0) + (g.members || []).length, need = Number(g.need) || p.minMembers || 2; return { count, need, missing: need - count }; })
      .filter(g => g.missing > 0).sort((a, b) => a.missing - b.missing)[0];
  }

  const best = {};
  products.forEach(p => { if (!best[p.category] || saving(p) > saving(best[p.category])) best[p.category] = p; });
  const slides = Object.values(best).sort((a, b) => saving(b) - saving(a)).slice(0, 5);
  let cur = 0, qty = 1, timer = null, paused = false;

  function fill(i) {
    const p = slides[i], g = bestGroup(p), l = LINES[p.category] || ['Mua chung,', 'giá tốt hơn.'];
    tone(i);
    $('spot-idx').textContent = String(i + 1).padStart(2, '0');
    $('spot-eyebrow').textContent = `${p.category} · tiết kiệm ${saving(p)}%`;
    $('spot-l1').textContent = l[0]; $('spot-l2').textContent = l[1];
    $('spot-desc').textContent = `${p.name}. ${p.description || ''}`.trim();
    $('spot-buy').href = detail(p); $('spot-card').href = detail(p); $('spot-card').setAttribute('aria-label', 'Xem ' + p.name);
    $('spot-img').src = p.image; $('spot-img').alt = p.name;
    $('spot-save').textContent = `-${saving(p)}%`;
    $('spot-price').textContent = money(p.group);
    $('spot-retail').textContent = money(p.retail);
    $('spot-group').textContent = g ? `Nhóm ${g.count}/${g.need} · thiếu ${g.missing} người` : `Nhóm từ ${p.minMembers} người`;
    const n = slides[(i + 1) % slides.length];
    $('spot-next-img').src = n.image; $('spot-next-img').alt = n.name;
    qty = 1; $('spot-qty').textContent = '1';
    $('spot-add').dataset.addCart = p.id; $('spot-add').dataset.qty = '1';
  }
  /* chuyển slide kiểu "bay": thẻ cũ bay lên góc trái thu nhỏ, thẻ mới bay ra từ ô "Tiếp theo" phóng to vào giữa */
  function go(i) {
    const next = (i + slides.length) % slides.length;
    if (reduce) { cur = next; fill(cur); return; }
    const card = $('spot-card'), thumb = $('spot-next-img');
    card.style.transform = '';
    const cr = card.getBoundingClientRect(), tr = thumb.getBoundingClientRect();
    const fromNext = next === (cur + 1) % slides.length && tr.width > 0;
    root.style.setProperty('--in-x', fromNext ? (tr.left + tr.width / 2 - (cr.left + cr.width / 2)).toFixed(0) + 'px' : '0px');
    root.style.setProperty('--in-y', fromNext ? (tr.top + tr.height / 2 - (cr.top + cr.height / 2)).toFixed(0) + 'px' : '-40px');
    root.style.setProperty('--in-s', fromNext ? (tr.width / cr.width).toFixed(3) : '.7');
    root.classList.add('is-leaving');
    setTimeout(() => {
      cur = next; fill(cur);
      root.classList.remove('is-leaving'); root.classList.add('is-entering');
      requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('is-entering')));
    }, 480);
    restart();
  }
  /* bộ đếm 4 giây: tính theo thời gian còn lại để tạm dừng / chạy tiếp không bị nhảy */
  let left = DURATION, startedAt = 0;
  function restart() { clearTimeout(timer); left = DURATION; if (!paused) run(); }
  function run() { if (reduce) return; startedAt = performance.now(); clearTimeout(timer); timer = setTimeout(() => go(cur + 1), left); }
  function pause() { if (paused) return; paused = true; root.classList.add('is-paused'); clearTimeout(timer); left = Math.max(300, left - (performance.now() - startedAt)); }
  function resume() { if (!paused) return; paused = false; root.classList.remove('is-paused'); run(); }

  $('spot-total').textContent = String(slides.length).padStart(2, '0');
  fill(0); restart();
  root.addEventListener('click', e => {
    const s = e.target.closest('[data-spot]'); if (s) go(cur + Number(s.dataset.spot));
    const q = e.target.closest('[data-qty]:not(#spot-add)');
    if (q) { qty = Math.max(1, Math.min(99, qty + Number(q.dataset.qty))); $('spot-qty').textContent = qty; $('spot-add').dataset.qty = qty; }
  });
  $('spot-next').addEventListener('click', () => go(cur + 1));
  /* tự lướt liên tục; chỉ dừng khi đang thao tác ở cột giá (chọn số lượng, thêm vào giỏ) */
  const buyBox = root.querySelector('.spot-right');
  if (buyBox) { buyBox.addEventListener('mouseenter', pause); buyBox.addEventListener('mouseleave', resume); }
  document.addEventListener('visibilitychange', () => document.hidden ? pause() : resume());
  let sx = null;
  root.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) go(cur + (dx < 0 ? 1 : -1)); sx = null; });
  /* nghiêng thẻ ảnh theo chuột */
  const card = $('spot-card'), media = root.querySelector('.spot-media');
  if (!reduce && window.matchMedia('(hover:hover)').matches) {
    media.addEventListener('mousemove', e => { const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5; card.style.transform = `rotate(-3deg) rotateY(${x * 14}deg) rotateX(${-y * 14}deg) scale(1.02)`; });
    media.addEventListener('mouseleave', () => { card.style.transform = ''; });
  }
})();
