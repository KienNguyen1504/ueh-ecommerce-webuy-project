/* WeBuy interactive prototype — browser-only state, no API or payment gateway. */
(() => {
  'use strict';
  const products = window.WEBUY_PRODUCTS || [];
  const lan = window.WeBuyLan;
  const liveCommerce = window.WeBuyLiveCommerce;
  const storagePrefix = 'webuy_demo_v2_';
  /* Danh mục lấy từ cùng nguồn dữ liệu (js/catalog-data.js); dự phòng 4 danh mục cũ nếu thiếu. */
  const CATEGORY_LIST = Array.isArray(window.WEBUY_CATEGORIES) && window.WEBUY_CATEGORIES.length
    ? window.WEBUY_CATEGORIES
    : [{id:'balo',name:'Balo & túi ví'},{id:'ao-thun',name:'Áo thun'},{id:'gia-dung',name:'Thiết bị gia dụng'},{id:'trang-suc',name:'Trang sức'}];
  const CATEGORIES = { 'all':'Tất cả', ...Object.fromEntries(CATEGORY_LIST.map(c => [c.id, c.name])) };
  const safe = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = (n) => new Intl.NumberFormat('vi-VN').format(n || 0) + 'đ';
  const get = (key, fallback) => { try { const val = localStorage.getItem(storagePrefix + key); return val ? JSON.parse(val) : fallback; } catch { return fallback; } };
  const put = (key, value) => { try { localStorage.setItem(storagePrefix + key, JSON.stringify(value)); } catch { console.warn('WeBuy demo: không thể lưu dữ liệu trên trình duyệt hiện tại.'); } };
  // A pending order can be replayed after a reload. All writes are absolute values.
  function finishOrderWrite() {
    const change = get('pendingOrder', null);
    if (!change) return;
    const orders = get('orders', []);
    const index = orders.findIndex(o => o.id === change.order.id);
    if (index < 0) orders.push(change.order);
    else orders[index] = change.order;
    localStorage.setItem(storagePrefix + 'orders', JSON.stringify(orders));
    if (change.cart) localStorage.setItem(storagePrefix + 'cart', JSON.stringify(change.cart));
    if (change.wallet) localStorage.setItem(storagePrefix + 'rewards', JSON.stringify(change.wallet));
    localStorage.removeItem(storagePrefix + 'pendingOrder');
  }
  function writeOrder(order, remaining, wallet) {
    localStorage.setItem(storagePrefix + 'pendingOrder', JSON.stringify({order, cart:remaining, wallet}));
    finishOrderWrite();
    window.WeBuyRewards?.sync();
  }
  async function withOrderLock(action) {
    try {
      const run = () => { finishOrderWrite(); action(); };
      if (navigator.locks) await navigator.locks.request('webuy-demo-orders', run);
      else run();
    } catch {
      flash('Chưa thể hoàn tất thao tác. Hãy kiểm tra dung lượng trình duyệt rồi thử lại.', 'error');
    }
  }
  finishOrderWrite();
  const uid = (() => { let id = get('uid',null); if(!id) { id='u-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,8);put('uid',id); } return id; })();
  const product = id => products.find(x => x.id === String(id));
  const page = location.pathname.split('/').pop() || 'index.html';
  let toastTimer;
  const flash = (message, type='ok') => {
    const el=document.getElementById('app-toast');if(!el)return;
    el.textContent=message;el.className='app-toast show '+(type==='error'?'is-error':'');
    clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3600);
  };
  const DEMO_GROUP_REGION = {
    '1': 'hcm', '2': 'hn', '3': 'hcm', '4': 'dn',
    '5': 'hcm', '6': 'dna', '7': 'hn', '8': 'dn',
    '9': 'hn', '10': 'hcm', '11': 'dn', '12': 'hcm', '13': 'hn', '14': 'hcm', '15': 'dn', '16': 'hn',
    '17': 'hcm', '18': 'hn', '19': 'dna', '20': 'dn', '21': 'hcm', '22': 'hn', '23': 'hcm', '24': 'dn'
  };

  const DEMO_HOURS = [18,12,20,9,16,14,17,11];
  const seedGroup = (p,i) => ({id:'demo-'+p.id,productId:p.id,need:p.minMembers,members:[],demoCount:p.initialMembers||0,endsAt:Date.now()+DEMO_HOURS[i%DEMO_HOURS.length]*3600000,createdAt:Date.now(),isDemo:true,regionCode:DEMO_GROUP_REGION[p.id] || 'all'});
  const seedGroups = () => products.filter(p => !p.shopId).map(seedGroup);
  let groups = get('groups', null);
  if(!Array.isArray(groups)){groups=seedGroups();put('groups',groups);}
  else if (!lan) {
    /* Trình duyệt đã lưu nhóm mẫu của 8 sản phẩm cũ: bổ sung nhóm mẫu cho sản phẩm mới, giữ nguyên nhóm cũ. */
    let added = false;
    products.forEach((p,i) => { if(!p.shopId && !groups.some(g => g.id === 'demo-'+p.id)){ groups.push(seedGroup(p,i)); added = true; } });
    groups.forEach(g => {
      if (g.isDemo && !g.regionCode) { g.regionCode = DEMO_GROUP_REGION[g.productId] || 'all'; added = true; }
    });
    if(added) put('groups', groups);
  }
  const saveGroups = () => { put('groups',groups); document.dispatchEvent(new Event('webuy:groups')); };

  /* =========================================================
     QUẢN LÝ ĐỊA ĐIỂM KHU VỰC (DANH SÁCH CHÍNH XÁC THEO YÊU CẦU)
     ========================================================= */
  const FEATURED_CITIES = [
    {
      code: 'hcm',
      name: 'TP.HCM',
      art: `<img src="images/TP.HCM.jpeg" alt="TP.HCM">`
    },
    {
      code: 'hn',
      name: 'TP. Hà Nội',
      art: `<img src="images/ha-noi.jpg" alt="TP. Hà Nội">`
    },
    {
      code: 'dn',
      name: 'Đà Nẵng',
      art: `<img src="images/da-nang.jpg" alt="Đà Nẵng">`
    }
  ];

  const LOCATIONS = [
    { code: 'all', name: 'Toàn quốc', note: '' },
    { code: 'tq', name: 'Tuyên Quang', note: '(sáp nhập Hà Giang – Tuyên Quang)' },
    { code: 'lc', name: 'Lào Cai', note: '(sáp nhập Yên Bái – Lào Cai)' },
    { code: 'tn', name: 'Thái Nguyên', note: '(sáp nhập Bắc Kạn – Thái Nguyên)' },
    { code: 'pt', name: 'Phú Thọ', note: '(sáp nhập Vĩnh Phúc – Hòa Bình – Phú Thọ)' },
    { code: 'bn', name: 'Bắc Ninh', note: '(sáp nhập Bắc Giang – Bắc Ninh)' },
    { code: 'hy', name: 'Hưng Yên', note: '(sáp nhập Thái Bình – Hưng Yên)' },
    { code: 'hp', name: 'Hải Phòng', note: '(sáp nhập Hải Dương – Hải Phòng)' },
    { code: 'nb', name: 'Ninh Bình', note: '(sáp nhập Hà Nam – Nam Định – Ninh Bình)' },
    { code: 'qt', name: 'Quảng Trị', note: '(sáp nhập Quảng Bình – Quảng Trị)' },
    { code: 'dn', name: 'Đà Nẵng', note: '(sáp nhập Quảng Nam – Đà Nẵng)' },
    { code: 'qng', name: 'Quảng Ngãi', note: '(sáp nhập Kon Tum – Quảng Ngãi)' },
    { code: 'gl', name: 'Gia Lai', note: '(sáp nhập Bình Định – Gia Lai)' },
    { code: 'kh', name: 'Khánh Hòa', note: '(sáp nhập Ninh Thuận – Khánh Hòa)' },
    { code: 'db', name: 'Điện Biên', note: '' },
    { code: 'hn', name: 'TP. Hà Nội', note: '' },
    { code: 'ht', name: 'Hà Tĩnh', note: '' },
    { code: 'ls', name: 'Lạng Sơn', note: '' },
    { code: 'lch', name: 'Lai Châu', note: '' },
    { code: 'na', name: 'Nghệ An', note: '' },
    { code: 'qn', name: 'Quảng Ninh', note: '' },
    { code: 'sl', name: 'Sơn La', note: '' },
    { code: 'th', name: 'Thanh Hóa', note: '' },
    { code: 'cb', name: 'Cao Bằng', note: '' },
    { code: 'hue', name: 'TP. Huế', note: '' },
    { code: 'ld', name: 'Lâm Đồng', note: '(sáp nhập Đắk Nông – Bình Thuận – Lâm Đồng)' },
    { code: 'dl', name: 'Đắk Lắk', note: '(sáp nhập Phú Yên – Đắk Lắk)' },
    { code: 'hcm', name: 'TP.HCM', note: '(sáp nhập Bà Rịa – Vũng Tàu – Bình Dương – TP.HCM)' },
    { code: 'dna', name: 'Đồng Nai', note: '(sáp nhập Bình Phước – Đồng Nai)' },
    { code: 'tni', name: 'Tây Ninh', note: '(sáp nhập Long An – Tây Ninh)' },
    { code: 'ct', name: 'Cần Thơ', note: '(sáp nhập Sóc Trăng – Hậu Giang – Cần Thơ)' },
    { code: 'vl', name: 'Vĩnh Long', note: '(sáp nhập Bến Tre – Trà Vinh – Vĩnh Long)' },
    { code: 'dt', name: 'Đồng Tháp', note: '(sáp nhập Tiền Giang – Đồng Tháp)' },
    { code: 'cm', name: 'Cà Mau', note: '(sáp nhập Bạc Liêu – Cà Mau)' },
    { code: 'ag', name: 'An Giang', note: '(sáp nhập Kiên Giang – An Giang)' }
  ];

  const getCurrentLocation = () => {
    const saved = get('location', null);
    if (saved && saved.code) {
      return LOCATIONS.find(l => l.code === saved.code) || LOCATIONS[0];
    }
    return LOCATIONS[0];
  };

  window.WeBuyRegions = LOCATIONS;
  let currentLocation = getCurrentLocation();

  const updateLocationUI = () => {
    currentLocation = getCurrentLocation();
    document.querySelectorAll('[data-location-label]').forEach(el => {
      el.textContent = currentLocation.name;
    });
  };

  const injectHeaderLocationBtn = () => {
    const actions = document.querySelector('.header-actions');
    if (!actions || actions.querySelector('[data-open-location]')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'header-location-btn';
    btn.setAttribute('data-open-location', '');
    btn.setAttribute('aria-label', 'Chọn khu vực mua chung');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10z"/><circle cx="12" cy="11" r="2.2"/></svg>
      <span class="loc-label" data-location-label>${safe(currentLocation.name)}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true" style="width:14px;height:14px"><path d="M6 9l6 6 6-6"/></svg>
    `;
    actions.insertBefore(btn, actions.firstChild);
  };

  const openLocationModal = () => {
    // Never open another overlay over the interactive WeBuy story.
    const story = document.getElementById('wb-intro');
    if (story?.hasAttribute('open')) {
      document.addEventListener('webuy:intro-done', () => window.setTimeout(openLocationModal, 600), { once: true });
      return;
    }
    let selectedCode = currentLocation.code;

    const renderListItems = (keyword = '') => {
      const q = normalizeSearchText(keyword);
      const filtered = LOCATIONS.filter(l =>
        normalizeSearchText(l.name).includes(q) ||
        normalizeSearchText(l.note || '').includes(q)
      );
      if (!filtered.length) return `<div class="loc-empty">Không tìm thấy tỉnh/thành phù hợp với "${safe(keyword)}".</div>`;
      return filtered.map(l => `
        <button type="button" class="loc-list-item ${l.code === selectedCode ? 'is-selected' : ''}" data-pick-loc="${safe(l.code)}">
          <span>${safe(l.name)}${l.note ? `<span class="loc-list-sub">${safe(l.note)}</span>` : ''}</span>
          <span class="loc-radio" aria-hidden="true"></span>
        </button>
      `).join('');
    };

    showDialog(`
      <div class="loc-modal">
        <div class="loc-modal-header">
          <h2>Chọn khu vực mua chung của bạn</h2>
          <p>Giúp WeBuy gợi ý các nhóm mua gần bạn</p>
        </div>

        <div class="loc-featured-grid">
          ${FEATURED_CITIES.map(c => `
            <button type="button" class="loc-city-card ${c.code === selectedCode ? 'is-selected' : ''}" data-pick-loc="${safe(c.code)}">
              <span class="loc-radio" aria-hidden="true"></span>
              <div class="loc-city-thumb">${c.art}</div>
              <span class="loc-city-name">${safe(c.name)}</span>
            </button>
          `).join('')}
        </div>

        <div class="loc-search-box">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input type="search" id="loc-search-input" placeholder="Tìm tỉnh/thành phố hoặc khu vực..." autocomplete="off">
        </div>

        <div class="loc-list-scroll" id="loc-list-container">
          ${renderListItems('')}
        </div>

        <button type="button" class="loc-confirm-btn" id="loc-confirm-btn">Xác nhận khu vực</button>
      </div>
    `);

    const root = document.getElementById('app-dialog-root');
    const modal = root?.querySelector('.app-modal');
    if (modal) modal.style.padding = '0';

    const syncSelectionUI = () => {
      root?.querySelectorAll('[data-pick-loc]').forEach(el => {
        el.classList.toggle('is-selected', el.dataset.pickLoc === selectedCode);
      });
    };

    modal?.addEventListener('click', ev => {
      const pickBtn = ev.target.closest('[data-pick-loc]');
      if (pickBtn) {
        selectedCode = pickBtn.dataset.pickLoc;
        syncSelectionUI();
        return;
      }
      if (ev.target.id === 'loc-confirm-btn') {
        const picked = LOCATIONS.find(l => l.code === selectedCode) || LOCATIONS[0];
        put('location', { code: picked.code, name: picked.name });
        updateLocationUI();
        document.dispatchEvent(new Event('webuy:location'));
        closeDialog();
        flash(`Đã cập nhật khu vực: ${picked.name}`);
        renderCatalog();
        renderDetail();
        renderCart();
        renderCheckout();
      }
    });

    const searchInp = document.getElementById('loc-search-input');
    const listContainer = document.getElementById('loc-list-container');
    searchInp?.addEventListener('input', () => {
      if (listContainer) listContainer.innerHTML = renderListItems(searchInp.value);
    });
  };
 
  const readCart = () => {
    const saved = get('cart', []);
    if (!Array.isArray(saved)) return [];
    return saved.filter(item => {
      if (!item || typeof item !== 'object') return false;
      if (!product(item.productId)) return false;
      if (item.kind !== 'retail' && item.kind !== 'group') return false;
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99) return false;
      if (item.kind === 'group') {
        const group = groups.find(g => g.id === item.groupId);
        if (!group || group.productId !== item.productId) return false;
      }
      return true;
    });
  };

  let cart = readCart();

  const saveCart = () => {
    put('cart', cart);
    refreshHeader();
  };

  const groupCount=g => (g.demoCount||0)+(g.members||[]).length;
  const groupState=g => Date.now()>g.endsAt ? (groupCount(g)>=g.need?'success':'expired') : groupCount(g)>=g.need?'success':'open';
  const timeLeft = g=>{let n=Math.max(0,Math.ceil((g.endsAt-Date.now())/3600000));return n?`Còn khoảng ${n} giờ`:'Đã hết hạn';};
  const currentProfile = ()=>get('profile',{name:'Khách WeBuy',email:'',phone:'',address:''});
  const updateAvatar = () => {
    const p=currentProfile();let initials=(p.name||'WeBuy').trim().split(/\s+/).slice(-2).map(x=>x[0]).join('').toUpperCase();
    document.querySelectorAll('[data-avatar]').forEach(el=>el.textContent=initials||'WB');
  };
  const refreshHeader=()=>{
    if (liveCommerce) return;
    const n=cart.reduce((sum,item)=>sum+Math.max(1,Number(item.quantity)||1),0);
    document.querySelectorAll('[data-cart-count]').forEach(el=>{el.textContent=n>99?'99+':String(n);el.setAttribute('aria-label',`${n} sản phẩm trong giỏ hàng`);});
    updateAvatar();
  };
  const detailLink = p => `product-detail.html?id=${encodeURIComponent(p.id)}`;
  function groupActions(id, member = true) {
    return `<div class="group-tools"><button type="button" data-share-group="${safe(id)}">Chia sẻ cho bạn bè</button>
      ${member ? `<button type="button" data-chat-group="${safe(id)}">Chat nhóm</button>` : ''}</div>`;
  }
  const addCart=(pId,kind='retail',groupId=null,qty=1)=>{
    const p=product(pId);if(!p)return;
    qty=Math.max(1,Math.min(99,Number(qty)||1));
    const match=cart.find(x=>x.productId===p.id&&x.kind===kind&&x.groupId===groupId);
    if(match)match.quantity=Math.min(99,match.quantity+qty);
    else cart.push({productId:p.id,kind,groupId,quantity:qty,addedAt:Date.now()});
    saveCart();flash(`Đã thêm ${p.name} vào giỏ hàng.`);
  };
  function addGroupToCart(g) {
    if (!cart.some(x => x.kind === 'group' && x.groupId === g.id)) {
      cart.push({productId:g.productId,kind:'group',groupId:g.id,quantity:1,addedAt:Date.now()});
      saveCart();
    }
  }
  async function joinLiveGroup(id) {
    try {
      await lan.join(id);
      const group = groups.find(g => g.id === id);
      if (!group) return;
      addGroupToCart(group);
      renderDetail(); renderCart(); renderProfile();
      flash('Đã tham gia nhóm. Bạn có thể mở chat nhóm.');
    } catch (error) { flash(error.message,'error'); lan.refresh(); }
  }
  async function createLiveGroup(p, region, hours) {
    try {
      const id = await lan.create(p,region,hours);
      const group = groups.find(g=>g.id===id);
      if (!group) return;
      addGroupToCart(group);
      const url = new URL(detailLink(p),lan.shareOrigin);
      url.searchParams.set('group',id); url.hash='group-'+id;
      showDialog(`<h2>Nhóm mua của bạn</h2><p>Mời bạn bè mở liên kết này trên cùng Wi-Fi để tham gia nhóm <strong>${safe(p.name)}</strong>.</p>
        <div class="share-field"><input id="new-group-link" value="${safe(url.href)}" readonly aria-label="Liên kết mời"><button type="button" data-copy-group="${safe(id)}">Sao chép</button></div>
        ${groupActions(id)}<a class="btn btn-primary" href="profile.html">Theo dõi nhóm của tôi</a>`);
    } catch (error) { flash(error.message,'error'); }
  }
  const joinGroup=(gId)=>{
    if (lan) return joinLiveGroup(gId);
    const g=groups.find(x=>x.id===gId);if(!g){flash('Không tìm thấy nhóm mua.','error');return;}
    if(Date.now()>g.endsAt){flash('Nhóm đã hết thời gian tham gia.','error');return;}
    if((g.members||[]).includes(uid)){flash('Bạn đã tham gia nhóm này. Xem tại Hồ sơ.');return;}
    if(groupCount(g)>=g.need){flash('Nhóm đã đủ thành viên. Hãy tạo nhóm mới.','error');return;}
    g.members.push(uid);saveGroups();
    if(!cart.some(x=>x.kind==='group'&&x.groupId===g.id))cart.push({productId:g.productId,kind:'group',groupId:g.id,quantity:1,addedAt:Date.now()});
    saveCart();flash(groupState(g)==='success'?'Nhóm đã đủ thành viên! Sản phẩm đã sẵn sàng trong giỏ.':'Đã tham gia nhóm! Theo dõi tiến độ trong Hồ sơ.');
    renderDetail();renderCart();renderProfile();refreshProductProgress();
  };
  const findActivePersonalGroup = pId => groups.find(g =>
    String(g.productId) === String(pId) && !g.isDemo && groupState(g) === 'open' &&
    ((g.members || []).includes(uid) || g.createdBy === uid)
  );
  const createGroup=(pId)=>{
    const p=product(pId);if(!p){flash('Không tìm thấy sản phẩm để tạo nhóm.','error');return;}
    /* Demo rule: one active self-created/joined group per product and browser user. */
    const existing=findActivePersonalGroup(pId);
    if(existing){
      flash('Bạn đã có một nhóm mua đang mở cho sản phẩm này. Hãy tiếp tục nhóm hiện tại thay vì tạo trùng.','error');
      renderDetail();renderProfile();return;
    }
    const id='group-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6);
    const regionCode = currentLocation.code;
    const hours = window.readGroupHours ? window.readGroupHours() : 24;
    if (hours === null) return;
    if (lan) return createLiveGroup(p,regionCode,hours);
    groups.push({id,productId:String(pId),need:p.minMembers,members:[uid],createdBy:uid,demoCount:0,endsAt:Date.now()+hours*3600000,createdAt:Date.now(),isDemo:false,regionCode});
    saveGroups();cart.push({productId:pId,kind:'group',groupId:id,quantity:1,addedAt:Date.now()});saveCart();
    renderDetail();renderProfile();
    showDialog(`<span class="dialog-icon">✦</span><h2>Đã tạo nhóm mua!</h2><p>Nhóm <strong>${safe(p.name)}</strong> đang có <b>1/${p.minMembers}</b> thành viên. Liên kết chỉ dùng minh họa, chưa thể mời người dùng khác thật sự.</p><div class="share-field"><input value="${safe(new URL(detailLink(p)+'&group='+encodeURIComponent(id),location.href).href)}" id="new-group-link" readonly><button type="button" data-copy-group="${safe(id)}">Sao chép</button></div><p class="muted">Dữ liệu nhóm hiện chỉ lưu trên trình duyệt này, liên kết chưa đồng bộ được giữa các thiết bị.</p>${groupActions(id)}<a class="btn btn-primary" href="profile.html">Theo dõi nhóm của tôi</a>`);
  };
  let dialogOpener;
  const showDialog=content=>{
    dialogOpener = document.activeElement;
    const root=document.getElementById('app-dialog-root');if(!root)return;
    root.innerHTML=`<div class="app-modal-backdrop"><section class="app-modal" role="dialog" aria-modal="true" aria-label="Thông tin nhóm mua"><button type="button" class="modal-close" data-close-dialog aria-label="Đóng">×</button>${content}</section></div>`;
    root.querySelector('[data-close-dialog]')?.focus();
  };
  const closeDialog=()=>{const root=document.getElementById('app-dialog-root');if(root?.firstChild){root.replaceChildren(); dialogOpener?.focus();}};
  // Số chỗ còn thiếu nhỏ nhất của nhóm đang mở (còn hạn, chưa đủ) cho từng sản phẩm, theo khu vực nếu chọn
  const openMissing = (id, myRegionOnly = false) => {
    const list = groups.filter(g => g.productId === id && groupState(g) === 'open'
      && (!myRegionOnly || currentLocation.code === 'all' || [currentLocation.code, 'all'].includes(g.regionCode || 'all')));
    return list.length ? Math.min(...list.map(g => Math.max(0, g.need - groupCount(g)))) : null;
  };
  if (window.WeBuyCard && (lan || window.WeBuyAPI?.mode !== 'supabase')) {
    window.WeBuyCard.localMissing = id => openMissing(id, page === 'products.html' && new URLSearchParams(location.search).get('region') === 'mine');
  }

  const refreshProductProgress=()=>{
    document.querySelectorAll('article.product-card[data-product-id]').forEach(card=>{
      const p=product(card.dataset.productId);if(!p)return;
      const progressBox = card.querySelector('.fp-members');
      if (progressBox && window.WeBuyCard?.localMissing) {
        progressBox.innerHTML = window.WeBuyCard.progressHTML(p);
        return;
      }
      const g=groups.find(g=>g.id==='demo-'+p.id);if(!g)return;
      const count=groupCount(g),state=groupState(g);
      const stat=card.querySelector('.group-stats > span:first-child b');if(stat)stat.textContent=`${count}/${g.need}`;
      const progress=card.querySelector('.progress-track > span');if(progress)progress.style.width=Math.min(100,Math.round(count/g.need*100))+'%';
      const time=card.querySelector('.group-stats > span:nth-child(2)');if(time){const svg=time.querySelector('svg');time.textContent=' '+timeLeft(g);if(svg)time.prepend(svg);}
      if(state==='success')card.classList.add('group-complete');
    });
    const live=document.querySelector('.live-card');if(live){
      const g=groups.find(g=>g.id==='demo-1');if(g){
        const n=groupCount(g);const label=live.querySelector('.live-team b');if(label)label.textContent=`${n}/${g.need} thành viên hợp lệ`;
        const track=live.querySelector('.progress-track > span');if(track)track.style.width=Math.min(100,n/g.need*100)+'%';
        const time=live.querySelector('.live-card-foot > span');if(time){const svg=time.querySelector('svg');time.textContent=' '+timeLeft(g);if(svg)time.prepend(svg);}
      }
    }
  };

const normalizeSearchText = (text) =>
  String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();

  const renderCatalog = () => {
  if (page !== 'products.html') return;

  const params = new URLSearchParams(location.search);
  let category = params.get('category') || 'all';
  if (!CATEGORIES[category]) category = 'all';

  const keyword = (params.get('q') || '').trim();
  const sort = params.get('sort') || 'default';
  
  const readGroupPrice = value =>
    value !== null &&
    /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value))
      ? Number(value)
      : null;

  const groupMin = readGroupPrice(params.get('groupMin'));
  const groupMax = readGroupPrice(params.get('groupMax'));
  /* Bộ lọc V2 (QC P0-03): % tiết kiệm, số người tối thiểu, trạng thái nhóm, khu vực */
  const minSavings = readGroupPrice(params.get('savings'));
  const maxMembers = readGroupPrice(params.get('maxMembers'));
  const groupStatus = ['open', 'needs_one', 'none'].includes(params.get('groupStatus')) ? params.get('groupStatus') : '';
  const myRegionOnly = params.get('region') === 'mine';
  for (const [id, value] of [['catalog-savings', minSavings ?? ''], ['catalog-members', maxMembers ?? ''], ['catalog-group-status', groupStatus]]) {
    const el = document.getElementById(id); if (el) el.value = String(value);
  }
  const regionBox = document.getElementById('catalog-region-mine');
  if (regionBox) { regionBox.checked = myRegionOnly; regionBox.disabled = currentLocation.code === 'all'; }
  const savingsOf = p => Math.round((p.retail - p.group) / p.retail * 100);
  const api = window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' && !lan ? window.WeBuyAPI : null;

  const minInput = document.getElementById('catalog-group-min');
  const maxInput = document.getElementById('catalog-group-max');

  if (minInput) minInput.value = groupMin ?? '';
  if (maxInput) maxInput.value = groupMax ?? '';

  const input = document.getElementById('catalog-q');
  if (input) input.value = keyword;

  const select = document.getElementById('catalog-sort');
  if (select) {
    select.value = [
      'price-asc',
      'price-desc',
      'group-asc',
      'group-desc',
      'savings-desc'
    ].includes(sort) ? sort : 'default';
  }

  document.querySelectorAll('[data-filter]').forEach(button => {
    const active = button.dataset.filter === category;
    button.classList.toggle('is-selected', active);
    button.setAttribute('aria-pressed', String(active));
  });

  const result = products.filter(p => {
    const matchCategory = category === 'all' || p.category === CATEGORIES[category];
    const matchName = normalizeSearchText(p.name).includes(normalizeSearchText(keyword));
    const matchGroupPrice =
      (groupMin === null || p.group >= groupMin) &&
      (groupMax === null || p.group <= groupMax);
    const matchSavings = minSavings === null || savingsOf(p) >= minSavings;
    const matchMembers = maxMembers === null || Number(p.minMembers) <= maxMembers;
    const missing = groupStatus || myRegionOnly ? openMissing(p.id, myRegionOnly) : null;
    const matchStatus = !groupStatus || (groupStatus === 'open' ? missing !== null
      : groupStatus === 'needs_one' ? missing === 1 : missing === null);

    return matchCategory && matchName && matchGroupPrice && matchSavings && matchMembers && matchStatus;
  });

  if (sort === 'price-asc') {
    result.sort((a, b) => a.price - b.price);
  } else if (sort === 'price-desc') {
    result.sort((a, b) => b.price - a.price);
  } else if (sort === 'group-asc') {
    result.sort((a, b) => a.group - b.group);
  } else if (sort === 'group-desc') {
    result.sort((a, b) => b.group - a.group);
  } else if (sort === 'savings-desc') {
    result.sort((a, b) => savingsOf(b) - savingsOf(a));
  } else if (currentLocation.code !== 'all') {
    result.sort((a, b) => {
      const aMatch = DEMO_GROUP_REGION[a.id] === currentLocation.code ? 0 : 1;
      const bMatch = DEMO_GROUP_REGION[b.id] === currentLocation.code ? 0 : 1;
      return aMatch - bMatch;
    });
  }

  const gridEl = document.querySelector('.product-grid');
  if (gridEl) {
    let locBanner = document.getElementById('catalog-location-banner');
    if (currentLocation.code !== 'all') {
      if (!locBanner) {
        locBanner = document.createElement('div');
        locBanner.id = 'catalog-location-banner';
        locBanner.className = 'location-catalog-banner';
        gridEl.parentNode.insertBefore(locBanner, gridEl);
      }
      locBanner.innerHTML = `
        <span>Ưu tiên nhóm gần <strong>${safe(currentLocation.name)}</strong></span>
        <button type="button" data-open-location>Chọn nơi khác ↗</button>
      `;
    } else if (locBanner) {
      locBanner.remove();
    }
  }

  if (api) {
    // Chế độ Supabase: lấy đúng dữ liệu DB qua search_products (cùng bộ lọc), không hiện dữ liệu mẫu khi API chậm.
    const seq = (renderCatalog.seq = (renderCatalog.seq || 0) + 1);
    const grid = document.querySelector('.product-grid');
    if (grid) { grid.setAttribute('aria-busy', 'true'); grid.innerHTML = '<div class="fx-skeleton catalog-skeleton" aria-hidden="true"></div>'.repeat(6); }
    const SORT = { 'price-asc': 'price_asc', 'price-desc': 'price_desc', 'group-asc': 'group_asc', 'group-desc': 'group_desc', 'savings-desc': 'savings_desc' };
    api.products.search({ q: keyword || null, category: category === 'all' ? null : CATEGORIES[category], groupMin, groupMax,
      minSavings, maxMinMembers: maxMembers, groupStatus: groupStatus || null, region: myRegionOnly ? currentLocation.code : null,
      sort: SORT[sort] || 'newest', pageSize: 48 })
      .then(res => {
        if (seq !== renderCatalog.seq) return;
        grid?.removeAttribute('aria-busy');
        window.renderProducts(res.items.map(p => ({ ...p, image: api.imageUrl(p.image, p.id), initialMembers: 0 })));
        const count = document.getElementById('catalog-count');
        if (count) count.innerHTML = res.items.length === Number(res.total) ? `<b>${res.items.length}</b> sản phẩm` : `<b>${res.items.length}</b> trong ${Number(res.total)} sản phẩm`;
      })
      .catch(err => {
        if (seq !== renderCatalog.seq) return;
        grid?.removeAttribute('aria-busy');
        if (grid) grid.innerHTML = `<div class="empty-panel" role="alert"><h2>Chưa tải được sản phẩm</h2><p>${safe(api.ui.errorMessage(err))}</p><button type="button" class="btn btn-primary" data-catalog-retry>Thử lại</button></div>`;
      });
    return;
  }
  window.renderProducts(result);
  refreshProductProgress();
};

  const setCategory=(cat)=>{
    const searchParams=new URLSearchParams(location.search);
    if(cat==='all')searchParams.delete('category');else searchParams.set('category',cat);
    const query=searchParams.toString();history.replaceState(null,'',location.pathname+(query?'?'+query:''));renderCatalog();
  };
  function renderCartPopularity(p) {
    const box = document.getElementById('cart-popularity');
    if (!box) return;
    let count = p.cartUserCount;
    if (window.WeBuyAPI?.mode === 'mock' && !liveCommerce && !lan && count == null) {
      // Other shoppers in the offline catalogue, indexed by product ID.
      const shoppers = [128, 86, 54, 92, 71, 63, 115, 47, 82, 135, 66, 102,
        39, 94, 57, 84, 149, 76, 103, 68, 117, 53, 89, 126][Number(p.id) - 1];
      if (shoppers != null) count = shoppers + Number(cart.some(item => item.productId === p.id));
    }
    const saving = p.retail - p.group;
    const label = box.querySelector('span');
    const value = document.createElement('b');
    if (Number.isInteger(count) && count > 0) {
      value.textContent = count.toLocaleString('vi-VN') + ' người';
      label.replaceChildren(value, ' đã thêm vào giỏ');
    } else if (saving > 0) {
      value.textContent = money(saving);
      label.replaceChildren('Mua chung tiết kiệm ', value, ' mỗi sản phẩm');
    } else {
      box.hidden = true;
      return;
    }
    box.hidden = false;
  }
  const renderDetail=()=>{
    if(page!=='product-detail.html')return;
    if (liveCommerce && liveCommerce.product === undefined) return;
    const params=new URLSearchParams(location.search);
    const p=liveCommerce ? liveCommerce.product : product(params.get('id'));
    if(!p){
      const detailGrid=document.querySelector('.detail-grid');
      if(detailGrid){detailGrid.hidden=true;detailGrid.querySelectorAll('button').forEach(button=>button.disabled=true);}
      const description=document.querySelector('.details-description');if(description)description.hidden=true;
      const notFound=document.getElementById('detail-not-found');if(notFound)notFound.hidden=false;
      document.title='Không tìm thấy sản phẩm | WeBuy';
      const breadcrumbName=document.querySelector('.breadcrumb span:last-child');if(breadcrumbName)breadcrumbName.textContent='Không tìm thấy sản phẩm';
      return;
    }
    const detailGrid=document.querySelector('.detail-grid');if(detailGrid)detailGrid.hidden=false;
    const actions = document.getElementById('mua-chung');
    if (location.hash === '#mua-chung' && actions && !actions.dataset.scrolled) {
      actions.dataset.scrolled = '1';
      requestAnimationFrame(() => actions.scrollIntoView({block:'center', behavior:'instant'}));
    }
    const description=document.querySelector('.details-description');if(description)description.hidden=false;
    const notFound=document.getElementById('detail-not-found');if(notFound)notFound.hidden=true;
    const setText=(selector,value)=>{const el=document.querySelector(selector);if(el)el.textContent=value;};
    document.title=p.name+' | WeBuy';setText('#detail-title',p.name);setText('#detail-category',p.category.toUpperCase()+' · SẢN PHẨM');
    setText('#detail-retail-price',money(p.retail));setText('#detail-group-price',money(p.group));const saved = p.retail - p.group;
    const discount = Math.round(100 * saved / p.retail);
    setText('#detail-group-min',saved > 0 && p.group > 0
      ? 'Tiết kiệm ' + money(saved) + (discount ? ' (' + discount + '%)' : '')
      : '');
    setText('#detail-summary',p.description);
    const storeLink = document.getElementById('detail-store');
    if (storeLink && p.shopId) {
      storeLink.hidden = false;
      storeLink.href = 'seller-store.html?id=' + encodeURIComponent(p.shopId);
      storeLink.textContent = 'Xem cửa hàng · ' + (JSON.parse(localStorage.getItem('webuy_seller_v1_shop') || '{}')?.storeName || 'Người bán');
    }
    const breadcrumbName = document.querySelector('.breadcrumb span:last-child');
    if (breadcrumbName) breadcrumbName.textContent = p.name;
    const im=document.getElementById('detail-product-image');if(im){im.dataset.productImage=p.id;im.src=p.image;im.alt=p.name;}
    const desc=document.querySelector('.details-description');
    if(desc){
      const heading=desc.querySelector('.description-grid h2'),paragraph=desc.querySelector('.description-grid > div:first-child > p:last-of-type');
      if(heading)heading.textContent='Mô tả sản phẩm';
      if(paragraph)paragraph.textContent=p.description;
      const spec=desc.querySelector('.spec-table tbody');if(spec)spec.innerHTML=`<tr><th>Tên sản phẩm</th><td>${safe(p.name)}</td></tr><tr><th>Danh mục</th><td>${safe(p.category)}</td></tr><tr><th>Giá mua lẻ</th><td>${money(p.retail)}</td></tr><tr><th>Giá mua chung</th><td>${money(p.group)} (từ ${p.minMembers} người)</td></tr><tr><th>Tình trạng</th><td>${liveCommerce ? 'Đang bán · Đặt đơn thử nghiệm' : 'Đang bán'}</td></tr>`;
    }
    renderCartPopularity(p);
    if (liveCommerce) return;
    const currentGroups=groups.filter(g=>g.productId===p.id).sort((a,b)=>(groupState(a)==='open'?0:1)-(groupState(b)==='open'?0:1));
    const open=currentGroups.filter(g=>groupState(g)==='open');
    const mainGroup=currentGroups.find(g => g.id === params.get('group')) || open[0] || currentGroups[0];
    if(mainGroup){
      setText('#group-preview-count',`${groupCount(mainGroup)}/${mainGroup.need} thành viên`);
      const progress=document.getElementById('group-preview-progress');if(progress)progress.style.width=Math.min(100,groupCount(mainGroup)/mainGroup.need*100)+'%';
      const bottom=document.getElementById('group-preview-bottom');if(bottom)bottom.innerHTML=`<span>${safe(timeLeft(mainGroup))}</span><span>${groupState(mainGroup)==='success'?'Đã đủ thành viên':groupState(mainGroup)==='expired'?'Đã kết thúc':`Cần thêm ${Math.max(0,mainGroup.need-groupCount(mainGroup))} thành viên`}</span>`;
    }
    const list=document.getElementById('available-groups');
    if(list){
      list.innerHTML=currentGroups.map(g=>{
        const state=groupState(g),n=groupCount(g),joined=g.members.includes(uid);
        const gRegionCode = g.regionCode || DEMO_GROUP_REGION[p.id] || 'hcm';
        const gRegionObj = LOCATIONS.find(l => l.code === gRegionCode);
        const isNear = currentLocation.code !== 'all' && gRegionCode === currentLocation.code;
        return `<article class="available-group" id="group-${safe(g.id)}"><div class="group-row"><div><strong>${g.isDemo?'Nhóm cộng đồng':'Nhóm '+safe(g.id.slice(-6).toUpperCase())}</strong>${isNear?'<span class="badge-near-you">📍 Gần bạn</span>':''}<span class="group-state state-${state}">${state==='open'?'Đang mở':state==='success'?'Đủ thành viên':'Đã hết hạn'}</span></div><b>${n}/${g.need}</b></div><div class="mini-track"><span style="width:${Math.min(100,n/g.need*100)}%"></span></div><div class="group-row group-foot"><small>${gRegionObj?safe(gRegionObj.name)+' · ':''}${safe(timeLeft(g))} · ${joined?'Bạn đã tham gia':'Giá nhóm '+money(p.group)}</small>${joined?'<a href="profile.html" class="group-action-link">Đã tham gia ✓</a>':state==='open'?`<button type="button" data-join-group="${safe(g.id)}" class="group-action-link">Tham gia nhóm →</button>`:'<span class="muted">Đã đóng</span>'}${groupActions(g.id, joined)}</div>${!lan && !g.isDemo && joined && state==='open'?`<button type="button" class="simulate-member" data-simulate-member="${safe(g.id)}">+ Thêm 1 thành viên</button>`:''}</article>`;
      }).join('')||'<p class="muted">Chưa có nhóm nào. Hãy tạo nhóm mới để bắt đầu.</p>';
    }
    const hours = document.getElementById('group-hours');
    if (hours && !hours.dataset.ready) { hours.value = String(p.groupDurationHours || 24); if (!hours.value) hours.value='24'; hours.dataset.ready = '1'; }
    const join=document.getElementById('join-group-btn');if(join){
      const invited = params.get('group');
      const joinable=open.find(g=>(!invited || g.id===invited) && !(g.members||[]).includes(uid));
      const joined=currentGroups.find(g=>(g.members||[]).includes(uid));
      join.dataset.joinGroup=joinable?.id||'';
      join.disabled=!joinable;
      join.textContent=joinable?'Tham gia nhóm':joined?(groupState(joined)==='success'?'Đã tham gia nhóm · Đủ người':groupState(joined)==='expired'?'Nhóm đã hết hạn':'Đã tham gia nhóm'):'Chưa có nhóm đang mở';
      join.title=joinable?'Tham gia nhóm đang mở':joined?'Trạng thái nhóm bạn đã tham gia':'Hiện chưa có nhóm phù hợp để tham gia';
    }
    const create=document.getElementById('create-group-btn');if(create){
      const personal=findActivePersonalGroup(p.id);
      create.disabled=!!personal;
      create.textContent=personal?'Bạn đã có nhóm đang mở':'Tạo nhóm';
      create.title=personal?'Tiếp tục nhóm đang mở trong Hồ sơ':'Tạo nhóm mua mới';
    }
    const missingInvite = document.getElementById('missing-group');
    if (missingInvite) missingInvite.hidden = !params.get('group') || currentGroups.some(g => g.id === params.get('group'));
    const newGroup=params.get('group');if(newGroup&&groups.some(g=>g.id===newGroup)){
      const target=list?.querySelector(`[data-join-group="${CSS.escape(newGroup)}"]`);if(target){target.classList.add('attention-pulse');}
    }
    document.getElementById('create-group-btn')?.setAttribute('data-create-group',p.id);
    document.getElementById('detail-add-cart')?.setAttribute('data-add-detail-cart',p.id);
  };
  const renderCart=()=>{
    if(page!=='cart.html' || liveCommerce)return;
    const list=document.getElementById('cart-items');if(!list)return;
    if(!cart.length){list.innerHTML='<div class="empty-panel"><span class="empty-emoji">🧺</span><h2>Giỏ hàng của bạn đang trống</h2><p>Khám phá những món đồ bạn thích và thêm vào giỏ hàng nhé.</p><a class="btn btn-primary" href="products.html">Khám phá sản phẩm</a></div>';}
    else list.innerHTML=cart.map((item,i)=>{
      const p=product(item.productId);if(!p)return '';
      const g=groups.find(v=>v.id===item.groupId),status=item.kind==='group'?(g?groupState(g):'expired'):'retail';
      const pending=item.kind==='group'&&status!=='success';
      return `<article class="cart-item"><a href="${detailLink(p)}"><img src="${safe(p.image)}" alt="${safe(p.name)}"></a><div class="cart-item-main"><a class="cart-item-title" href="${detailLink(p)}">${safe(p.name)}</a><span class="cart-kind">${item.kind==='retail'?'Mua lẻ':'Mua chung · Nhóm '+safe((g?.id||'').slice(-6).toUpperCase())}</span><span class="cart-item-state ${pending?'is-pending':''}">${item.kind==='retail'?'Sẵn sàng xác nhận':status==='success'?'Nhóm đủ thành viên · Sẵn sàng xác nhận':status==='expired'?'Nhóm hết hạn · Chưa đủ thành viên':`Đang chờ đủ thành viên (${groupCount(g)}/${g.need})`}</span>${g ? groupActions(g.id) : ''}<div class="cart-item-bottom"><div class="qty-inline"><button type="button" data-cart-minus="${i}" aria-label="Giảm số lượng" ${item.kind==='group'?'disabled title="Mỗi thành viên giữ một suất trong nhóm"':''}>−</button><span>${item.quantity}</span><button type="button" data-cart-plus="${i}" aria-label="Tăng số lượng" ${item.kind==='group'?'disabled title="Mỗi thành viên giữ một suất trong nhóm"':''}>+</button></div><button class="plain-danger" type="button" data-cart-remove="${i}">Xóa khỏi giỏ</button></div></div><strong class="cart-line-price">${money((item.kind==='retail'?p.retail:p.group)*item.quantity)}</strong></article>`;
    }).join('');
    let ready=0,pending=0,readyTotal=0;
    cart.forEach(item=>{const p=product(item.productId),g=groups.find(x=>x.id===item.groupId);if(!p)return;if(item.kind==='retail'||(g&&groupState(g)==='success')){ready++;readyTotal+=(item.kind==='retail'?p.retail:p.group)*item.quantity;}else pending++;});
    document.getElementById('cart-subtotal').textContent=money(readyTotal);
    document.getElementById('cart-ready-count').textContent=ready+' sản phẩm sẵn sàng';
    const n=document.getElementById('cart-pending-note');if(n)n.textContent=pending?`${pending} mục mua chung đang chờ đủ thành viên hoặc đã hết hạn, không tính vào tiền tạm tính.`:'Các sản phẩm sẵn sàng được tính trong tạm tính.';

    let etaEl = document.getElementById('cart-location-eta');
    const summaryBox = document.querySelector('.cart-summary');
    if (summaryBox) {
      if (!etaEl) {
        etaEl = document.createElement('div');
        etaEl.id = 'cart-location-eta';
        etaEl.className = 'shipping-eta-box';
        const checkoutBtn = document.getElementById('cart-checkout');
        if (checkoutBtn) summaryBox.insertBefore(etaEl, checkoutBtn);
      }
      etaEl.innerHTML = `📍 Khu vực đã chọn: <strong>${safe(currentLocation.name)}</strong>`;
    }

    const a=document.getElementById('cart-checkout');if(a){a.classList.toggle('is-disabled',ready===0);a.setAttribute('aria-disabled',String(ready===0));a.textContent=ready?'Tiếp tục xác nhận đơn hàng →':'Chưa có sản phẩm sẵn sàng';}
    refreshHeader();
  };
  /* Phí ship theo khu vực + voucher (QC V2 P0-08/P0-09). Quy tắc giống server, xem js/commerce-extras.js. */
  let voucherCode = '';
  const checkoutPricing = subtotal => {
    const X = window.WeBuyExtras;
    const ship = X ? X.shippingQuote(currentLocation.code, subtotal) : { fee: 0, zone: currentLocation.name };
    let voucher = null, voucherError = '';
    if (voucherCode && X) { try { voucher = X.voucherQuote(voucherCode, subtotal); } catch (err) { voucherError = err.message; } }
    return { ship, voucher, voucherError };
  };
  const renderCheckout=(summaryOnly=false)=>{
    if(page!=='checkout.html' || liveCommerce)return;
    const list=document.getElementById('checkout-summary');if(!list)return;
    const ready=cart.filter(item=>{let g=groups.find(x=>x.id===item.groupId);return item.kind==='retail'||(g&&groupState(g)==='success');});
    document.getElementById('checkout-form').hidden = !ready.length;
    if(!ready.length){document.getElementById('checkout-xu')?.replaceChildren();list.innerHTML='<div class="empty-panel"><h2>Chưa có sản phẩm có thể xác nhận</h2><p>Giỏ hàng mua lẻ hoặc nhóm đã đủ thành viên mới có thể chuyển sang bước này.</p><a class="btn btn-outline" href="cart.html">Quay về giỏ hàng</a></div>';return;}
    let total=0;list.innerHTML=ready.map(it=>{const p=product(it.productId);const price=it.kind==='retail'?p.retail:p.group;total+=price*it.quantity;return `<div class="checkout-line wb-checkout-product"><img class="wb-product-thumb" data-product-image="${safe(p.id)}" src="${safe(p.image)}" alt="" width="48" height="48"><span>${safe(p.name)} <small>× ${it.quantity} · ${it.kind==='retail'?'Mua lẻ':'Mua chung'}</small></span><strong>${money(price*it.quantity)}</strong></div>`;}).join('')+(()=>{const pr=checkoutPricing(total);const vd=pr.voucher?pr.voucher.discount:0;
      return `<div class="checkout-total"><span>Tạm tính hàng hóa</span><strong>${money(total)}</strong></div>
      <div class="checkout-line"><span>Phí vận chuyển <small>${safe(pr.ship.zone||'')}${pr.ship.freeThreshold?` · miễn phí từ ${money(pr.ship.freeThreshold)}`:''}</small></span><strong>${pr.ship.fee?money(pr.ship.fee):'Miễn phí'}</strong></div>
      <div class="voucher-box"><label for="voucher-code">Mã giảm giá</label><div class="voucher-row"><input id="voucher-code" autocomplete="off" maxlength="30" placeholder="VD: WEBUY10" value="${safe(voucherCode)}"><button type="button" class="btn btn-outline" data-apply-voucher>Áp dụng</button>${voucherCode?'<button type="button" class="plain-danger" data-remove-voucher>Bỏ mã</button>':''}</div>
      ${pr.voucherError?`<p class="form-error" role="alert">${safe(pr.voucherError)}</p>`:''}${pr.voucher?`<p class="voucher-ok">✓ ${safe(pr.voucher.code)}: ${safe(pr.voucher.description)}</p>`:''}</div>
      ${vd?`<div class="checkout-line"><span>Giảm giá voucher</span><strong>−${money(vd)}</strong></div>`:''}
      <div class="checkout-total"><span>Tổng trước Xu</span><strong>${money(total-vd+pr.ship.fee)}</strong></div>
      <p class="muted">Thứ tự tính: tiền hàng → voucher → Xu (tối đa 10% tiền hàng) → cộng phí ship.</p>`;})();
    if (summaryOnly) { window.WeBuyRewards?.updateCheckout(); return; }
    const p=currentProfile();for(const key of ['name','phone','address','email']){const inp=document.querySelector(`[name="${key}"]`);if(inp&&p[key])inp.value=p[key];}

    const addrInput = document.querySelector('[name="address"]');
    if (addrInput && currentLocation.code !== 'all') {
      if (!addrInput.value.trim()) {
        addrInput.value = currentLocation.name;
      } else if (!normalizeSearchText(addrInput.value).includes(normalizeSearchText(currentLocation.name))) {
        addrInput.value = addrInput.value.trim() + ', ' + currentLocation.name;
      }
    }
    const checkoutForm = document.getElementById('checkout-form');
    if (checkoutForm) {
      let coEta = document.getElementById('checkout-location-eta');
      if (!coEta) {
        coEta = document.createElement('div');
        coEta.id = 'checkout-location-eta';
        coEta.className = 'shipping-eta-box';
        const methodNote = checkoutForm.querySelector('.method-note');
        if (methodNote) checkoutForm.insertBefore(coEta, methodNote);
      }
      coEta.innerHTML = `📍 Khu vực nhận hàng: <strong>${safe(currentLocation.name)}</strong>`;
    }
  };
  const canCancelLocal = o => o && o.status !== 'cancelled' && !o.trackingCode &&
    ['UNFULFILLED','WAITING_GROUP'].includes(o.deliveryState || o.fulfillmentStatus);
  const renderProfile=()=>{
    if(page!=='profile.html')return;
    // Đã đăng nhập tài khoản Supabase: js/auth-ui.js + js/profile-account.js hiển thị dữ liệu từ server (P1-04)
    if(window.WeBuyProfileAccount?.active())return;
    const p=currentProfile();
    for(const key of ['name','email','phone','address']){const input=document.querySelector(`[name="${key}"]`);if(input&&document.activeElement!==input)input.value=p[key]||'';}
    const short=document.getElementById('profile-avatar');if(short)short.textContent=(p.name||'WeBuy').trim().split(/\s+/).slice(-2).map(x=>x[0]).join('').toUpperCase();
    const greet=document.getElementById('profile-display-name');if(greet)greet.textContent=p.name||'Khách WeBuy';
    const list=document.getElementById('profile-groups');if(list){
      const mine=groups.filter(g=>(g.members||[]).includes(uid) && product(g.productId));
      list.innerHTML=mine.length?mine.map(g=>{const pr=product(g.productId);const status=groupState(g);return `<div class="activity-line"><img src="${safe(pr.image)}" alt=""><div><a href="${detailLink(pr)}"><strong>${safe(pr.name)}</strong></a><small>Nhóm ${safe(g.id.slice(-6).toUpperCase())} · ${groupCount(g)}/${g.need} thành viên</small><span class="group-state state-${status}">${status==='open'?'Đang chờ thêm người':status==='success'?'Đã đủ thành viên': 'Nhóm hết hạn'}</span></div>${groupActions(g.id)}<a href="${detailLink(pr)}&group=${encodeURIComponent(g.id)}#group-${encodeURIComponent(g.id)}">Chi tiết →</a></div>`;}).join(''):'<p class="muted">Bạn chưa tham gia nhóm nào. <a href="products.html">Khám phá sản phẩm →</a></p>';
    }
    const orders=get('orders',[]),orderbox=document.getElementById('profile-orders');
    if (orderbox) orderbox.innerHTML = orders.length ? orders.slice().reverse().map(o => {
      const cancelled = o.status === 'cancelled';
      const orderGroups = [...new Set(o.items.map(it => it.groupId).filter(Boolean))];
      return `<article class="order-item"><div class="group-row"><b>Đơn #${safe(o.id)}</b><span class="group-state">${cancelled ? 'Đã hủy' : 'Đang xử lý'}</span></div>
        <small>${safe(o.date)} · ${o.items.length} dòng sản phẩm</small><strong>${money(o.total)}</strong>
        ${o.xuUsed ? `<small>${cancelled ? 'Đã hoàn' : 'Đã dùng'} ${Number(o.xuUsed)} xu · ${money(o.discount)}</small>` : ''}
        ${o.voucherCode ? `<small>Voucher ${safe(o.voucherCode)} · −${money(o.voucherDiscount)}${cancelled ? ' (đã trả lượt)' : ''}</small>` : ''}
        ${o.shippingFee !== undefined ? `<small>Phí ship ${o.shippingFee ? money(o.shippingFee) : 'miễn phí'}${cancelled ? '' : ` · ${({WAITING_PICKUP:'Chờ lấy hàng',SHIPPING:'Đang giao',DELIVERED:'Đã giao'})[o.fulfillmentStatus] || 'Chờ xử lý'}`}</small>` : ''}
        ${orderGroups.filter(id => groups.some(g => g.id === id && g.members.includes(uid))).map(id => groupActions(id)).join('')}
        ${!canCancelLocal(o) ? '' : `<button class="plain-danger" type="button" data-cancel-order="${safe(o.id)}">Hủy đơn</button>`}</article>`;
    }).join('') : '<p class="muted">Chưa có đơn hàng nào được xác nhận.</p>';

  };
  document.addEventListener('click',async e=>{
    const target = e.target.closest('button,a');
    if (!target) return;

    if (target.matches('[data-apply-voucher]')) {
      voucherCode = (document.getElementById('voucher-code')?.value || '').trim().toUpperCase();
      renderCheckout(true);
      document.getElementById('voucher-code')?.focus();
      return;
    }
    if (target.matches('[data-remove-voucher]')) { voucherCode = ''; renderCheckout(true); return; }

    if (target.matches('[data-open-location]')) {
      if ([...document.querySelectorAll('[aria-modal="true"],dialog[open]')].some(el=>el.getClientRects().length)) return;
      openLocationModal();
      return;
    }

    if (target.matches('[data-filter]')) {
      setCategory(target.dataset.filter);
    }

    if (target.matches('[data-catalog-retry]')) { renderCatalog(); return; }

    if (target.matches('#catalog-range-clear')) {
      const params = new URLSearchParams(location.search);
      params.delete('groupMin');
      params.delete('groupMax');
      const query = params.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
      renderCatalog();
      return;
    }

    if (target.matches('#clear-filters, #catalog-reset-all')) {
      history.replaceState(null, '', location.pathname);
      renderCatalog();
      document.getElementById('catalog-q').value = '';
      if (target.id === 'catalog-reset-all') flash('Đã đặt lại toàn bộ bộ lọc.');
      return;
    }

    /* Bỏ từng điều kiện lọc đang áp dụng (chip trên products.html) */
    if (target.matches('[data-clear-param]')) {
      const params = new URLSearchParams(location.search);
      target.dataset.clearParam.split(',').forEach(key => params.delete(key));
      const query = params.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
      renderCatalog();
      document.getElementById('catalog-reset-all')?.focus();
      return;
    }

    if(target.matches('[data-add-cart]'))addCart(target.dataset.addCart,'retail',null,target.dataset.qty||1);
    if(target.matches('[data-add-detail-cart]')){
      const quantity=Number(document.getElementById('detail-qty')?.value);
      if(!Number.isInteger(quantity)||quantity<1||quantity>99){flash('Vui lòng nhập số lượng nguyên từ 1 đến 99.','error');return;}
      addCart(target.dataset.addDetailCart,'retail',null,quantity);
      if (!liveCommerce) renderCartPopularity(product(target.dataset.addDetailCart));
    }
    if(target.matches('[data-join-group]')){if(target.dataset.joinGroup)joinGroup(target.dataset.joinGroup);}
    if (target.matches('[data-cancel-order]')) {
      showDialog(`<h2>Hủy đơn hàng?</h2><p>Xu đã dùng cho đơn sẽ được hoàn vào ví của bạn.</p>
        <button type="button" class="btn btn-primary" data-confirm-cancel="${safe(target.dataset.cancelOrder)}">Xác nhận hủy</button>
        <button type="button" class="btn btn-outline" data-close-dialog>Giữ đơn</button>`);
    }
    if (target.matches('[data-confirm-cancel]')) {
      withOrderLock(() => {
        const order = get('orders', []).find(o => o.id === target.dataset.confirmCancel);
        if (canCancelLocal(order)) {
          writeOrder({...order, status:'cancelled'}, null, window.WeBuyRewards.refund(order));
          window.WeBuyExtras?.releaseVoucher(order.id);
        }
        closeDialog();
        renderProfile();
      });
    }
    if(target.matches('[data-create-group]'))createGroup(target.dataset.createGroup);
    if(target.matches('[data-simulate-member]')){
      const g=groups.find(v=>v.id===target.dataset.simulateMember);
      if(lan||!g||g.isDemo||!g.members.includes(uid)||groupState(g)!=='open')return;
      g.demoCount=(g.demoCount||0)+1;saveGroups();renderDetail();renderProfile();refreshProductProgress();renderCart();
      flash(groupState(g)==='success'?'Nhóm đã đủ thành viên. Bạn có thể xác nhận mục mua chung trong giỏ.':'Đã thêm 1 thành viên.');
    }

    if(target.matches('[data-cart-remove]')){
      const idx=Number(target.dataset.cartRemove),item=cart[idx];
      if (lan && item?.kind === 'group') {
        try { await lan.leave(item.groupId); }
        catch (error) { flash(error.message,'error'); return; }
        cart = cart.filter(it => it.groupId !== item.groupId);
        saveCart(); renderCart(); flash('Đã rời nhóm và xóa khỏi giỏ.'); return;
      }
      if(item?.kind==='group'){const g=groups.find(x=>x.id===item.groupId);if(g){g.members=g.members.filter(x=>x!==uid);saveGroups();}}
      cart.splice(idx,1);saveCart();renderCart();flash('Đã xóa sản phẩm khỏi giỏ.');
    }
    if(target.matches('[data-cart-plus],[data-cart-minus]')){
      const idx=Number(target.dataset.cartPlus??target.dataset.cartMinus),it=cart[idx];
      if(!it||it.kind==='group')return;
      if(target.hasAttribute('data-cart-plus')){
        it.quantity=Math.min(99,it.quantity+1);
      }else{
        it.quantity-=1;
        if(it.quantity<=0){
          cart.splice(idx,1);
          flash('Đã xóa sản phẩm khỏi giỏ.');
        }
      }
      saveCart();
      renderCart();
    }
    if(target.matches('#qty-plus,#qty-minus')){const input=document.getElementById('detail-qty');input.value=Math.max(1,Math.min(99,(Number(input.value)||1)+(target.id==='qty-plus'?1:-1)));}
    if(target.matches('[data-close-dialog]')||e.target.classList?.contains('app-modal-backdrop'))closeDialog();
    if(target.matches('[data-copy-group]')){
      const id=target.dataset.copyGroup,p=product(groups.find(g=>g.id===id)?.productId);if(!p)return;
      const url=document.getElementById('new-group-link')?.value || new URL(detailLink(p)+'&group='+encodeURIComponent(id),location.href).href;
      if(navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(()=>flash('Đã sao chép liên kết nhóm.')).catch(()=>flash('Hãy sao chép liên kết ở ô bên trên.','error'));
      else {const input=document.getElementById('new-group-link');input?.select();document.execCommand?.('copy');flash('Đã chọn liên kết để sao chép.');}
    }
    if(target.matches('#cart-checkout')&&target.getAttribute('aria-disabled')==='true')e.preventDefault();
  });
 
  document.addEventListener('change', e => {
    const ADV = { 'catalog-savings': 'savings', 'catalog-members': 'maxMembers', 'catalog-group-status': 'groupStatus', 'catalog-region-mine': 'region' };
    if (ADV[e.target.id]) {
      const params = new URLSearchParams(location.search);
      const value = e.target.type === 'checkbox' ? (e.target.checked ? 'mine' : '') : e.target.value;
      value ? params.set(ADV[e.target.id], value) : params.delete(ADV[e.target.id]);
      const query = params.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
      renderCatalog();
      return;
    }
    if (e.target.id !== 'catalog-sort') return;
    const params = new URLSearchParams(location.search);
    if (e.target.value === 'default') {
      params.delete('sort');
    } else {
      params.set('sort', e.target.value);
    }
    const query = params.toString();
    history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
    renderCatalog();
  });

  document.addEventListener('submit', async e => {
    if (e.target.id === 'catalog-price-range') {
      e.preventDefault();
      const minText = document.getElementById('catalog-group-min').value.trim();
      const maxText = document.getElementById('catalog-group-max').value.trim();
      const valid = text => text === '' || (/^\d+$/.test(text) && Number.isSafeInteger(Number(text)));
      if (!valid(minText) || !valid(maxText) || (minText !== '' && maxText !== '' && Number(minText) > Number(maxText))) {
        flash('Khoảng giá không hợp lệ.', 'error');
        return;
      }
      const params = new URLSearchParams(location.search);
      minText ? params.set('groupMin', minText) : params.delete('groupMin');
      maxText ? params.set('groupMax', maxText) : params.delete('groupMax');
      const query = params.toString();
      history.replaceState(null, '', location.pathname + (query ? '?' + query : ''));
      renderCatalog();
      return;
    }

    if (e.target.id === 'catalog-search') {
      e.preventDefault();
      let q = document.getElementById('catalog-q').value.trim();
      const params = new URLSearchParams(location.search);
      q ? params.set('q', q) : params.delete('q');
      history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params.toString() : ''));
      renderCatalog();
    }

    if (e.target.id === 'profile-form') {
      e.preventDefault();
      const f = e.target;
      const values = Object.fromEntries(new FormData(f));
      if (!values.name?.trim()) {
        flash('Vui lòng nhập tên hiển thị.', 'error');
        return;
      }
      const profile = {
        name: values.name.trim(),
        email: (values.email || '').trim(),
        phone: (values.phone || '').trim(),
        address: (values.address || '').trim()
      };
      put('profile', profile);
      updateAvatar();
      renderProfile();
      flash('Đã lưu hồ sơ.');
    }

    if (e.target.id === 'checkout-form') {
      if (liveCommerce) return;
      e.preventDefault();
      const f = e.target;
      if (!f.reportValidity()) return;
      const values = Object.fromEntries(new FormData(f));
      if (!values.name?.trim() || !values.phone?.trim() || !values.address?.trim()) {
        flash('Vui lòng nhập đầy đủ thông tin nhận hàng.', 'error');
        return;
      }
      if (lan && cart.some(item=>item.kind==='group')) {
        try { await lan.syncNow(); } catch (error) { flash(error.message,'error'); return; }
      }
      await withOrderLock(() => {
        groups = get('groups', groups);
        cart = readCart();
        const ready = cart.filter(item =>
          item.kind === 'retail' ||
          groups.some(g => g.id === item.groupId && groupState(g) === 'success')
        );
        if (!ready.length) {
          flash('Không có sản phẩm đủ điều kiện xác nhận.', 'error');
          return;
        }
        const subtotal = ready.reduce((sum, it) => {
          const p = product(it.productId);
          return sum + (it.kind === 'retail' ? p.retail : p.group) * it.quantity;
        }, 0);
        const pricing = checkoutPricing(subtotal);
        if (pricing.voucherError) { flash(pricing.voucherError, 'error'); renderCheckout(true); return; }
        const voucherDiscount = pricing.voucher ? pricing.voucher.discount : 0;
        const id = 'WB-' + (crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
        const rewards = window.WeBuyRewards.orderDiscount(id, subtotal);
        const { xuUsed, discount, wallet } = rewards;
        const total = Math.max(0, subtotal - voucherDiscount - discount) + pricing.ship.fee;
        const order = { id, date:new Date().toLocaleString('vi-VN'), items:ready, subtotal, xuUsed, discount, total,
          shippingFee: pricing.ship.fee, regionCode: pricing.ship.regionCode, voucherCode: pricing.voucher?.code || null, voucherDiscount,
          fulfillmentStatus: 'WAITING_PICKUP', createdAt: Date.now(),
          shipping:{ name:values.name, phone:values.phone, address:values.address }, status:'demo' };
        if (pricing.voucher) window.WeBuyExtras?.redeemVoucher(pricing.voucher.code, id, voucherDiscount);
        voucherCode = '';
        const remaining = cart.filter(it => !ready.includes(it));
        writeOrder(order, remaining, wallet);
        cart = remaining;
        put('profile', {
          ...currentProfile(),
          name: values.name.trim(),
          phone: values.phone.trim(),
          address: values.address.trim()
        });
        showDialog(`<span class="dialog-icon">✓</span><h2>Đặt hàng thành công</h2><p>Mã đơn <strong>${safe(id)}</strong> với tổng sau giảm <strong>${money(total)}</strong> ${xuUsed ? `(đã dùng ${xuUsed} xu, giảm ${money(discount)})` : ''} đã được lưu trên trình duyệt.</p><a href="profile.html" class="btn btn-primary">Xem lịch sử đơn</a>`);
        renderCheckout();
        refreshHeader();
      });
    }
  });

  document.addEventListener('keydown', e => {
    const modal = document.querySelector('#app-dialog-root .app-modal');
    if (!modal || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') { closeDialog(); return; }
    if (e.key === 'Tab') {
      const controls = [...modal.querySelectorAll('button:not(:disabled),input,a[href]')];
      if (e.shiftKey && document.activeElement === controls[0]) { e.preventDefault(); controls.at(-1)?.focus(); }
      if (!e.shiftKey && document.activeElement === controls.at(-1)) { e.preventDefault(); controls[0]?.focus(); }
    }
  });

  window.addEventListener('storage', e => {
    if (['groups','cart','orders','profile','location'].some(key => e.key === storagePrefix + key)) {
      groups = get('groups', seedGroups());
      cart = readCart();
      updateLocationUI();
      refreshHeader();
      refreshProductProgress();
      renderDetail();
      renderCart();
      renderProfile();
      if (e.key === storagePrefix + 'cart' || e.key === storagePrefix + 'groups') renderCheckout();
    }
  });

  document.addEventListener('webuy:lan-state', () => {
    groups = get('groups',[]);
    document.dispatchEvent(new Event('webuy:groups'));
    refreshProductProgress(); renderDetail(); renderCart(); renderProfile();
    if (page === 'checkout.html') renderCheckout(true);
  });
  document.addEventListener('webuy:live-product', renderDetail);
  injectHeaderLocationBtn();
  updateLocationUI();
  refreshHeader();
  refreshProductProgress();
  renderCatalog();
  renderDetail();
  renderCart();
  renderCheckout();
  renderProfile();
  // DigiMar 17/12: mỗi phiên trình duyệt đều hỏi khu vực một lần, dù đã đăng nhập hay chưa.
  // Trang chủ có intro thì đợi intro chạy xong rồi mới mở popup.
  if (!(liveCommerce && page === 'checkout.html')) {
    let shouldPrompt = true;
    try {
      if (sessionStorage.getItem('webuy_location_session')) shouldPrompt = false;
      else sessionStorage.setItem('webuy_location_session', '1');
    } catch (error) {
      console.warn('WeBuy: không thể ghi nhận lần mở popup địa điểm trong phiên này.', error);
    }
    if (shouldPrompt) {
      const intro = document.getElementById('wb-intro');
      if (intro && (intro.hasAttribute('open') || document.documentElement.classList.contains('wi-story-open'))) {
        document.addEventListener('webuy:intro-done', () => window.setTimeout(openLocationModal, 600), { once: true });
      } else window.setTimeout(openLocationModal, 0);
    }
  }
})();
