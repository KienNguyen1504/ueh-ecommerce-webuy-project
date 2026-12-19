/* WeBuy — Trang chủ (chỉ index.html). Vanilla JS, đọc cùng nguồn dữ liệu js/catalog-data.js.
 *  1. Hero 3D: cảnh nghiêng theo con trỏ + dao động nhẹ khi rảnh; dừng khi ra khỏi màn hình/tab ẩn.
 *  2. Danh mục: sinh từ WEBUY_CATEGORIES, có số sản phẩm mỗi danh mục.
 *  3. Nhóm sắp đủ người: lấy nhóm mẫu gần đủ nhất (đọc trạng thái nhóm app.js lưu trong trình duyệt).
 *  4. Sản phẩm nổi bật: carousel kéo/vuốt.
 *  5. Hiệu ứng cuộn 3D: cập nhật --p (0→1) và --sp (parallax) cho [data-scroll3d]; tắt khi giảm chuyển động.
 * Tải sau catalog-data.js và app.js để đọc nhóm và khu vực đã khởi tạo.
 */
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Chế độ Supabase (P1-07): thay bằng danh sách sản phẩm đang bán trên DB khi tải xong.
  let products = window.WEBUY_PRODUCTS || [];
  const categories = window.WEBUY_CATEGORIES || [];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const api = window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' && !window.WeBuyLan ? window.WeBuyAPI : null;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const motionScale = () => reduceMotion.matches ? 0 : (window.innerWidth < 768 ? 0.45 : 1);
  const detailURL = p => `product-detail.html?id=${encodeURIComponent(String(p.id))}`;
  const { productCard, toolsHTML } = window.WeBuyCard;

  /* ---------- Dots dùng chung cho carousel ---------- */
  function buildDots(box, count, labelPrefix, onPick) {
    if (!box) return [];
    box.innerHTML = '';
    return Array.from({ length: count }, (_, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'car-dot';
      b.setAttribute('aria-label', `${labelPrefix} ${k + 1}`);
      b.addEventListener('click', () => onPick(k));
      box.appendChild(b);
      return b;
    });
  }
  const markDots = (dots, active) => dots.forEach((d, k) => {
    d.classList.toggle('is-active', k === active);
    if (k === active) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current');
  });

  /* ---------- 1. Hero 3D ---------- */
  function initHero3D() {
    const hero = document.querySelector('[data-hero]');
    const stage = hero?.querySelector('.scene-stage');
    if (!hero || !stage) return;
    let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0, inView = true, pointer = false;
    const t0 = performance.now();

    const tick = now => {
      raf = 0;
      const m = motionScale();
      if (!m) { stage.style.transform = ''; return; }
      let gx = tx, gy = ty;
      if (!pointer) {                       // vòng lặp tinh tế khi không có con trỏ (và trên cảm ứng)
        const t = (now - t0) / 1000;
        gx = Math.sin(t * 0.45) * 0.22;
        gy = Math.cos(t * 0.38) * 0.14;
      }
      cx += (gx - cx) * 0.07;
      cy += (gy - cy) * 0.07;
      stage.style.transform = `rotateX(${(-cy * 18 * m).toFixed(2)}deg) rotateY(${(cx * 26 * m).toFixed(2)}deg)`;
      hero.style.setProperty('--lx', (55 + cx * 70).toFixed(1) + '%');
      hero.style.setProperty('--ly', (32 + cy * 60).toFixed(1) + '%');
      // lớp người mua trượt nhẹ ngược con trỏ (tăng cảm giác chiều sâu)
      hero.style.setProperty('--px', (-cx * 36 * m).toFixed(1) + 'px');
      hero.style.setProperty('--py', (-cy * 26 * m).toFixed(1) + 'px');
      if (inView && !document.hidden) raf = requestAnimationFrame(tick);
    };
    const start = () => { if (!raf && inView && !document.hidden && motionScale()) raf = requestAnimationFrame(tick); };

    hero.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch') return;
      const r = hero.getBoundingClientRect();
      tx = clamp((e.clientX - r.left) / r.width - 0.5, -0.5, 0.5);
      ty = clamp((e.clientY - r.top) / r.height - 0.5, -0.5, 0.5);
      pointer = true;
      start();
    }, { passive: true });
    hero.addEventListener('pointerleave', () => { pointer = false; });
    document.addEventListener('visibilitychange', start);
    reduceMotion.addEventListener?.('change', () => { stage.style.transform = ''; start(); });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => {
        inView = e.isIntersecting;
        hero.classList.toggle('is-paused', !inView);   // dừng mọi animation CSS khi hero khuất
        start();
      }, { threshold: 0.05 }).observe(hero);
    }
    start();
  }

  /* ---------- Số liệu nhanh ở hero ---------- */
  function fillStats() {
    const set = (k, v) => { const el = document.querySelector(`[data-stat="${k}"]`); if (el) el.textContent = v; };
    set('products', products.length);
    set('categories', categories.length || new Set(products.map(p => p.category)).size);
    const offs = products.filter(p => p.retail > 0 && p.group < p.retail).map(p => 1 - p.group / p.retail);
    if (offs.length) set('saving', '-' + Math.round(offs.reduce((a, b) => a + b, 0) / offs.length * 100) + '%');
  }

  /* ---------- 2. Danh mục ---------- */
  function renderCategories() {
    const grid = document.getElementById('home-cat-grid');
    if (!grid || !categories.length) return;
    const count = name => products.filter(p => p.category === name).length;
    // Keep the introduction and focused links in place when live counts arrive.
    const existing = grid.querySelectorAll('[data-category-count]');
    if (existing.length) {
      existing.forEach(el => { el.textContent = count(el.dataset.categoryCount) + ' sản phẩm'; });
    } else {
      grid.insertAdjacentHTML('beforeend', categories.map(c => `
        <li><a class="cat-arc-card department" href="products.html?category=${encodeURIComponent(c.id)}#tat-ca-danh-muc">
          <span class="department-art">
            <img src="images/categories/${encodeURIComponent(c.id)}.webp" alt="" width="640" height="640" loading="lazy" decoding="async" data-fallback="${esc(c.image)}" onerror="this.onerror=null;this.src=this.dataset.fallback">
            <span aria-hidden="true" class="department-open"><svg viewBox="0 0 24 24"><path d="M5 19 19 5M6 5h13v13"/></svg></span>
          </span>
          <b>${esc(c.name)}</b>
          <small data-category-count="${esc(c.name)}">${count(c.name)} sản phẩm</small>
        </a></li>`).join(''));
    }
    grid.dispatchEvent(new Event('webuy:categories'));
    if (grid.dataset.carousel) return;
    grid.dataset.carousel = 'on';
    const row = document.createElement('li');
    row.className = 'dept-window';
    const track = document.createElement('ul');
    track.className = 'dept-track';
    track.innerHTML = `<li><a class="department" href="products.html#tat-ca-danh-muc">
      <span class="department-art dept-all" aria-hidden="true"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3">
      <rect x="5" y="5" width="15" height="15" rx="4"/><rect x="28" y="5" width="15" height="15" rx="4"/>
      <rect x="5" y="28" width="15" height="15" rx="4"/><rect x="28" y="28" width="15" height="15" rx="4"/></svg></span>
      <b>Tất cả danh mục</b><small>Xem mọi sản phẩm</small></a></li>`;
    track.append(...grid.querySelectorAll(':scope > li:not(.cat-intro)'));
    row.append(track);
    grid.append(row);
    const cards = Array.from(track.children);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'dept-pause';
    grid.querySelector('.cat-intro').append(toggle);
    let paused = reduceMotion.matches, hovering = false, touching = false, visible = true;
    let position = 0, frame = 0, last = 0, step, depth, width;
    const n = cards.length;
    // Mỗi thẻ đi theo cùng một cung, chỉ quay về đầu khi đã khuất mép.
    function paint() {
      cards.forEach((el,i) => {
        const d = ((i-position+n*1.5)%n)-n/2;
        const edge = Math.min(1,Math.abs(d*step)/(width*.52 || 1));
        const scale = 1 - .42*Math.pow(edge,1.4);
        el.style.transform = 'translate3d(calc(-50% + '+d*step+'px),'+(depth*edge*edge)+'px,0) scale('+scale+')';
      });
    }
    function measure() {
      width = row.clientWidth;
      step = width / (width<570 ? 2.85 : width<900 ? 4.2 : 5.8);
      depth = Math.min(width*.12,90);
      track.style.setProperty('--size',Math.round(step*.98)+'px');
      paint();
    }
    function move(now) {
      if(last) position = (position+Math.min(64,now-last)/3400)%n;
      last=now;
      paint();
      frame=requestAnimationFrame(move);
    }
    function sync() {
      toggle.textContent=paused?'Tiếp tục xoay':'Tạm dừng';
      const stop=paused || hovering || touching || document.hidden || !visible || row.matches(':focus-within');
      if(stop){cancelAnimationFrame(frame);frame=last=0}
      else if(!frame) frame=requestAnimationFrame(move);
    }
    toggle.onclick=()=>{paused=!paused;sync()};
    row.onpointermove=e=>{
      if(e.pointerType!=='mouse') return;
      const over=!!e.target.closest('.department');
      if(over!==hovering){hovering=over;sync()}
    };
    row.onpointerover=row.onpointermove;
    row.onpointerleave=()=>{hovering=false;sync()};
    row.addEventListener('focusin',e=>{
      if(e.target.matches(':focus-visible')){
        position=cards.indexOf(e.target.closest('li'));
        paint();
      }
      sync();
    });
    row.addEventListener('focusout',()=>requestAnimationFrame(sync));
    let startX, startPosition;
    row.addEventListener('touchstart',e=>{
      touching=true;startX=e.touches[0].clientX;startPosition=position;sync();
    },{passive:true});
    row.addEventListener('touchmove',e=>{
      if(!touching || !step) return;
      position=((startPosition+(startX-e.touches[0].clientX)/step)%n+n)%n;
      paint();
    },{passive:true});
    row.ontouchend=row.ontouchcancel=()=>{touching=false;sync()};
    document.addEventListener('visibilitychange',sync);
    reduceMotion.addEventListener('change',()=>{paused=reduceMotion.matches;sync()});
    new ResizeObserver(measure).observe(row);
    new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()}).observe(row);
    measure();
    sync();
  }

  /* ---------- 3. Nhóm sắp đủ người ----------
   * Chế độ Supabase (BUG-07): đọc nhóm đang mở từ RPC list_open_groups, cùng nguồn với Group Hub
   * (groups.html), nên số người trong nhóm khớp nhau. Chế độ demo/LAN: đọc localStorage như trước. */
  function readGroups() {
    try {
      const v = JSON.parse(localStorage.getItem('webuy_demo_v2_groups') || 'null');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  }
  const currentRegion = () => { try { return JSON.parse(localStorage.getItem('webuy_demo_v2_location') || '{}').code || 'all'; } catch { return 'all'; } };
  const hoursLeft = ends => {
    if (!ends) return '';
    const h = Math.ceil((ends - Date.now()) / 3600000);
    return h > 0 ? `Còn khoảng ${h} giờ` : 'Đã hết hạn';
  };
  function localRows(region) {
    return readGroups().filter(g => region === 'all' || g.regionCode === region).map(g => {
      const p = products.find(product => String(product.id) === String(g.productId));
      const need = Number(g.need);
      const count = (Number(g.demoCount) || 0) + (g.members || []).length;
      return { p, id: g.id, region: g.regionCode, need, count, left: need - count, ends: Number(g.endsAt) };
    });
  }
  // Giống fromApi() trong js/groups-hub.js: giá/ảnh lấy từ server, thiếu thì dùng catalog cục bộ.
  function cloudRow(item) {
    const g = item.group || {}, sp = item.product || {};
    const local = products.find(x => String(x.id) === String(sp.id ?? g.productId)) || {};
    const p = { ...local, id: String(sp.id ?? g.productId), name: sp.name || local.name,
      image: api.imageUrl(sp.image || local.image), retail: sp.retail ?? local.retail, group: sp.group ?? local.group,
      category: local.category || sp.category || sp.categoryId || '', minMembers: sp.minMembers ?? local.minMembers };
    const need = Number(g.capacity) || 0, count = Number(g.confirmedCount) || 0;
    return { p, id: g.id, region: g.regionCode, need, count, left: Math.max(0, need - (Number(g.occupied) || 0)), ends: Date.parse(g.endsAt), status: g.status };
  }
  // Cùng một nhóm cho cả thẻ trên banner, giá và tiến độ.
  function paintOffer(row) {
    const layers = document.querySelectorAll('[data-live-offer]');
    layers.forEach(el => { el.hidden = !row; });
    if (!row) return;
    const { p, count, need, left, region } = row;
    const area = window.WeBuyRegions?.find(r => r.code === region)?.name;
    const set = (selector, text) => {
      const el = document.querySelector(`[data-live-offer] ${selector}`);
      if (el) el.textContent = text;
    };
    const photo = document.querySelector('[data-live-offer] .mini-top img');
    if (photo) photo.src = p.image;
    set('.mini-top b', p.name);
    set('.mini-top small', ['Nhóm đang mở', area].filter(Boolean).join(' · '));
    set('.mini-avatars span', `${count}/${need} thành viên`);
    set('.ticket-members b', `${count}/${need} thành viên`);
    set('.ticket-members em', `· Còn ${left} người`);
    set('.mini-price em', `Còn ${left} người`);
    const track = document.querySelector('[data-live-offer] .mini-track span');
    if (track) track.style.width = `${100 * count / need}%`;
    const compact = n => n % 1000 === 0 ? `${n / 1000}k` : money(n);
    const saving = p.retail - p.group;
    set('strong', money(p.group));
    set('.mini-price s', money(p.retail));
    set('.ticket-price s', money(p.retail));
    set('.price-chip b', compact(p.group));
    set('.price-chip s', compact(p.retail));
    set('.price-chip em', `Tiết kiệm ${compact(saving)}`);
    set('.tag-svg text', `-${Math.round(100 * saving / p.retail)}%`);
    const tag = document.querySelector('.saving-tag b');
    if (tag) tag.textContent = money(saving);
    document.querySelectorAll('.saving-tag, .l-tag-a, .l-tag-b').forEach(el => { el.hidden = !(saving > 0); });
  }
  let nearSeq = 0;
  async function initNearGroups() {
    // DigiMar 17/12: Bảng tin vẽ ở js/home-bulletin.js từ cùng danh sách nhóm đang mở
    function updateBulletin(rows) {
      window.WeBuyBulletinRows = rows;
      document.dispatchEvent(new CustomEvent('webuy:bulletin', { detail: rows }));
    }
    const box = document.getElementById('near-groups');
    if (!box && !document.querySelector('[data-board-hero]')) return;
    const region = 'all';
    const seq = ++nearSeq;
    let source;
    if (api) {
      box?.setAttribute('aria-busy', 'true');
      try {
        const res = await api.groups.listOpen({ region, scope: 'open', pageSize: 48 });
        source = (res?.items || []).map(cloudRow).filter(r => r.status === 'OPEN');
      } catch (err) {
        if (seq !== nearSeq) return;
        box?.removeAttribute('aria-busy');
        paintOffer(null);
        updateBulletin(null);
        if (!box) return;
        box.innerHTML = `<li class="near-empty" role="alert">Chưa tải được nhóm mua: ${esc(api.ui.errorMessage(err))} <a class="section-link-light" href="groups.html">Mở Group Hub →</a></li>`;
        return;
      }
      if (seq !== nearSeq) return;
      box?.removeAttribute('aria-busy');
    } else {
      source = localRows(region);
    }
    const open = source.filter(r => r.p && r.p.name && r.need > 0 && r.left > 0 && r.ends > Date.now())
      .sort((a, b) => a.left - b.left || b.count / b.need - a.count / a.need || a.p.group - b.p.group);
    paintOffer(open.find(r => String(r.p.id) === '1') || open[0]);
    updateBulletin(open);
    if (!box) return;
    const rows = open.slice(0, 4);

    if (!rows.length) {
      box.innerHTML = '<li class="near-empty">Hiện chưa có nhóm nào sắp đủ người. <a class="section-link-light" href="products.html">Xem sản phẩm để tạo nhóm mới →</a></li>';
      return;
    }
    box.innerHTML = rows.map((r, i) => {
      const p = r.p, name = esc(p.name);
      const people = Array.from({ length: Math.min(r.need,5) }, (_, k) => `<i class="${k < r.count ? '' : 'is-empty'}"></i>`).join('');
      return `
      <li class="near-slot" style="--i:${i};--ring-off:${(1 - r.count / r.need).toFixed(3)}">
        <article class="near-card fx-tilt" data-product-ref="${esc(p.id)}">
          <a class="near-photo fx-skeleton" href="${detailURL(p)}" aria-label="Xem ${name}" draggable="false"><img src="${esc(p.image)}" alt="Ảnh minh họa ${name}" width="320" height="240" loading="lazy" decoding="async" draggable="false"></a>
          <span class="near-badge">Còn ${r.left} slot</span>
          <div class="near-ring" role="img" aria-label="Đã có ${r.count} trên ${r.need} thành viên">
            <svg viewBox="0 0 44 44" aria-hidden="true"><circle class="ring-bg" cx="22" cy="22" r="18"></circle><circle class="ring-fg" cx="22" cy="22" r="18" pathLength="1"></circle></svg>
            <b>${r.count}/${r.need}</b>
          </div>
          ${toolsHTML(p)}
          <div class="near-body">
            <p class="near-cat">${esc(p.category)}</p>
            <h3><a href="${detailURL(p)}">${name}</a></h3>
            <div class="near-price"><strong>${money(p.group)}</strong><s>${money(p.retail)}</s></div>
            <div class="near-people" aria-hidden="true">${people}<span>Đã thanh toán <b>${r.count}/${r.need}</b></span></div>
            <time class="near-remaining" datetime="${new Date(r.ends).toISOString()}">${esc(hoursLeft(r.ends))}</time>
            <div class="near-foot">
              <a class="near-detail fx-press" href="${detailURL(p)}" aria-label="Xem chi tiết ${name}">Xem chi tiết</a>
              <a class="near-cta fx-press fx-icon" href="${detailURL(p)}&group=${encodeURIComponent(r.id)}#group-${encodeURIComponent(r.id)}" aria-label="Vào nhóm mua ${name}">Vào nhóm <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"></path></svg></a>
            </div>
          </div>
        </article>
      </li>`;
    }).join('');

    // vòng tiến độ chạy khi thẻ hiện ra
    const slots = box.querySelectorAll('.near-slot');
    if (reduceMotion.matches || !('IntersectionObserver' in window)) { slots.forEach(s => s.classList.add('is-in')); return; }
    const io = new IntersectionObserver(es => es.forEach(e => {
      if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); }
    }), { threshold: 0.3 });
    slots.forEach(s => io.observe(s));
  }

  /* ---------- 4. Sản phẩm nổi bật ---------- */
  const FEATURED_BADGES = ['Nổi bật', 'Đề xuất', 'Được yêu thích', 'Được quan tâm'];
  const featuredList = () => {
    const featured = products.filter(p => FEATURED_BADGES.includes(p.badge));
    return (featured.length >= 5 ? featured : products).slice(0, 12);
  };
  function initProducts(root) {
    const viewport = root.querySelector('.fp-viewport');
    const track = root.querySelector('.fp-track');
    if (!viewport || !track || !products.length) return;
    track.querySelectorAll('.fp-card, .fp-skeleton-card').forEach(el => el.remove());
    track.insertAdjacentHTML('beforeend', featuredList().map(productCard).join(''));
    const cards = Array.from(track.querySelectorAll('.fp-card'));
    const prev = root.querySelector('.car-prev');
    const next = root.querySelector('.car-next');
    const dotsBox = root.querySelector('[data-dots]');
    let dots = [];
    let step = 1, raf = 0;

    const measure = () => {
      const first = cards[0];
      if (!first) return;
      const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
      step = first.getBoundingClientRect().width + gap;
      const max = viewport.scrollWidth - viewport.clientWidth;
      const count = max <= 2 ? 1 : Math.round(max / step) + 1;
      if (dots.length !== count) dots = buildDots(dotsBox, count, 'Xem nhóm sản phẩm', k => viewport.scrollTo({ left: k * step, behavior: reduceMotion.matches ? 'auto' : 'smooth' }));
      if (dotsBox) dotsBox.hidden = count <= 1;
      update();
    };
    const update = () => {
      const max = viewport.scrollWidth - viewport.clientWidth;
      const left = viewport.scrollLeft;
      markDots(dots, clamp(Math.round(left / step), 0, dots.length - 1));
      if (prev) prev.disabled = left <= 2;
      if (next) next.disabled = left >= max - 2;
    };
    viewport.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(update); }, { passive: true });
    window.addEventListener('resize', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(measure); });

    const pageBy = dir => {
      const visible = Math.max(1, Math.floor(viewport.clientWidth / step));
      viewport.scrollBy({ left: dir * step * Math.max(1, visible - 1), behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    };
    prev?.addEventListener('click', () => pageBy(-1));
    next?.addEventListener('click', () => pageBy(1));

    // Kéo bằng chuột (cảm ứng đã cuộn tự nhiên); không kéo khi bấm vào nút
    let down = false, startX = 0, startLeft = 0, dragged = false;
    viewport.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('button')) return;
      down = true; dragged = false; startX = e.clientX; startLeft = viewport.scrollLeft;
    });
    viewport.addEventListener('pointermove', e => {
      if (!down) return;
      const dx = e.clientX - startX;
      if (!dragged && Math.abs(dx) < 6) return;
      if (!dragged) { dragged = true; viewport.classList.add('is-dragging'); try { viewport.setPointerCapture(e.pointerId); } catch (_) { /* bỏ qua */ } }
      viewport.scrollLeft = startLeft - dx;
    });
    const release = () => {
      if (!down) return;
      down = false;
      if (dragged) {
        viewport.classList.remove('is-dragging');
        viewport.scrollTo({ left: clamp(Math.round(viewport.scrollLeft / step), 0, dots.length - 1) * step, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
        setTimeout(() => { dragged = false; }, 0);
      }
    };
    viewport.addEventListener('pointerup', release);
    viewport.addEventListener('pointercancel', release);
    viewport.addEventListener('click', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); } }, true);
    viewport.addEventListener('dragstart', e => e.preventDefault());

    measure();
    window.addEventListener('load', measure, { once: true });
  }

  /* ---------- 5. Hiệu ứng cuộn 3D (parallax + xếp lớp) ---------- */
  function initScroll3D() {
    const sections = Array.from(document.querySelectorAll('[data-scroll3d]'));
    if (!sections.length) return;
    const visible = new Set();
    let raf = 0;
    const update = () => {
      raf = 0;
      const vh = window.innerHeight || 1;
      visible.forEach(sec => {
        const r = sec.getBoundingClientRect();
        // p = 0 khi mép trên section vừa chạm đáy màn hình, = 1 khi lên tới ~45% chiều cao màn hình
        const p = clamp((vh - r.top) / (vh * 0.55), 0, 1);
        const sp = clamp((r.top + r.height / 2 - vh / 2) / vh, -1, 1);
        sec.style.setProperty('--p', p.toFixed(3));
        sec.style.setProperty('--sp', sp.toFixed(3));
        // đánh dấu nút trên đường nối 3 bước
        sec.querySelectorAll('.steps-node').forEach((node, k) => node.classList.toggle('is-active', p >= 0.35 + k * 0.3));
      });
    };
    const request = () => { if (!raf) raf = requestAnimationFrame(update); };
    const settle = () => sections.forEach(sec => {
      sec.style.setProperty('--p', '1'); sec.style.setProperty('--sp', '0');
      sec.querySelectorAll('.steps-node').forEach(n => n.classList.add('is-active'));
    });
    if (reduceMotion.matches || !('IntersectionObserver' in window)) { settle(); return; }
    sections.forEach(sec => sec.style.setProperty('--p', '0'));
    const io = new IntersectionObserver(es => {
      es.forEach(e => { if (e.isIntersecting) visible.add(e.target); else visible.delete(e.target); });
      request();
    }, { rootMargin: '10% 0px 10% 0px' });
    sections.forEach(s => io.observe(s));
    window.addEventListener('scroll', () => { if (visible.size) request(); }, { passive: true });
    window.addEventListener('resize', request);
    reduceMotion.addEventListener?.('change', () => { if (reduceMotion.matches) settle(); else request(); });

    // rê chuột / focus vào thẻ bước nào thì sáng nút tương ứng trên đường nối
    document.querySelectorAll('.step-card[data-step]').forEach(card => {
      const node = document.querySelector(`.steps-node[data-node="${card.dataset.step}"]`);
      if (!node) return;
      const on = () => node.classList.add('is-hover');
      const off = () => node.classList.remove('is-hover');
      card.addEventListener('pointerenter', on); card.addEventListener('pointerleave', off);
      card.addEventListener('focus', on); card.addEventListener('blur', off);
    });
  }

  /* ---------- 6. Scroll reveal nhẹ ---------- */
  function initReveal() {
    const targets = document.querySelectorAll('.reveal');
    if (!targets.length) return;
    if (reduceMotion.matches || !('IntersectionObserver' in window)) { targets.forEach(t => t.classList.add('is-in')); return; }
    const io = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); }
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    targets.forEach(t => io.observe(t));
  }

  /* ---------- Dữ liệu cloud cho trang chủ (P1-07) ----------
   * Sản phẩm nổi bật, số liệu và số SP mỗi danh mục lấy từ search_products (chỉ SP published),
   * giá/ảnh/nhãn theo DB. Nhóm sắp đủ người lấy từ list_open_groups (xem initNearGroups).
   * js/home-stats.js dùng chung kết quả qua window.WeBuyHomeData. */
  const cloudProducts = api
    ? api.products.search({ sort: 'newest', page: 1, pageSize: 48 }).then(res => {
        const items = (res?.items || []).filter(p => p && p.id != null && (!p.status || p.status === 'published')).map(p => {
          const local = (window.WEBUY_PRODUCTS || []).find(x => String(x.id) === String(p.id)) || {};
          return { ...local, ...p, id: String(p.id), image: api.imageUrl(p.image || local.image), category: p.category || local.category };
        });
        return { items, total: Number(res?.total) || items.length };
      })
    : null;
  window.WeBuyHomeData = {
    products: cloudProducts,
    openGroups: api ? () => api.groups.listOpen({ scope: 'open', pageSize: 48 }) : null
  };
  const carousels = document.querySelectorAll('[data-carousel="products"]');
  fillStats();
  renderCategories();
  if (cloudProducts) {
    carousels.forEach(root => {
      const track = root.querySelector('.fp-track');
      if (track) { track.setAttribute('aria-busy', 'true'); track.insertAdjacentHTML('beforeend', '<div class="fp-card fp-skeleton-card fx-skeleton" aria-hidden="true"></div>'.repeat(4)); }
    });
    cloudProducts.then(({ items }) => {
      products = items;
      fillStats();
      renderCategories();
      carousels.forEach(root => { root.querySelector('.fp-track')?.removeAttribute('aria-busy'); initProducts(root); });
    }).catch(err => {
      // Không tải được: dùng catalog mẫu để trang không trống, kèm thông báo
      console.error('[home] search_products:', err);
      carousels.forEach(root => {
        const track = root.querySelector('.fp-track');
        track?.removeAttribute('aria-busy');
        initProducts(root);
        root.insertAdjacentHTML('afterbegin', `<p class="near-empty" role="status">Chưa tải được dữ liệu mới nhất: ${esc(api.ui.errorMessage(err))}</p>`);
      });
    });
  } else {
    carousels.forEach(initProducts);
  }
  void initNearGroups();
  document.addEventListener('webuy:location', () => { paintOffer(null); void initNearGroups(); });
  document.addEventListener('webuy:groups', initNearGroups);
  window.addEventListener('pageshow', e => { if (e.persisted) void initNearGroups(); });
  if (api) {
    // Nhóm thay đổi theo người tham gia / hết hạn: tải lại định kỳ và khi quay lại tab
    setInterval(() => { if (!document.hidden) void initNearGroups(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void initNearGroups(); });
  }
  document.addEventListener('webuy:lan-state',initNearGroups);
  window.addEventListener('storage',e => { if (['webuy_demo_v2_location','webuy_demo_v2_groups'].includes(e.key)) initNearGroups(); });
  initHero3D();
  initScroll3D();
  initReveal();
})();
