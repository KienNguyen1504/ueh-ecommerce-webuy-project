/* WeBuy — Dải danh mục cong 3D trôi ngang (trang chủ).
 * - Nhân đôi danh sách thẻ để vòng cung chạy vòng lặp liền mạch.
 * - Tự trôi chậm sang trái; rê chuột vào dải thì dừng.
 * - Kéo chuột / vuốt / lăn ngang để lướt; nút ‹ › để nhảy 1 thẻ.
 * - Mỗi khung hình đặt --o (vị trí trên vòng cung) cho từng thẻ, css/home-cats.css lo phần 3D.
 * Điện thoại (≤760px): giữ dải cuộn ngang phẳng, không chạy script này.
 */
(() => {
  'use strict';
  const grid = document.getElementById('home-cat-grid');
  const stage = grid && grid.closest('.cat-arc-stage');
  if (!grid || !stage) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const mobile = window.matchMedia('(max-width: 760px)');

  let items = [], n = 0, pos = 0, vel = 0, target = null, hover = false, drag = null, raf = 0, last = 0, moved = 0;
  const SPEED = 0.22;            // thẻ / giây khi tự trôi
  const VISIBLE = 3.6;           // số thẻ hiện mỗi bên tính từ giữa

  function setup() {
    const base = [...grid.children].filter(li => !li.dataset.clone);
    if (base.length < 3) return false;
    // nhân bản để có đủ thẻ cho cả vòng
    grid.querySelectorAll('[data-clone]').forEach(li => li.remove());
    base.forEach(li => {
      const c = li.cloneNode(true);
      c.dataset.clone = '1'; c.setAttribute('aria-hidden', 'true');
      c.querySelectorAll('a').forEach(a => a.tabIndex = -1);
      grid.appendChild(c);
    });
    items = [...grid.children]; n = items.length;
    stage.classList.add('is-slider');
    return true;
  }

  const wrap = v => ((v % n) + n) % n;
  function render() {
    for (let i = 0; i < n; i++) {
      let o = wrap(i - pos);
      if (o > n / 2) o -= n;
      const li = items[i], a = Math.abs(o);
      li.style.setProperty('--o', o.toFixed(3));
      li.style.opacity = a > VISIBLE ? 0 : a > VISIBLE - 0.8 ? ((VISIBLE - a) / 0.8).toFixed(3) : 1;
      li.style.visibility = a > VISIBLE + 0.2 ? 'hidden' : '';
      li.style.zIndex = String(100 - Math.round(a * 10));
    }
  }

  function tick(t) {
    const dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
    if (drag) { /* vị trí do con trỏ quyết định */ }
    else if (target !== null) {
      const d = target - pos; pos += d * Math.min(1, dt * 9);
      if (Math.abs(d) < 0.002) { pos = target; target = null; }
    } else if (Math.abs(vel) > 0.01) {          // quán tính sau khi thả tay
      pos += vel * dt; vel *= Math.pow(0.04, dt);
    } else if (!hover && !reduce && !document.hidden) {
      pos += SPEED * dt;
    }
    render();
    raf = requestAnimationFrame(tick);
  }

  function start() {
    if (raf || mobile.matches) return;
    if (!items.length && !setup()) return;
    stage.classList.add('is-slider'); last = 0;
    raf = requestAnimationFrame(tick);
  }
  function stop() {
    cancelAnimationFrame(raf); raf = 0;
    stage.classList.remove('is-slider');
    items.forEach(li => { li.style.removeProperty('--o'); li.style.opacity = ''; li.style.visibility = ''; li.style.zIndex = ''; });
    grid.querySelectorAll('[data-clone]').forEach(li => li.remove());
    items = []; n = 0; drag = target = null; moved = vel = 0;
    stage.classList.remove("is-dragging");
  }

  /* kéo / vuốt */
  const pxPerCard = () => (parseFloat(getComputedStyle(stage).getPropertyValue('--card-w')) || 184) + 24;
  stage.addEventListener('pointerdown', e => {
    if (!raf || e.button !== 0) return;
    drag = { x: e.clientX, p: pos, t: performance.now(), lx: e.clientX }; moved = 0; vel = 0; target = null;
  });
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x; moved = Math.max(moved, Math.abs(dx));
    if (moved <= 6) return;
    if (e.buttons && !stage.hasPointerCapture(e.pointerId)) stage.setPointerCapture(e.pointerId);
    stage.classList.add('is-dragging');
    pos = drag.p - dx / pxPerCard();
    const now = performance.now(), dtm = Math.max(1, now - drag.t);
    vel = -((e.clientX - drag.lx) / pxPerCard()) / (dtm / 1000);
    drag.t = now; drag.lx = e.clientX;
  });
  window.addEventListener('pointerup', () => {
    if (!drag) return;
    drag = null; stage.classList.remove('is-dragging');
    vel = Math.max(-6, Math.min(6, vel));
  });
  window.addEventListener('pointercancel', () => {
    drag = null; vel = moved = 0; stage.classList.remove('is-dragging');
  });
  // kéo xong thì không mở link
  stage.addEventListener('click', e => { if (moved > 6) { e.preventDefault(); e.stopPropagation(); moved = 0; } }, true);
  stage.addEventListener('dragstart', e => e.preventDefault());

  /* lăn ngang (touchpad) */
  stage.addEventListener('wheel', e => {
    if (!raf || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault(); target = null; vel = 0; pos += e.deltaX / pxPerCard();
  }, { passive: false });

  stage.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') hover = true; });
  stage.addEventListener('pointerleave', () => { hover = false; });
  stage.addEventListener('focusin', () => { hover = true; });
  stage.addEventListener('focusout', () => { hover = false; });

  /* nút ‹ › */
  stage.parentElement.querySelectorAll('[data-cat-go]').forEach(b => b.addEventListener('click', () => {
    if (!raf) return;
    vel = 0; target = Math.round((target ?? pos)) + Number(b.dataset.catGo);
  }));

  /* chờ js/home.js vẽ xong danh mục */
  const ready = () => grid.querySelectorAll('.cat-arc-card').length >= 3;
  const boot = () => { if (ready()) start(); };
  grid.addEventListener('webuy:categories', () => { stop(); boot(); });
  boot();
  mobile.addEventListener('change', () => { if (mobile.matches) stop(); else boot(); });
})();
