/* WeBuy | Hiệu ứng ảnh sản phẩm dùng chung:
 * 1) Ảnh hiện dần (mờ → rõ, trồi lên) khi cuộn tới, lần lượt theo hàng.
 * 2) Rê chuột: ảnh trôi nhẹ + xoay nhẹ theo con trỏ (biến đổi 2D để ảnh luôn nét), quầng sáng đi theo chuột.
 * Áp dụng cả cho thẻ được vẽ thêm sau (lọc, trượt, tải dữ liệu) nhờ MutationObserver. */
(() => {
  'use strict';
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MEDIA = '.product-photo,.fp-media,.near-photo,.related-image,.hub-group-image';
  const IMG = MEDIA.split(',').map(s => s + ' img').join(',');

  /* 1. hiện dần khi cuộn tới */
  const io = !reduce && 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    let k = 0;
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      const img = en.target; io.unobserve(img);
      const show = () => setTimeout(() => { img.classList.add('wb-img-in'); img.classList.remove('wb-img-wait'); }, (k++ % 6) * 70);
      img.complete ? show() : img.addEventListener('load', show, { once: true });
      img.addEventListener('error', show, { once: true });
    });
  }, { rootMargin: '0px 0px -6% 0px' }) : null;
  function prepare(root) {
    if (!io) return;
    root.querySelectorAll(IMG).forEach(img => {
      if (img.dataset.wbMotion) return;
      img.dataset.wbMotion = '1';
      const r = img.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0 && img.complete) return; // đang hiện sẵn thì để nguyên, tránh nháy
      img.classList.add('wb-img-wait'); io.observe(img);
    });
  }
  prepare(document);
  new MutationObserver(muts => { if (muts.some(m => m.addedNodes.length)) prepare(document); })
    .observe(document.body, { childList: true, subtree: true });

  /* 2. nghiêng theo chuột + quầng sáng đi theo chuột */
  if (reduce || !window.matchMedia('(hover:hover)').matches) return;
  let raf = 0;
  document.addEventListener('pointermove', e => {
    const box = e.target.closest && e.target.closest(MEDIA);
    if (!box) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      box.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
      box.style.setProperty('--my', (y * 100).toFixed(1) + '%');
      box.style.setProperty('--tx', ((x - .5) * 14).toFixed(1) + 'px');
      box.style.setProperty('--ty', ((y - .5) * 10).toFixed(1) + 'px');
      box.style.setProperty('--rz', ((x - .5) * 4).toFixed(2) + 'deg');
    });
  }, { passive: true });
  document.addEventListener('pointerout', e => {
    const box = e.target.closest && e.target.closest(MEDIA);
    if (box && !box.contains(e.relatedTarget)) { ['--tx', '--ty', '--rz'].forEach(v => box.style.removeProperty(v)); }
  });
})();
