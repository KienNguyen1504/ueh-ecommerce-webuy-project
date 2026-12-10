/* WeBuy | Trang chủ: 3 bước mua chung dạng ảnh trượt ngang.
 * - Rê chuột lướt qua khung ảnh: chuột ở 1/3 trái → bước 1, giữa → bước 2, phải → bước 3 (chuyển ngay, không cần bấm).
 * - Rê lên / bấm nút bước bên dưới cũng chuyển. Điện thoại: vuốt ngang.
 * - Khi không rê chuột, tự chuyển mỗi 5 giây; thanh nhỏ dưới nút bước cho biết thời gian còn lại.
 */
(() => {
  'use strict';
  const root = document.getElementById('hw');
  if (!root) return;
  const slides = [...root.querySelectorAll('.hw-slide')];
  const tabs = [...root.querySelectorAll('.hw-tab, .hw-dot')];
  const AUTO = 5000;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let cur = 0, timer = null, paused = false, inView = false;

  function show(i) {
    i = (i + slides.length) % slides.length;
    if (i === cur && slides[i].classList.contains('is-active')) return;
    cur = i;
    root.style.setProperty('--i', i);
    slides.forEach((s, k) => {
      s.classList.toggle('is-active', k === i);
      s.classList.toggle('is-prev', k < i);
      s.classList.toggle('is-next', k > i);
      s.setAttribute('aria-hidden', String(k !== i));
    });
    tabs.forEach((t, k) => { t.classList.toggle('is-active', k === i); t.classList.toggle('is-done', k < i); t.setAttribute('aria-selected', String(k === i)); });
    root.style.setProperty('--hw-fill', (i / (slides.length - 1)).toFixed(3));
    bar();
  }
  function bar() {
    tabs.forEach(t => t.querySelector('.hw-tab-bar i')?.classList.remove('run'));
    const b = tabs[cur]?.querySelector('.hw-tab-bar i');
    if (b && !reduce) { void b.offsetWidth; root.style.setProperty('--auto', AUTO + 'ms'); b.classList.add('run'); }
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (reduce || paused || !inView) return;
    timer = setTimeout(() => show(cur + 1), AUTO);
  }
  function pause() { paused = true; root.classList.add('is-paused'); clearTimeout(timer); }
  function resume() { paused = false; root.classList.remove('is-paused'); bar(); }

  /* lướt chuột: vùng trái / giữa / phải */
  root.querySelectorAll('[data-hw-zone]').forEach(z => z.addEventListener('pointerenter', () => show(Number(z.dataset.hwZone))));
  root.querySelectorAll('[data-hw-zone]').forEach(z => z.addEventListener('click', () => show(Number(z.dataset.hwZone))));
  tabs.forEach(t => {
    t.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(Number(t.dataset.hwGo)); });
    t.addEventListener('click', () => show(Number(t.dataset.hwGo)));
    t.addEventListener('focus', () => show(Number(t.dataset.hwGo)));
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight') { show(cur + 1); tabs[cur]?.focus(); }
    if (e.key === 'ArrowLeft') { show(cur - 1); tabs[cur]?.focus(); }
  });
  root.addEventListener('mouseenter', pause);
  root.addEventListener('mouseleave', resume);
  /* vuốt trên điện thoại */
  let sx = null;
  root.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 40) show(cur + (dx < 0 ? 1 : -1)); sx = null; });
  /* chỉ tự chạy khi khối đang hiện trên màn hình */
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([en]) => { inView = en.isIntersecting; inView ? bar() : clearTimeout(timer); }, { threshold: .35 }).observe(root);
  } else { inView = true; }
  slides.forEach((s, k) => { s.classList.toggle('is-next', k > 0); s.setAttribute('aria-hidden', String(k !== 0)); });
  bar();
})();
