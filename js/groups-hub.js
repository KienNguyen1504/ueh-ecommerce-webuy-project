/* Group Hub (P0-05) + Smart Group Match (P1-01).
 * - Chế độ Supabase: đọc nhóm mở thật qua RPC list_open_groups (cùng nguồn với trang chi tiết).
 * - Chế độ demo: đọc nhóm trong trình duyệt / máy chủ Wi-Fi như trước.
 * Tab "Đang mở" chỉ hiện nhóm còn hạn và còn chỗ; nhóm đã đủ người / hết hạn nằm ở tab "Lịch sử".
 */
(() => {
  'use strict';
  const GROUP_KEY = 'webuy_demo_v2_groups', LOCATION_KEY = 'webuy_demo_v2_location';
  const products = window.WEBUY_PRODUCTS || [];
  const api = window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' && !window.WeBuyLan ? window.WeBuyAPI : null;
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const regions = (window.WeBuyRegions || [{ code: 'all', name: 'Toàn quốc' }]).map(r => [r.code, r.name]);
  const regionName = code => regions.find(r => r[0] === (code || 'all'))?.[1] || 'Toàn quốc';
  const grid = document.getElementById('groups-grid');
  if (!grid) return;

  /* ---------- Chuẩn hóa dữ liệu nhóm về một dạng chung ---------- */
  const myUid = (() => { try { return JSON.parse(localStorage.getItem('webuy_demo_v2_uid')); } catch { return null; } })();
  function readLocalGroups() {
    let raw = [];
    try { raw = JSON.parse(localStorage.getItem(GROUP_KEY)) || []; } catch { raw = []; }
    return raw.map(g => {
      const p = products.find(x => String(x.id) === String(g.productId));
      if (!p) return null;
      const count = (Number(g.demoCount) || 0) + (Array.isArray(g.members) ? g.members.length : 0);
      const need = Number(g.need) || p.minMembers;
      const ended = Date.now() > Number(g.endsAt);
      return {
        id: g.id, product: p, need, count, missing: Math.max(0, need - count),
        endsAt: Number(g.endsAt), regionCode: g.regionCode || 'all',
        state: ended ? 'expired' : count >= need ? 'full' : 'open',
        mine: Array.isArray(g.members) && g.members.includes(myUid), isDemo: !!g.isDemo
      };
    }).filter(Boolean);
  }
  function fromApi(item) {
    const g = item.group, p = item.product || {};
    const local = products.find(x => String(x.id) === String(p.id)) || {};
    // Nhóm còn OPEN trên DB nhưng đã quá hạn (chưa được dọn) thì không hiện như đang mở (P1-07)
    const ended = Date.parse(g.endsAt) <= Date.now();
    const state = g.status === 'OPEN' ? (ended ? 'expired' : g.occupied >= g.capacity ? 'full' : 'open')
      : g.status === 'COMPLETED' || (g.status === 'FULL' && Number(g.confirmedCount) >= g.capacity) ? 'full' : g.status === 'FULL' && !ended ? 'holding' : 'expired';
    return {
      id: g.id, need: g.capacity, count: Number(g.confirmedCount) || 0, missing: Math.max(0, g.capacity - g.occupied),
      endsAt: Date.parse(g.endsAt), regionCode: g.regionCode, state, mine: !!item.myReservation, isDemo: false,
      product: { ...local, id: String(p.id), name: p.name || local.name, image: window.WeBuyAPI.imageUrl(p.image || local.image),
        retail: p.retail ?? local.retail, group: p.group ?? local.group, category: local.category || p.categoryId || '' }
    };
  }

  /* ---------- Smart Group Match: điểm minh bạch, không tự tham gia ---------- */
  const WEIGHTS = { missing: 0.40, time: 0.25, price: 0.20, region: 0.15 };
  function scoreGroups(list, { budget = null, region = 'all', category = 'all' } = {}, now = Date.now()) {
    const candidates = list.filter(g => g.state === 'open' && g.endsAt > now && g.missing > 0
      && (region === 'all' || g.regionCode === region || g.regionCode === 'all')
      && Number(g.product.group) > 0
      && (budget == null || g.product.group <= budget)
      && (category === 'all' || g.product.category === category));
    const savings = g => g.product.retail > 0 ? (g.product.retail - g.product.group) / g.product.retail : 0;
    const maxSave = Math.max(0.0001, ...candidates.map(savings));
    return candidates.map(g => {
      const hoursLeft = (g.endsAt - now) / 3600000;
      const parts = {
        missing: g.need > 1 ? 1 - (g.missing - 1) / (g.need - 1) : 1,           // thiếu 1 người = 1 điểm
        time: Math.min(Math.max(hoursLeft, 0), 24) / 24,                       // còn ≥24 giờ = đủ thời gian rủ bạn
        price: savings(g) / maxSave,                                           // tiết kiệm so với nhóm tốt nhất
        region: region === 'all' ? 1 : g.regionCode === region ? 1 : g.regionCode === 'all' ? 0.5 : 0
      };
      const score = Object.keys(WEIGHTS).reduce((s, k) => s + WEIGHTS[k] * parts[k], 0);
      return { g, parts, score: Math.round(score * 1000) / 10, hoursLeft };
    }).sort((a, b) => b.score - a.score || a.g.endsAt - b.g.endsAt || String(a.g.id).localeCompare(String(b.g.id)));
  }
  window.WeBuySmartMatch = { score: scoreGroups, weights: WEIGHTS };

  /* ---------- Hiển thị ---------- */
  const filters = { category: 'all', region: 'all', one: false, scope: 'open' };
  let latest = [];
  const timeLeft = endsAt => {
    const ms = Math.max(0, endsAt - Date.now());
    if (!ms) return 'Đã hết hạn';
    const h = Math.floor(ms / 3600000), m = Math.floor(ms % 3600000 / 60000);
    return h ? `Còn ${h} giờ ${m} phút` : `Còn ${Math.max(1, m)} phút`;
  };
  const stateLabel = s => s === 'open' ? 'Đang mở' : s === 'full' ? 'Đã đủ người' : s === 'holding' ? 'Đang chờ thanh toán' : 'Đã hết hạn';
  function card(g, extra = '') {
    const p = g.product, href = `product-detail.html?id=${encodeURIComponent(p.id)}&group=${encodeURIComponent(g.id)}`;
    return `<article class="hub-group-card"><a class="hub-group-image" href="${href}"><img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy"><span class="hub-state state-${g.state}">${stateLabel(g.state)}</span></a>
      <div class="hub-card-body"><span class="hub-category">${esc(p.category)}</span><h2><a href="${href}">${esc(p.name)}</a></h2>
      <div class="hub-price"><strong>${money(p.group)}</strong><del>${money(p.retail)}</del></div>
      <div class="hub-progress"><span style="width:${Math.min(100, g.count / Math.max(1, g.need) * 100)}%"></span></div>
      <div class="hub-facts"><span>${g.count}/${g.need} đã thanh toán</span><span>${g.missing ? `Còn ${g.missing} slot` : 'Hết slot trống'}</span></div>
      <div class="hub-facts"><span>📍 ${esc(regionName(g.regionCode))}</span><span>⏱ ${timeLeft(g.endsAt)}</span></div>${extra}
      <div class="hub-cta"><a class="hub-card-action hub-card-action-primary" href="${href}">${g.state === 'open' ? 'Xem & tham gia' : 'Xem nhóm'}</a>
      ${g.state === 'open' ? `<button type="button" class="hub-card-action hub-card-action-share" data-share-group="${esc(g.id)}" data-share-product="${esc(p.id)}" aria-label="Chia sẻ nhóm ${esc(p.name)}">Chia sẻ cho bạn bè</button>` : ''}
      ${g.mine ? `<button class="hub-card-action" type="button" data-chat-group="${esc(g.id)}" data-chat-product="${esc(p.id)}">Chat nhóm</button>` : ''}</div>
      <small class="hub-demo-note">${api ? 'Dữ liệu nhóm từ máy chủ WeBuy' : g.isDemo ? 'Nhóm cộng đồng' : window.WeBuyLan ? 'Nhóm qua Wi-Fi' : 'Nhóm tạo trong trình duyệt này'}</small></div></article>`;
  }
  function bindImages(root) {
    root.querySelectorAll('img').forEach(img => {
      const host = img.closest('.hub-group-image');
      if (host && !img.complete) host.classList.add('is-loading');
      img.addEventListener('load', () => host?.classList.remove('is-loading'), { once: true });
      img.addEventListener('error', () => { host?.classList.remove('is-loading'); img.removeAttribute('src'); host?.classList.add('image-fallback'); }, { once: true });
      if (img.complete && img.naturalWidth > 0) host?.classList.remove('is-loading');
    });
  }
  const applyFilters = list => list
    .filter(g => filters.scope === 'open' ? g.state === 'open' : g.state !== 'open' || g.mine)
    .filter(g => filters.category === 'all' || g.product.category === filters.category)
    .filter(g => api || filters.region === 'all' || g.regionCode === filters.region || g.regionCode === 'all')
    .filter(g => !filters.one || (g.state === 'open' && g.missing === 1))
    .sort((a, b) => filters.scope === 'open' ? a.missing - b.missing || a.endsAt - b.endsAt : b.endsAt - a.endsAt);

  function paint(list) {
    latest = list;
    // Server đã lọc; tab "Đang mở" vẫn bỏ nhóm quá hạn/đủ người mà DB chưa kịp đổi trạng thái
    const shown = api ? list.filter(g => filters.scope !== 'open' || g.state === 'open') : applyFilters(list);
    document.getElementById('groups-count').textContent = `${shown.length} nhóm ${filters.scope === 'open' ? 'đang mở phù hợp' : 'trong lịch sử'}`;
    grid.removeAttribute('aria-busy');
    grid.innerHTML = shown.length ? shown.map(g => card(g)).join('')
      : `<div class="feature-empty hub-empty"><span aria-hidden="true">◎</span><h2>${filters.scope === 'open' ? 'Chưa có nhóm đang mở phù hợp' : 'Chưa có nhóm trong lịch sử'}</h2><p>Thử đổi danh mục hoặc khu vực, hoặc tạo nhóm mới từ trang sản phẩm.</p><button type="button" class="btn btn-primary" id="groups-reset">Xóa bộ lọc</button><a class="btn btn-outline" href="products.html">Tìm sản phẩm</a></div>`;
    bindImages(grid);
  }

  let requestSeq = 0;
  async function render() {
    if (!api) return paint(readLocalGroups());
    const seq = ++requestSeq;
    grid.setAttribute('aria-busy', 'true');
    if (!latest.length) grid.innerHTML = '<div class="hub-skeleton fx-skeleton" aria-hidden="true"></div>'.repeat(3);
    try {
      const cat = (window.WEBUY_CATEGORIES || []).find(c => c.name === filters.category);
      const res = await api.groups.listOpen({ region: filters.region, category: cat ? cat.name : null, needsOne: filters.one,
        scope: filters.scope === 'open' ? 'open' : 'mine', pageSize: 48 });
      if (seq !== requestSeq) return;
      paint(res.items.map(fromApi));
    } catch (err) {
      if (seq !== requestSeq) return;
      grid.removeAttribute('aria-busy');
      grid.innerHTML = `<div class="feature-empty hub-empty" role="alert"><h2>Chưa tải được nhóm mua</h2><p>${esc(window.WeBuyAPI.ui.errorMessage(err))}</p><button type="button" class="btn btn-primary" id="groups-retry">Thử lại</button></div>`;
    }
  }

  /* ---------- Smart Match UI ---------- */
  const matchForm = document.getElementById('smart-match-form');
  const matchOut = document.getElementById('smart-match-result');
  let matchRevision = 0;
  async function runMatch(e) {
    e?.preventDefault();
    const ticket = ++matchRevision;
    const raw = matchForm.elements.budget.value.trim();
    if (raw && !/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(raw)) {
      matchOut.textContent = 'Nhập ngân sách bằng số nguyên dương (VD 300.000).';
      return;
    }
    const budgetRaw = raw.replace(/\D/g, '');
    if (raw && (!Number.isSafeInteger(+budgetRaw) || +budgetRaw <= 0)) {
      matchOut.textContent = 'Ngân sách không hợp lệ.';
      return;
    }
    const opts = {
      budget: budgetRaw ? Number(budgetRaw) : null,
      region: matchForm.querySelector('[name=region]').value,
      category: matchForm.querySelector('[name=category]').value
    };
    let pool = api ? [] : readLocalGroups();
    if (api) {
      try {
        matchOut.textContent = 'Đang tìm nhóm…';
        for (let page = 1; ; page++) {
          const res = await api.groups.listOpen({ region: opts.region, pageSize: 48, page,
            category: opts.category === 'all' ? null : opts.category });
          if (ticket !== matchRevision) return;
          pool.push(...res.items.map(fromApi));
          if (page >= (res.totalPages || 1)) break;
        }
        // RPC filters by category name, but returns category IDs.
        opts.category = 'all';
      } catch (err) { if (ticket !== matchRevision) return; matchOut.innerHTML = `<p role="alert">${esc(window.WeBuyAPI.ui.errorMessage(err))}</p>`; return; }
    }
    const ranked = scoreGroups(pool, opts).slice(0, 3);
    const pct = v => Math.round(v * 100);
    matchOut.innerHTML = ranked.length
      ? `<p class="smart-match-summary">Tìm thấy <strong>${ranked.length}</strong> nhóm phù hợp nhất${ranked.length < 3 ? ' (chỉ có bấy nhiêu nhóm đạt điều kiện)' : ''}. Hệ thống chỉ gợi ý, bạn tự chọn có tham gia hay không.</p>
         <div class="hub-grid smart-match-grid">${ranked.map((r, i) => card(r.g, `<div class="smart-match-why"><strong>#${i + 1} · ${r.score} điểm</strong>
           <span title="40%">Thiếu ít người: ${pct(r.parts.missing)}%</span><span title="25%">Thời gian còn lại: ${pct(r.parts.time)}%</span>
           <span title="20%">Mức tiết kiệm: ${pct(r.parts.price)}%</span><span title="15%">Khu vực: ${pct(r.parts.region)}%</span>
           ${r.g.missing === 1 ? '<em class="smart-match-tag">Chỉ thiếu 1 người</em>' : ''}${r.hoursLeft < 2 ? '<em class="smart-match-tag is-warn">Sắp hết hạn</em>' : ''}</div>`)).join('')}</div>`
      : '<p class="smart-match-summary">Không có nhóm đang mở nào đạt điều kiện (còn hạn, còn chỗ, giá trong ngân sách). Hãy tăng ngân sách hoặc đổi danh mục.</p>';
    bindImages(matchOut);
  }

  /* ---------- Bộ lọc ---------- */
  const cat = document.getElementById('groups-category');
  const regionSelect = document.getElementById('groups-region');
  (window.WEBUY_CATEGORIES || []).forEach(c => {
    cat.append(new Option(c.name, c.name));
    matchForm?.querySelector('[name=category]').append(new Option(c.name, c.name));
  });
  regions.filter(([v]) => v !== 'all').forEach(([v, l]) => {
    regionSelect.append(new Option(l, v));
    matchForm?.querySelector('[name=region]').append(new Option(l, v));
  });
  cat.addEventListener('change', () => { filters.category = cat.value; render(); });
  regionSelect.addEventListener('change', e => { filters.region = e.target.value; render(); });
  document.getElementById('groups-one').addEventListener('change', e => { filters.one = e.target.checked; render(); });
  document.querySelectorAll('[data-groups-scope]').forEach(btn => btn.addEventListener('click', () => {
    filters.scope = btn.dataset.groupsScope;
    document.querySelectorAll('[data-groups-scope]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    latest = [];
    render();
  }));
  grid.addEventListener('click', e => {
    if (e.target.closest('#groups-retry')) render();
    if (e.target.closest('#groups-reset')) {
      Object.assign(filters, { category: 'all', region: 'all', one: false });
      cat.value = 'all'; regionSelect.value = 'all'; document.getElementById('groups-one').checked = false;
      render();
    }
  });
  matchForm?.addEventListener('submit', runMatch);

  function syncRegion() {
    filters.region = 'all';
    regionSelect.value = filters.region;
    if (matchForm) matchForm.querySelector('[name=region]').value = filters.region;
    render();
  }
  document.addEventListener('webuy:location', syncRegion);
  document.addEventListener('webuy:groups', render);
  window.addEventListener('storage', e => {
    if (e.key === GROUP_KEY) render();
    if (e.key === LOCATION_KEY) syncRegion();
  });
  // Cloud: làm mới mỗi 15 giây khi tab đang hiển thị để thấy occupancy mới của người khác
  if (api) {
    setInterval(() => { if (document.visibilityState === 'visible') render(); }, 15000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render(); });
  }
  syncRegion();
})();
