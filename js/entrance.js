/* WeBuy interactive story entrance - every scene requires visitor input. */
(() => {
  'use strict';
  const intro = document.getElementById('wb-intro');
  if (!intro) return;
  const isOpen = () => intro.hasAttribute('open');
  const stages = [...intro.querySelectorAll('[data-wi-stage]')];
  const dots = [...intro.querySelectorAll('.wi-dots span')];
  const back = intro.querySelector('[data-wi-back]');
  const counter = intro.querySelector('#wi-count');
  const selected = intro.querySelector('#wi-selected');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  let stage = 0;
  let moving = false;
  let lastInput = 0;
  const KEY = 'webuy:story-intro:20261219';
  const isDirectLink = location.hash || new URLSearchParams(location.search).has('skipIntro');

  function render(next) {
    const target = Math.max(0, Math.min(stages.length - 1, next));
    if (target === stage && stages[stage] && !moving) return;
    moving = true;
    stage = target;
    stages.forEach((panel, i) => {
      panel.hidden = i !== stage;
      panel.classList.toggle('is-active', i === stage);
    });
    dots.forEach((dot, i) => dot.classList.toggle('is-active', i <= stage));
    counter.textContent = String(stage + 1).padStart(2, '0');
    back.disabled = stage === 0;
    intro.dataset.step = String(stage);
    window.setTimeout(() => { moving = false; }, reduce.matches ? 30 : 430);
  }

  function exit() {
    try { sessionStorage.setItem(KEY, 'seen'); } catch {}
    if (!isOpen()) return;
    intro.removeAttribute('open');
    document.documentElement.classList.remove('wi-story-open');
    document.body.classList.remove('wi-story-open');
    document.body.style.overflow = '';
    document.dispatchEvent(new Event('webuy:intro-done'));
  }

  intro.querySelectorAll('[data-wi-exit]').forEach(btn => btn.addEventListener('click', exit));
  intro.querySelectorAll('[data-wi-next]').forEach(btn => btn.addEventListener('click', () => render(stage + 1)));
  intro.querySelectorAll('[data-wi-pick]').forEach(btn => btn.addEventListener('click', () => {
    selected.textContent = btn.dataset.wiPick || 'món yêu thích';
    render(2);
  }));
  back.addEventListener('click', () => render(stage - 1));
  intro.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); exit(); }
  });

  // Scrolling and swiping are also supported, but never auto-advance.
  intro.addEventListener('wheel', e => {
    if (!isOpen() || Math.abs(e.deltaY) < 6) return;
    e.preventDefault();
    if (e.target.closest('.wi-picks')) return;
    const now = Date.now();
    if (now - lastInput < 850 || moving) return;
    lastInput = now;
    if (e.deltaY > 0 && stage !== 1 && stage < 3) render(stage + 1);
    else if (e.deltaY < 0) render(stage - 1);
  }, { passive: false });
  let touchY = null;
  intro.addEventListener('touchstart', e => {
    if (e.touches.length === 1) touchY = e.touches[0].clientY;
  }, { passive: true });
  intro.addEventListener('touchend', e => {
    if (touchY === null || e.changedTouches.length !== 1) return;
    const diff = touchY - e.changedTouches[0].clientY;
    touchY = null;
    const now = Date.now();
    if (Math.abs(diff) < 65 || now - lastInput < 700 || moving) return;
    lastInput = now;
    if (diff > 0 && stage !== 1 && stage < 3) render(stage + 1);
    else if (diff < 0) render(stage - 1);
  }, { passive: true });
  intro.addEventListener('keydown', e => {
    if (e.target.matches('button') && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); render(stage - 1); }
    else if ((e.key === 'ArrowRight' || e.key === 'ArrowDown') && stage !== 1) { e.preventDefault(); render(stage + 1); }
  });

  function open() {
    if (isOpen()) return;
    stage = -1;
    render(0);
    intro.setAttribute('open', '');
    document.documentElement.classList.add('wi-story-open');
    document.body.classList.add('wi-story-open');
    document.body.style.overflow = 'hidden';
    intro.querySelector('.wi-skip')?.focus({ preventScroll: true });
  }
  // Only on a fresh visit to the homepage in this tab; direct links never get blocked.
  let seen = false;
  try { seen = sessionStorage.getItem(KEY) === 'seen'; } catch {}
  if (!seen && !isDirectLink) open();

  // Replay is optional, and does not disrupt the shopping or auth flows.
  const replay = document.querySelector('#wb-replay');
  if (replay) replay.addEventListener('click', open);
})();