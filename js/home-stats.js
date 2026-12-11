/* WeBuy | Trang chủ: số liệu thật từ dữ liệu sản phẩm + nhóm, đếm tăng dần khi dải số xuất hiện trên màn hình */
(() => {
  'use strict';
  const band = document.querySelector('.num-band');
  if (!band) return;
  // Chế độ demo: sản phẩm từ catalog-data.js, nhóm từ localStorage.
  // Chế độ Supabase (P1-07): dùng window.WeBuyHomeData do js/home.js tạo (search_products + list_open_groups).
  const values = { products: 0, cats: 0, one: 0, save: 0 };
  function compute(products, open) {
    values.products = products.length;
    values.cats = new Set(products.map(p => p.category)).size;
    values.one = open.filter(g => g.missing === 1).length;
    values.save = Math.max(0, ...products.filter(p => p.retail > 0).map(p => Math.round((1 - p.group / p.retail) * 100)));
  }
  const cloud = window.WeBuyHomeData && window.WeBuyHomeData.products ? window.WeBuyHomeData : null;
  if (!cloud) {
    const products = (window.WEBUY_PRODUCTS || []).filter(p => p && p.id);
    let groups = [];
    try { groups = JSON.parse(localStorage.getItem('webuy_demo_v2_groups') || '[]'); } catch { groups = []; }
    const open = groups.map(g => {
      const p = products.find(x => String(x.id) === String(g.productId));
      const count = (Number(g.demoCount) || 0) + (g.members || []).length, need = Number(g.need) || (p && p.minMembers) || 2;
      return { open: p && Date.now() < g.endsAt && count < need, missing: need - count };
    }).filter(g => g.open);
    compute(products, open);
  } else {
    Promise.all([
      cloud.products.then(r => r.items),
      cloud.openGroups().then(r => (r?.items || []).map(it => it.group || {})
        .filter(g => g.status === 'OPEN' && Date.parse(g.endsAt) > Date.now())
        .map(g => ({ missing: (Number(g.capacity) || 0) - (Number(g.occupied) || 0) })).filter(g => g.missing > 0))
    ]).then(([products, open]) => {
      compute(products, open);
      if (band.classList.contains('is-in')) run();
    }).catch(err => console.error('[home-stats]', err));
  }
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = n => new Intl.NumberFormat('vi-VN').format(n);
  function count(el) {
    const to = values[el.dataset.num] || 0, suffix = el.dataset.suffix || '';
    if (reduce) { el.textContent = fmt(to) + suffix; return; }
    const t0 = performance.now(), dur = 1600;
    const step = now => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4); el.textContent = fmt(Math.round(to * e)) + suffix; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  /* Đếm xong giữ số 4 giây rồi đếm lại từ 0; chỉ lặp khi dải số đang hiện trên màn hình và tab đang mở */
  const DUR = 1600, HOLD = 4000;
  let loop = null, visible = false;
  const run = () => band.querySelectorAll('[data-num]').forEach(count);
  const startLoop = () => {
    band.classList.add('is-in'); run();
    clearInterval(loop);
    if (!reduce) loop = setInterval(() => { if (visible && !document.hidden) run(); }, DUR + HOLD);
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([en]) => {
      const was = visible; visible = en.isIntersecting;
      if (visible && !was) startLoop();          // vừa cuộn tới: đếm ngay
      if (!visible) clearInterval(loop);          // cuộn đi: dừng lặp
    }, { threshold: .35 }).observe(band);
  } else { visible = true; startLoop(); }
})();
