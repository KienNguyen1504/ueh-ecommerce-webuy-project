/* WeBuy — Trang chủ, khối "Vì sao yên tâm": ảnh nền trôi nhẹ ngược hướng con trỏ (parallax). */
(() => {
  'use strict';
  const box = document.querySelector('.trust2-hero');
  const img = box && box.querySelector('.trust2-photo img');
  if (!img || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !window.matchMedia('(hover: hover)').matches) return;
  box.addEventListener('pointermove', e => {
    const r = box.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
    img.style.setProperty('--tx', (-x * 22).toFixed(1) + 'px');
    img.style.setProperty('--ty', (-y * 14).toFixed(1) + 'px');
  });
  box.addEventListener('pointerleave', () => { img.style.removeProperty('--tx'); img.style.removeProperty('--ty'); });
})();
