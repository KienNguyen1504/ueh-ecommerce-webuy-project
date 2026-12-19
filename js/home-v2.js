/* WeBuy | Trang chủ mới (home-v2.html).
 * - Dữ liệu thật: WEBUY_PRODUCTS (js/catalog-data.js), nhóm và giỏ hàng qua WeBuyAPI ở chế độ Supabase.
 * - Hiệu ứng: hero trượt sản phẩm đổi màu nền, đếm số, hiện dần khi cuộn, thanh tiến độ nhóm, đường nối các bước vẽ theo cuộn,
 *   chữ nền chạy ngang, hero thu nhỏ khi cuộn, thanh mua nhanh nổi, menu mục sáng theo vị trí.
 * - Dùng GSAP + ScrollTrigger nếu tải được; không có mạng hoặc người dùng giảm chuyển động thì vẫn chạy bằng IntersectionObserver/CSS.
 */
(() => {
  'use strict';
  const PREFIX = 'webuy_demo_v2_';
  const get = (k, d) => { try { const v = localStorage.getItem(PREFIX + k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch { /* bộ nhớ đầy */ } };
  const money = n => new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0)) + 'đ';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, r = document) => r.querySelector(s);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const products = (window.WEBUY_PRODUCTS || []).filter(p => p && p.id);
  const CATS = window.WEBUY_CATEGORIES || [];
  const saving = p => p.retail > 0 ? Math.round((1 - p.group / p.retail) * 100) : 0;
  const detail = p => `product-detail.html?id=${encodeURIComponent(p.id)}`;
  document.documentElement.classList.add('hv2-js');

  /* ---------------------------------------------------------- Toast + giỏ hàng (cùng định dạng với app.js) */
  let toastTimer;
  function toast(msg) { const t = $('#hv2-toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600); }
  const api = window.WeBuyAPI;
  const live = api?.mode !== 'mock';
  let serverCount = 0;
  let cartVersion = 0;
  let adding = false;
  let liveGroups = [];
  const login = () => location.assign('login.html?' + new URLSearchParams({ next: 'home-v2.html' }));
  async function refreshCart() {
    const version = ++cartVersion;
    try {
      const cart = await api.auth.getSession() ? await api.cart.get() : { count: 0 };
      if (version === cartVersion) { serverCount = cart.count; paintCart(); }
    } catch { if (version === cartVersion) { serverCount = 0; paintCart(); } }
  }
  function cartCount() { if (live) return serverCount; const c = get('cart', []); return Array.isArray(c) ? c.reduce((s, i) => s + (Number(i.quantity) || 1), 0) : 0; }
  function paintCart() { document.querySelectorAll('[data-hv2-cart]').forEach(el => { const n = cartCount(); el.textContent = n > 99 ? '99+' : n; el.hidden = !n; }); }
  async function addCart(p, qty = 1) {
    if (live) {
      if (adding) return;
      adding = true;
      try {
        if (!api) throw new Error('Không tải được kết nối tới giỏ hàng.');
        if (!await api.auth.getSession()) return login();
        const cart = await api.cart.add(p.id, 'retail', qty);
        ++cartVersion;
        serverCount = cart.count;
        paintCart();
        toast('Đã thêm ' + p.name + ' vào giỏ hàng');
      } catch (error) {
        if (error.status === 401) login();
        else toast(error.message || 'Không thể cập nhật giỏ hàng.');
      } finally { adding = false; }
      return;
    }
    const cart = get('cart', []);
    const list = Array.isArray(cart) ? cart : [];
    const m = list.find(x => x.productId === p.id && x.kind === 'retail' && !x.groupId);
    if (m) m.quantity = Math.min(99, m.quantity + qty);
    else list.push({ productId: p.id, kind: 'retail', groupId: null, quantity: Math.min(99, qty), addedAt: Date.now() });
    put('cart', list); paintCart(); toast(`Đã thêm ${p.name} vào giỏ hàng`);
  }

  /* ---------------------------------------------------------- Nhóm: dùng dữ liệu của site, nếu chưa có thì tạo nhóm mẫu giống app.js */
  const DEMO_REGION = { 1: 'hcm', 2: 'hn', 3: 'hcm', 4: 'dn', 5: 'hcm', 6: 'dna', 7: 'hn', 8: 'dn', 9: 'hn', 10: 'hcm', 11: 'dn', 12: 'hcm', 13: 'hn', 14: 'hcm', 15: 'dn', 16: 'hn', 17: 'hcm', 18: 'hn', 19: 'dna', 20: 'dn', 21: 'hcm', 22: 'hn', 23: 'hcm', 24: 'dn' };
  const REGION_NAME = { hcm: 'TP.HCM', hn: 'Hà Nội', dn: 'Đà Nẵng', dna: 'Đồng Nai', hue: 'Huế', hp: 'Hải Phòng', ct: 'Cần Thơ', all: 'Toàn quốc' };
  const DEMO_HOURS = [18, 12, 20, 9, 16, 14, 17, 11];
  function groups() {
    if (live) return liveGroups;
    let raw = get('groups', null);
    if (!Array.isArray(raw)) {
      raw = products.filter(p => !p.shopId).map((p, i) => ({ id: 'demo-' + p.id, productId: p.id, need: p.minMembers, members: [], demoCount: p.initialMembers || 0,
        endsAt: Date.now() + DEMO_HOURS[i % DEMO_HOURS.length] * 3600000, createdAt: Date.now(), isDemo: true, regionCode: DEMO_REGION[p.id] || 'all' }));
      put('groups', raw);
    }
    return raw.map(g => {
      const p = products.find(x => String(x.id) === String(g.productId)); if (!p) return null;
      const count = (Number(g.demoCount) || 0) + (Array.isArray(g.members) ? g.members.length : 0), need = Number(g.need) || p.minMembers || 2;
      return { ...g, p, count, need, missing: Math.max(0, need - count), open: Date.now() < g.endsAt && count < need };
    }).filter(Boolean);
  }
  const openGroups = () => groups().filter(g => g.open);

  /* ---------------------------------------------------------- HERO */
  const THEME = {
    'Balo & túi ví': { a: '#0f7a50', b: '#063521', acc: '#d9ff4f', pa: '#1f8a4c', pb: '#c8ee5a', l1: 'Đi học, đi làm,', l2: 'nhẹ cả ví.' },
    'Áo thun': { a: '#b8611f', b: '#4f2408', acc: '#ffd9a8', pa: '#c8702b', pb: '#ffcf7a', l1: 'Áo đẹp mặc chung,', l2: 'giá chia đôi.' },
    'Thiết bị gia dụng': { a: '#1f7b84', b: '#0a3539', acc: '#bff5ee', pa: '#24838a', pb: '#9fe8d6', l1: 'Nhà gọn gàng,', l2: 'giá gọn hơn.' },
    'Trang sức': { a: '#76428a', b: '#2b1335', acc: '#f4d6ff', pa: '#7b4a8f', pb: '#e6b8f2', l1: 'Lấp lánh mỗi ngày,', l2: 'rủ bạn cùng đeo.' },
    'Thiết bị điện tử': { a: '#2a4b8c', b: '#0d1a38', acc: '#c3d7ff', pa: '#2f56a0', pb: '#9fc0ff', l1: 'Công nghệ xịn,', l2: 'mua chung mới rẻ.' },
    'Sắc đẹp': { a: '#bd4a72', b: '#561a30', acc: '#ffd3e2', pa: '#c25579', pb: '#ffb8cf', l1: 'Đẹp cùng bạn,', l2: 'giá nhẹ hơn.' }
  };
  const DEFAULT_THEME = THEME['Balo & túi ví'];
  /* Mỗi danh mục lấy một sản phẩm tiết kiệm nhất, xếp theo mức tiết kiệm */
  const slides = (() => {
    const best = {};
    products.forEach(p => { if (!best[p.category] || saving(p) > saving(best[p.category])) best[p.category] = p; });
    return Object.values(best).sort((a, b) => saving(b) - saving(a)).slice(0, 5);
  })();
  let cur = 0, qty = 1, timer = null, paused = false;
  const DURATION = 6500;
  const hero = $('#hv2-hero');

  function setTheme(t) {
    const r = document.documentElement.style;
    r.setProperty('--hero-a', t.a); r.setProperty('--hero-b', t.b); r.setProperty('--hero-accent', t.acc);
    r.setProperty('--page-a', t.pa); r.setProperty('--page-b', t.pb);
  }
  function fillHero(i) {
    const p = slides[i]; if (!p) return;
    const t = THEME[p.category] || DEFAULT_THEME;
    const g = openGroups().filter(x => x.p.id === p.id).sort((a, b) => a.missing - b.missing)[0];
    $('#hv2-idx').textContent = String(i + 1).padStart(2, '0');
    $('#hv2-eyebrow').textContent = `${p.category} · tiết kiệm ${saving(p)}%`;
    $('#hv2-line1').textContent = t.l1; $('#hv2-line2').textContent = t.l2;
    $('#hv2-desc').textContent = `${p.name}. ${p.description || ''}`.trim();
    $('#hv2-buy').href = detail(p); $('#hv2-card').href = detail(p); $('#hv2-card').setAttribute('aria-label', 'Xem ' + p.name);
    $('#hv2-img').src = p.image; $('#hv2-img').alt = p.name;
    $('#hv2-save').textContent = `-${saving(p)}%`;
    countTo($('#hv2-price'), p.group, money);
    $('#hv2-retail').textContent = money(p.retail);
    $('#hv2-group').textContent = g ? `Nhóm ${g.count}/${g.need} · thiếu ${g.missing} người` : `Nhóm từ ${p.minMembers} người`;
    const n = slides[(i + 1) % slides.length];
    $('#hv2-next-img').src = n.image; $('#hv2-next-img').alt = n.name;
    qty = 1; $('#hv2-qty').textContent = '1';
    $('#hv2-dock-img').src = p.image; $('#hv2-dock-name').textContent = p.name; $('#hv2-dock-price').textContent = 'Giá nhóm ' + money(p.group); $('#hv2-dock-buy').href = detail(p);
  }
  function go(i, user) {
    if (!slides.length) return;
    const next = (i + slides.length) % slides.length;
    if (reduce) { cur = next; fillHero(cur); restartBar(); return; }
    hero.classList.add('is-leaving');
    setTimeout(() => {
      cur = next; fillHero(cur);
      hero.classList.remove('is-leaving'); hero.classList.add('is-entering');
      requestAnimationFrame(() => requestAnimationFrame(() => hero.classList.remove('is-entering')));
    }, 420);
    restartBar();
    if (user) schedule();
  }
  function restartBar() { const b = $('#hv2-bar'); b.classList.remove('run'); void b.offsetWidth; if (!reduce && !paused) { b.style.setProperty('--dur', DURATION + 'ms'); b.classList.add('run'); } }
  function schedule() { clearInterval(timer); if (reduce) return; timer = setInterval(() => { if (!paused && !document.hidden) go(cur + 1); }, DURATION); }
  if (slides.length) {
    $('#hv2-total').textContent = String(slides.length).padStart(2, '0');
    fillHero(0); restartBar(); schedule();
    hero.addEventListener('click', e => {
      const s = e.target.closest('[data-slide]'); if (s) go(cur + Number(s.dataset.slide), true);
      const q = e.target.closest('[data-qty]'); if (q) { qty = Math.max(1, Math.min(99, qty + Number(q.dataset.qty))); $('#hv2-qty').textContent = qty; }
    });
    $('#hv2-next').addEventListener('click', () => go(cur + 1, true));
    $('#hv2-add').addEventListener('click', () => addCart(slides[cur], qty));
    $('#hv2-dock-add').addEventListener('click', () => addCart(slides[cur], 1));
    hero.addEventListener('mouseenter', () => { paused = true; $('#hv2-bar').style.animationPlayState = 'paused'; });
    hero.addEventListener('mouseleave', () => { paused = false; $('#hv2-bar').style.animationPlayState = 'running'; });
    hero.addEventListener('focusin', () => { paused = true; });
    hero.addEventListener('focusout', () => { paused = false; });
    /* vuốt trên điện thoại */
    let sx = null;
    hero.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
    hero.addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) go(cur + (dx < 0 ? 1 : -1), true); sx = null; });
    /* nghiêng thẻ ảnh theo chuột */
    const card = $('#hv2-card');
    if (!reduce && window.matchMedia('(hover:hover)').matches) {
      $('.hv2-hero-media').addEventListener('mousemove', e => {
        const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
        card.style.transform = `rotate(-4deg) rotateY(${x * 14}deg) rotateX(${-y * 14}deg)`;
      });
      $('.hv2-hero-media').addEventListener('mouseleave', () => { card.style.transform = ''; });
    }
  }

  /* ---------------------------------------------------------- Đếm số */
  function countTo(el, to, fmt = n => new Intl.NumberFormat('vi-VN').format(n)) {
    const suffix = el.dataset.suffix || '';
    if (reduce) { el.textContent = fmt(to) + suffix; return; }
    const from = Number(el.dataset.val || 0), t0 = performance.now(), dur = 900;
    el.dataset.val = to;
    const step = now => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(Math.round(from + (to - from) * e)) + suffix; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  function fillStats() {
    const og = openGroups();
    $('#st-products').dataset.target = products.length;
    $('#st-groups').dataset.target = og.length;
    $('#st-one').dataset.target = og.filter(g => g.missing === 1).length;
    $('#st-save').dataset.target = Math.max(0, ...products.map(saving));
  }

  /* ---------------------------------------------------------- Sản phẩm */
  let activeCat = 'all';
  function cardHTML(p) {
    const og = openGroups().filter(g => g.p.id === p.id).sort((a, b) => a.missing - b.missing)[0];
    return `<article class="hv2-pcard" data-reveal>
      <a class="hv2-pimg" href="${detail(p)}" aria-label="${esc(p.name)}"><img src="${esc(p.image)}" alt="" loading="lazy">
        ${p.badge ? `<span class="hv2-tag">${esc(p.badge)}</span>` : ''}<span class="hv2-tag orange">-${saving(p)}%</span></a>
      <div class="hv2-pbody">
        <span class="hv2-pcat">${esc(p.category)}</span>
        <h3 class="hv2-pname"><a href="${detail(p)}">${esc(p.name)}</a></h3>
        <div class="hv2-pprice"><b>${money(p.group)}</b><s>${money(p.retail)}</s></div>
        <span class="hv2-pmeta">${og ? `Nhóm ${og.count}/${og.need} · thiếu ${og.missing} người` : `Nhóm từ ${p.minMembers} người`}</span>
        <div class="hv2-pact"><a class="hv2-btn hv2-btn-dark" href="${detail(p)}">Mua chung</a><button type="button" class="hv2-btn hv2-add" data-add="${esc(p.id)}" aria-label="Thêm ${esc(p.name)} vào giỏ">+</button></div>
      </div></article>`;
  }
  function renderChips() {
    const used = CATS.filter(c => products.some(p => p.category === c.name));
    $('#hv2-chips').innerHTML = `<button type="button" class="hv2-chip-btn is-on" data-cat="all">Tất cả</button>` +
      used.map(c => `<button type="button" class="hv2-chip-btn" data-cat="${esc(c.name)}">${esc(c.name)}</button>`).join('');
  }
  function renderGrid() {
    const list = products.filter(p => activeCat === 'all' || p.category === activeCat).sort((a, b) => saving(b) - saving(a)).slice(0, 8);
    $('#hv2-grid').innerHTML = list.map(cardHTML).join('');
    reveal($('#hv2-grid').querySelectorAll('[data-reveal]'), true);
  }
  $('#hv2-chips').addEventListener('click', e => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    activeCat = b.dataset.cat;
    document.querySelectorAll('.hv2-chip-btn').forEach(x => x.classList.toggle('is-on', x === b));
    renderGrid();
  });
  document.addEventListener('click', e => { const b = e.target.closest('[data-add]'); if (!b) return; const p = products.find(x => x.id === b.dataset.add); if (p) addCart(p, 1); });

  /* ---------------------------------------------------------- Nhóm sắp đủ + đếm ngược */
  const left = ms => { if (ms <= 0) return 'Đã hết hạn'; const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000), s = Math.floor(ms % 60000 / 1000); return `Còn ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`; };
  function renderGroups() {
    const list = openGroups().sort((a, b) => a.missing - b.missing || a.endsAt - b.endsAt).slice(0, 4);
    $('#hv2-groups').innerHTML = list.length ? list.map(g => `<article class="hv2-gcard" data-reveal>
        <div class="hv2-gtop"><img src="${esc(g.p.image)}" alt="" loading="lazy"><div><h3>${esc(g.p.name)}</h3><small>📍 ${esc(REGION_NAME[g.regionCode] || 'Toàn quốc')} · giá nhóm ${money(g.p.group)}</small></div></div>
        <div class="hv2-gbar" role="progressbar" aria-valuemin="0" aria-valuemax="${g.need}" aria-valuenow="${g.count}" aria-label="${g.count}/${g.need} thành viên"><span style="--w:${Math.round(g.count / g.need * 100)}%"></span></div>
        <div class="hv2-gmeta"><span>${g.count}/${g.need} thành viên · <b>thiếu ${g.missing}</b></span><span class="hv2-gtime" data-ends="${g.endsAt}">${left(g.endsAt - Date.now())}</span></div>
        <a class="hv2-btn hv2-btn-dark" href="${detail(g.p)}">Vào nhóm</a></article>`).join('')
      : '<p class="hv2-lead">Hiện chưa có nhóm nào đang mở. Hãy là người tạo nhóm đầu tiên!</p>';
  }
  setInterval(() => document.querySelectorAll('[data-ends]').forEach(el => { el.textContent = left(Number(el.dataset.ends) - Date.now()); }), 1000);

  /* ---------------------------------------------------------- Voucher */
  const VOUCHERS = get('vouchers', null) || [
    { code: 'WEBUY10', description: 'Giảm 10% tối đa 30.000đ cho đơn từ 200.000đ', kind: 'percent', value: 10, active: true },
    { code: 'GIAM20K', description: 'Giảm 20.000đ cho đơn từ 150.000đ', kind: 'fixed', value: 20000, active: true },
    { code: 'BANMOI50K', description: 'Khách mới: giảm 50.000đ cho đơn từ 300.000đ', kind: 'fixed', value: 50000, active: true }];
  $('#hv2-vouchers').innerHTML = VOUCHERS.filter(v => v.active !== false).slice(0, 3).map(v => `<article class="hv2-voucher" data-reveal>
      <b>${v.kind === 'percent' ? '-' + v.value + '%' : '-' + Math.round(v.value / 1000) + 'K'}</b><p>${esc(v.description)}</p>
      <div class="hv2-code"><code>${esc(v.code)}</code><button type="button" data-copy="${esc(v.code)}">Sao chép</button></div></article>`).join('');
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]'); if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast(`Đã sao chép mã ${b.dataset.copy}`); } catch { toast(`Mã của bạn: ${b.dataset.copy}`); }
  });

  /* ---------------------------------------------------------- Hiện dần + đếm số + thanh tiến độ khi cuộn */
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(entries => entries.forEach(en => {
    if (!en.isIntersecting) return;
    const el = en.target; io.unobserve(el);
    const delay = Number(el.dataset.delay || 0);
    setTimeout(() => {
      el.classList.add('is-in');
      el.querySelectorAll('[data-target]').forEach(n => countTo(n, Number(n.dataset.target)));
      if (el.matches('[data-target]')) countTo(el, Number(el.dataset.target));
    }, delay);
  }), { rootMargin: '0px 0px -12% 0px' }) : null;
  function reveal(nodes, stagger) {
    [...nodes].forEach((el, i) => { if (stagger) el.dataset.delay = (i % 4) * 90; if (io && !reduce) io.observe(el); else { el.classList.add('is-in'); el.querySelectorAll('[data-target]').forEach(n => countTo(n, Number(n.dataset.target))); } });
  }

  /* ---------------------------------------------------------- Menu mục: sáng theo vị trí + "Đang xem" */
  function sectionNav() {
    const links = [...document.querySelectorAll('.hv2-secnav a')];
    const secs = links.map(a => document.getElementById(a.dataset.sec)).filter(Boolean);
    const label = $('#hv2-now-label');
    const update = () => {
      const y = window.scrollY + window.innerHeight * .35;
      let on = secs[0];
      secs.forEach(s => { if (s.offsetTop <= y) on = s; });
      links.forEach(a => a.classList.toggle('is-active', a.dataset.sec === on.id));
      if (label.textContent !== on.dataset.title) label.textContent = on.dataset.title;
      const act = links.find(a => a.classList.contains('is-active'));
      if (act && act.parentElement.scrollWidth > act.parentElement.clientWidth) act.parentElement.scrollTo({ left: act.offsetLeft - 40, behavior: 'smooth' });
      /* thanh mua nhanh: hiện khi đã qua hero, ẩn ở cuối trang */
      const heroBottom = $('#top').offsetTop + $('#top').offsetHeight;
      const nearEnd = window.scrollY + window.innerHeight > document.body.scrollHeight - 160;
      const dock = $('#hv2-dock'), show = window.scrollY > heroBottom - 120 && !nearEnd;
      dock.classList.toggle('is-on', show); dock.setAttribute('aria-hidden', String(!show));
    };
    let ticking = false;
    window.addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(() => { update(); ticking = false; }); } }, { passive: true });
    update();
  }

  /* ---------------------------------------------------------- Hiệu ứng cuộn GSAP (tùy chọn) */
  function gsapFx() {
    if (reduce || !window.gsap || !window.ScrollTrigger) return false;
    const { gsap, ScrollTrigger } = window;
    gsap.registerPlugin(ScrollTrigger);
    /* hero thu nhỏ + bo góc khi cuộn qua, thẻ ảnh trôi chậm hơn (parallax) */
    gsap.to('#hv2-hero', { scale: .94, borderRadius: 48, ease: 'none', scrollTrigger: { trigger: '#top', start: 'top top', end: 'bottom top', scrub: true } });
    gsap.to('.hv2-hero-media', { yPercent: 18, ease: 'none', scrollTrigger: { trigger: '#top', start: 'top top', end: 'bottom top', scrub: true } });
    /* đường nối 3 bước vẽ dần */
    gsap.to('#hv2-line', { strokeDashoffset: 0, ease: 'none', scrollTrigger: { trigger: '.hv2-steps', start: 'top 85%', end: 'top 35%', scrub: true } });
    /* chữ nền CTA chạy ngang */
    gsap.fromTo('#hv2-marquee', { xPercent: 0 }, { xPercent: -35, ease: 'none', scrollTrigger: { trigger: '.hv2-final', start: 'top bottom', end: 'bottom top', scrub: true } });
    return true;
  }

  /* ---------------------------------------------------------- Khởi chạy */
  async function syncGroups() {
    const first = await api.groups.listOpen({ pageSize: 48 });
    const items = [...first.items];
    for (let page = 2; page <= first.totalPages; page++) {
      const result = await api.groups.listOpen({ pageSize: 48, page });
      items.push(...result.items);
    }
    liveGroups = items.map(item => {
      const g = item.group;
      const p = { ...item.product, image: api.imageUrl(item.product.image, item.product.id) };
      return { id: g.id, p, count: g.occupied, need: g.capacity, missing: g.capacity - g.occupied,
        endsAt: Date.parse(g.endsAt), regionCode: g.regionCode, open: g.status === 'OPEN' };
    });
    fillStats(); renderGroups(); renderGrid();
    const current = slides[cur];
    if (current) {
      const group = openGroups().find(g => g.p.id === current.id);
      $('#hv2-group').textContent = group ? 'Nhóm ' + group.count + '/' + group.need + ' · thiếu ' + group.missing + ' người' : 'Nhóm từ ' + current.minMembers + ' người';
    }
    for (const id of ['st-groups', 'st-one']) {
      const el = document.getElementById(id);
      countTo(el, Number(el.dataset.target));
    }
    reveal(document.querySelectorAll('.hv2-gcard'), true);
  }
  if (live) {
    window.addEventListener('pageshow', refreshCart);
    syncGroups().catch(() => { $('#hv2-groups').textContent = 'Không tải được danh sách nhóm mua.'; });
  }
  fillStats(); renderChips(); renderGrid(); renderGroups(); paintCart(); sectionNav();
  reveal(document.querySelectorAll('[data-reveal]:not(.hv2-pcard)'), false);
  reveal(document.querySelectorAll('.hv2-gcard, .hv2-voucher, .hv2-checkin li, .hv2-step'), true);
  if (!gsapFx()) { const l = $('#hv2-line'); if (l) l.style.strokeDashoffset = 0; }
  window.addEventListener('storage', e => { if (e.key === PREFIX + 'cart') paintCart(); });
})();
