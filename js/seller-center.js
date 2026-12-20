/* WeBuy Seller Center — khu vực riêng, không sửa giỏ hàng/đơn cũ.
 *
 * Dữ liệu đi qua một lớp "backend" duy nhất (xem phần LỚP DỮ LIỆU bên dưới):
 *   - Chế độ 'supabase' (js/api-config.js): gọi Seller API thật trong js/api-client.js
 *     (WeBuyAPI.seller.*, WeBuyAPI.products.categories, WeBuyAPI.groups.list). Cần đăng nhập.
 *   - Chế độ 'mock' hoặc LAN: giữ bản demo cục bộ như cũ (localStorage), để Kênh người mua
 *     ở chế độ mock (js/catalog-data.js, js/app.js) vẫn thấy sản phẩm người bán đã đăng.
 * Giao diện chỉ gọi backend.*, không tự đọc/ghi localStorage.
 */
(() => {
  'use strict';

  const API = window.WeBuyAPI;
  const USE_API = !!API && API.mode === 'supabase' && !window.WeBuyLan;

  const STORE_KEY = 'webuy_seller_v1_shop';
  const PRODUCTS_KEY = 'webuy_seller_v1_products';
  const GROUPS_KEY = 'webuy_demo_v2_groups'; // khóa nhóm mua hiện dùng trong js/app.js
  const LOCAL_CATEGORIES = ['Balo & túi ví', 'Áo thun', 'Thiết bị gia dụng', 'Trang sức'];
  const MAX_MEMBERS = USE_API ? 50 : 1000; // backend giới hạn 2–50 người
  const q = (selector, root = document) => root.querySelector(selector);
  const qa = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const now = () => Date.now();
  const uid = () => 'seller-' + now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  const isPicture = url => typeof url === 'string' && (/^https?:\/\/[^\s<>"']+$/i.test(url) || /^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(url));
  const picture = url => USE_API ? API.imageUrl(url || '') : (isPicture(url) ? url : 'images/logo-mark.png');
  const asInt = value => Number.isInteger(Number(value)) && String(value).trim() !== '' ? Number(value) : NaN;
  const durationLabel = hours => hours === 168 ? '7 ngày' : hours + ' giờ';
  const statusLabel = state => ({published:'Đang hiển thị', hidden:'Đang ẩn',draft:'Bản nháp',pending:'Chờ admin duyệt',rejected:'Chưa được duyệt',open:'Đang chờ đủ người',success:'Đã đủ thành viên',expired:'Hết hạn'})[state] || state;
  const errorText = error => USE_API ? API.ui.errorMessage(error) : (error?.message || 'Có lỗi xảy ra, vui lòng thử lại.');

  let categories = LOCAL_CATEGORIES.slice();
  let shop = null;
  let items = [];   // sản phẩm của cửa hàng (đã chuẩn hóa)
  let groups = [];  // nhóm mua liên quan (đã chuẩn hóa)
  let needsLogin = false;
  let editingId = null;
  let pendingImage = ''; // ảnh sau khi tải và nén (data URL), chưa lưu cho tới khi submit
  let toastTimeout;

  /* ================================================================== LỚP DỮ LIỆU */

  /* Bản demo cục bộ (chế độ mock / LAN): giữ nguyên khóa localStorage cũ */
  function localBackend() {
    const read = (key, fallback) => { try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; } };
    const save = (key, data) => {
      try { localStorage.setItem(key, JSON.stringify(data)); }
      catch { throw new Error('Không thể lưu dữ liệu. Hãy kiểm tra dung lượng trình duyệt hoặc giảm kích thước ảnh.'); }
    };
    const allItems = () => { const data = read(PRODUCTS_KEY, []); return Array.isArray(data) ? data : []; };
    const allGroups = () => { const data = read(GROUPS_KEY, []); return Array.isArray(data) ? data : []; };
    return {
      async init() { return { shop: read(STORE_KEY, null), categories: LOCAL_CATEGORIES }; },
      async register(values, logo) {
        const created = { ...values, logo: logo || '', id: uid(), createdAt: now() };
        save(STORE_KEY, created);
        return created;
      },
      async updateShop(values, logo) {
        const next = { ...shop, ...values, logo: logo || shop.logo, updatedAt: now() };
        save(STORE_KEY, next);
        return next;
      },
      async listProducts() { return allItems().filter(p => p.shopId === shop.id); },
      async saveProduct(values, status, id) {
        const list = allItems();
        const original = list.find(p => p.id === id);
        const item = {
          ...values,
          image: pendingImage || values.image,
          retail: Number.isFinite(values.retail) ? values.retail : 0,
          price: Number.isFinite(values.retail) ? values.retail : 0,
          group: Number.isFinite(values.group) ? values.group : 0,
          minMembers: Number.isFinite(values.minMembers) ? values.minMembers : 0,
          groupDurationHours: Number.isFinite(values.groupDurationHours) ? values.groupDurationHours : 0,
          id: original?.id || uid(),
          shopId: shop.id,
          status,
          createdAt: original?.createdAt || now(),
          updatedAt: now(),
          badge: 'Từ người bán'
        };
        delete item.stock;
        const index = list.findIndex(p => p.id === item.id);
        if (index === -1) list.push(item); else list[index] = item;
        save(PRODUCTS_KEY, list);
        return item;
      },
      async setStatus(id, status) {
        const list = allItems();
        const p = list.find(x => x.id === id && x.shopId === shop.id);
        if (!p) throw new Error('Không tìm thấy sản phẩm.');
        p.status = status;
        p.updatedAt = now();
        save(PRODUCTS_KEY, list);
        return p;
      },
      async listGroups(products) {
        const ids = new Set(products.map(p => p.id));
        return allGroups().filter(g => g && ids.has(g.productId) && (!g.isDemo || g.members?.length));
      },
      watch(onChange) {
        window.addEventListener('storage', event => { if ([PRODUCTS_KEY, GROUPS_KEY, STORE_KEY].includes(event.key)) onChange(); });
      }
    };
  }

  /* Seller API thật (chế độ supabase) */
  function apiBackend() {
    let session = null;
    let profile = null;
    let currentUser = null;
    const dataUrlToBlob = async url => (await fetch(url)).blob();
    const upload = async (dataUrl, folder) => dataUrl ? API.seller.uploadImage(await dataUrlToBlob(dataUrl), folder) : null;
    const shopFrom = store => store ? {
      id: store.id,
      storeName: store.name || '',
      representative: profile?.name || '',
      email: session?.user?.email || '',
      phone: store.phone || '',
      origin: store.origin || null,
      address: store.address || '',
      description: store.description || '',
      logo: store.logo || '',
      slug: store.slug || ''
    } : null;
    const storeArgs = values => ({ name: values.storeName, description: values.description, phone: values.phone, address: values.address });
    // Người đại diện = họ tên trong hồ sơ tài khoản (bảng stores không có cột này)
    async function syncRepresentative(name) {
      if (!profile || !name || name === profile.name) return;
      try { profile = await API.profile.update({ name, phone: profile.phone || '', address: profile.address || '' }); }
      catch (error) { console.warn('Seller Center: chưa cập nhật được người đại diện', error); }
    }
    const fromApi = p => ({
      id: String(p.id),
      name: p.name || '',
      category: p.category || '',
      image: p.image || '',
      description: p.description || '',
      retail: Number(p.retail) || 0,
      group: Number(p.group) || 0,
      minMembers: Number(p.minMembers) || 0,
      stock: Number(p.stock?.available) || 0,
      weight: p.weight ?? 500, length: p.length ?? 20, width: p.width ?? 15, height: p.height ?? 10,
      status: p.status || 'draft',
      approval: p.approval || 'approved', approvalNote: p.approvalNote || '',
      updatedAt: Date.parse(p.updatedAt) || 0,
      shopId: shop?.id
    });
    const fromSnapshot = snap => {
      const g = snap?.group || {};
      return {
        id: g.id,
        productId: String(g.productId),
        need: Math.max(2, Number(g.capacity) || 2),
        count: Number(g.confirmedCount) || 0,
        occupied: Number(g.occupied) || 0,
        status: g.status,
        endsAt: Date.parse(g.endsAt) || 0,
        createdAt: 0
      };
    };
    return {
      async init() {
        session = await API.auth.getSession();
        if (!session) return { needsLogin: true, shop: null, categories: LOCAL_CATEGORIES };
        const [store, me, cats] = await Promise.all([
          API.seller.myStore(),
          API.profile.get().catch(() => null),
          API.products.categories().catch(() => null)
        ]);
        profile = me;
        currentUser = session.user.id;
        const names = Array.isArray(cats) ? cats.map(c => c.name).filter(Boolean) : [];
        return { shop: shopFrom(store), categories: names.length ? names : LOCAL_CATEGORIES,
          defaults: { email: session.user.email || '', representative: me?.name || '' } };
      },
      async register(values, logo) {
        let store = await API.seller.register(storeArgs(values));
        if (logo) {
          try { store = await API.seller.updateStore({ ...storeArgs(values), logo: await upload(logo, 'logo') }); }
          catch (error) { console.warn('Seller Center: chưa tải được logo', error); }
        }
        await syncRepresentative(values.representative);
        return shopFrom(store);
      },
      async updateShop(values, logo) {
        const path = logo ? await upload(logo, 'logo') : null;
        const store = await API.seller.updateStore({ ...storeArgs(values), logo: path, origin: values.origin });
        await syncRepresentative(values.representative);
        return shopFrom(store);
      },
      async listProducts() { return (await API.seller.listProducts() || []).map(fromApi); },
      async saveProduct(values, status, id) {
        const image = pendingImage ? await upload(pendingImage, 'products') : null; // null = giữ ảnh cũ
        return fromApi(await API.seller.saveProduct({
          id: id || null, name: values.name, category: values.category, description: values.description,
          retail: values.retail, group: values.group, minMembers: values.minMembers, stock: values.stock, image, status, parcel: values.parcel
        }));
      },
      async setStatus(id, status) { return fromApi(await API.seller.setStatus(id, status)); },
      async listGroups(products) {
        const published = products.filter(p => p.status === 'published');
        const lists = await Promise.all(published.map(p => API.groups.list(p.id).then(r => r?.items || [])));
        return lists.flat().map(fromSnapshot).filter(g => g.id);
      },
      // Chỉ tải lại trang khi đổi tài khoản (đăng nhập/đăng xuất ở tab khác), không phải mỗi lần làm mới token
      watch(onChange) { API.auth.onChange(s => { if ((s?.user?.id || null) !== currentUser) onChange(true); }); }
    };
  }

  const backend = USE_API ? apiBackend() : localBackend();

  async function reload({ products = true, withGroups = true } = {}) {
    if (!shop) return;
    if (products) items = await backend.listProducts();
    if (withGroups) groups = await backend.listGroups(items);
    refreshViews();
  }

  /* ================================================================== GIAO DIỆN */

  function toast(message, error = false) {
    const el = q('#sc-toast');
    el.textContent = message;
    el.classList.toggle('error', error);
    el.classList.add('show');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.classList.remove('show'), 4300);
  }

  function setError(form, name, message) {
    const target = q(`[data-error-for="${name}"]`, form);
    if (target) target.textContent = message || '';
    const input = form.elements.namedItem(name);
    if (target && input?.setAttribute) {
      target.id ||= form.id + '-' + name + '-error';
      input.setAttribute('aria-describedby', target.id);
    }
    if (input?.setAttribute) {
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  }
  function clearErrors(form) {
    qa('.sc-error', form).forEach(el => el.textContent = '');
    qa('[aria-invalid]', form).forEach(el => el.removeAttribute('aria-invalid'));
  }
  function reportErrors(form, errors) {
    clearErrors(form);
    for (const [name, message] of Object.entries(errors)) setError(form, name, message);
    if (Object.keys(errors).length) {
      const first = Object.keys(errors)[0];
      const input = form.elements.namedItem(first === 'image' ? (USE_API ? 'imageFile' : 'imageUrl') : first);
      if (input?.focus) input.focus();
      toast('Vui lòng kiểm tra các trường được đánh dấu.', true);
      return true;
    }
    return false;
  }

  function storeValues(form) {
    const data = new FormData(form);
    return {
      storeName: String(data.get('storeName') || '').trim(),
      representative: String(data.get('representative') || '').trim(),
      email: String(data.get('email') || form.elements.email?.value || '').trim(),
      phone: String(data.get('phone') || '').replace(/[\s.-]/g, ''),
      address: String(data.get('address') || '').trim(),
      description: String(data.get('description') || '').trim()
    };
  }
  function validateStore(values, needsTerms = false, form = null) {
    const errors = {};
    if (!values.storeName || values.storeName.length > 80 || (USE_API && values.storeName.length < 2)) errors.storeName = 'Nhập tên cửa hàng (2–80 ký tự).';
    if (!values.representative || values.representative.length > 80) errors.representative = 'Nhập họ và tên người đại diện.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = 'Email không đúng định dạng.';
    if (!/^(0\d{9}|\+84\d{9}|84\d{9})$/.test(values.phone)) errors.phone = 'Số điện thoại Việt Nam phải có dạng 0xxxxxxxxx hoặc +84xxxxxxxxx.';
    if (!values.address || values.address.length > 200) errors.address = 'Nhập địa chỉ cửa hàng.';
    if (USE_API && values.description.length > 500) errors.description = 'Mô tả cửa hàng tối đa 500 ký tự.';
    if (needsTerms && !q('[name="terms"]', form)?.checked) errors.terms = 'Cần đồng ý điều khoản để tiếp tục.';
    return errors;
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      if (!file) { resolve(''); return; }
      if (!['image/png','image/jpeg','image/webp'].includes(file.type)) { reject(new Error('Chỉ hỗ trợ JPG, PNG, WebP.')); return; }
      if (file.size > 5 * 1024 * 1024) { reject(new Error('Ảnh gốc vượt quá 5 MB.')); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Không đọc được file ảnh.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('File ảnh không hợp lệ.'));
        img.onload = () => {
          const scale = Math.min(1, 800 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const context = canvas.getContext('2d');
          if (!context) { reject(new Error('Không xử lý được ảnh.')); return; }
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.74));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  let originSeq = 0, originChanged = false;
  const pickup = () => ({
    provinceId: Number(q('#sc-province').value),
    districtId: Number(q('#sc-district').value),
    wardCode: q('#sc-ward').value
  });
  async function pickupOptions(start, saved = null) {
    const seq = ++originSeq;
    const note = q('#sc-origin-note');
    const use = q('#sc-pickup').checked;
    q('#sc-origin-fields').hidden = !use;
    const levels = [
      ['province','provinces','provinceId','provinceName'],
      ['district','districts','districtId','districtName'],
      ['ward','wards','wardCode','wardName']
    ];
    for (const [key] of levels.slice(start)) {
      const el = q('#sc-'+key);
      el.disabled = true;
      el.replaceChildren(new Option('Chọn khu vực',''));
    }
    note.textContent = use ? '' : 'Đang dùng điểm gửi chung của WeBuy.';
    if (!use) return;
    try {
      for (const [key,action,id,label] of levels.slice(start)) {
        const el = q('#sc-'+key);
        const dest = pickup();
        if ((key==='district' && !dest.provinceId) || (key==='ward' && !dest.districtId)) break;
        note.textContent = 'Đang tải danh sách GHN…';
        const {data} = await API.checkout.shipping(action,{province_id:dest.provinceId,district_id:dest.districtId});
        if (seq !== originSeq) return;
        for (const row of data) el.add(new Option(row[label],String(row[id])));
        el.disabled = false;
        if (saved) el.value = String(saved[id]);
        note.textContent = '';
        if (!saved) break;
      }
    } catch (error) {
      if (seq === originSeq) note.textContent = errorText(error);
    }
  }
  if (USE_API) {
    q('#sc-origin').hidden = false;
    q('#sc-parcel').hidden = false;
    q('#sc-origin').addEventListener('change', e => {
      originChanged = true;
      const index = ['sc-pickup','sc-province','sc-district','sc-ward'].indexOf(e.target.id);
      if (index >= 0) void pickupOptions(index);
    });
  }

  function fillStoreForm() {
    if (USE_API) {
      originChanged = false;
      q('#sc-pickup').checked = Boolean(shop.origin);
      void pickupOptions(0, shop.origin);
    }
    const form = q('#sc-store-form');
    for (const key of ['storeName','representative','email','phone','address','description']) {
      if (form.elements[key]) form.elements[key].value = shop?.[key] || '';
    }
  }
  function updateIdentity() {
    q('#sc-shop-header-name').textContent = shop.storeName;
    q('#sc-public-store').href = 'seller-store.html?id=' + encodeURIComponent(shop.id);
    q('#sc-welcome-name').textContent = shop.storeName;
    q('#sc-shop-avatar').src = picture(shop.logo || '');
  }

  // Các trường chỉ có ở một chế độ: API có tồn kho, không có URL ảnh ngoài và thời hạn nhóm do người mua chọn
  function setupMode() {
    const select = q('#sc-p-category');
    select.innerHTML = '<option value="">-- Chọn danh mục --</option>' + categories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    const stockField = q('#sc-p-stock')?.closest('.sc-field');
    if (stockField) stockField.hidden = !USE_API;
    if (!USE_API) return;
    q('#sc-p-duration').closest('.sc-field').hidden = true;
    q('#sc-p-image-url').hidden = true;
    q('label[for="sc-p-image-url"]').hidden = true;
    const help = q('#sc-p-image-file').closest('.sc-field').querySelector('.sc-help');
    if (help) help.textContent = 'Tải ảnh JPG/PNG/WebP (tối đa 5 MB). Ảnh được nén và lưu trên máy chủ WeBuy khi bạn lưu sản phẩm.';
    q('#sc-p-min').max = String(MAX_MEMBERS);
    for (const id of ['#sc-reg-email', '#sc-store-email']) {
      const input = q(id);
      input.readOnly = true;
      input.title = 'Email đăng nhập của tài khoản';
    }
    for (const id of ['#sc-reg-description', '#sc-store-description']) q(id).maxLength = 500;
    const terms = q('#sc-reg-terms + span');
    if (terms) terms.innerHTML = 'Tôi đồng ý với <a href="policy.html#seller">điều khoản sử dụng</a> của WeBuy. *';
  }

  const registrationDefaults = { email: '', representative: '' };

  function activate(welcome = false) {
    if (!shop) {
      q('#sc-app').hidden = true;
      q('#sc-onboarding').hidden = false;
      q('#sc-intro').hidden = false;
      q('#sc-registration').hidden = true;
      if (needsLogin) q('#sc-start-registration').textContent = 'Đăng nhập để đăng ký người bán →';
      return;
    }
    q('#sc-app').hidden = false;
    q('#sc-onboarding').hidden = true;
    updateIdentity();
    fillStoreForm();
    switchView('overview');
    if (welcome) toast('Chào mừng đến WeBuy Seller Center!');
  }

  /* ---------- P1-01: Đơn hàng của cửa hàng (chỉ chế độ Supabase: seller_list_orders + update_order_fulfillment) ---------- */
  const ORDER_LABEL = { PENDING: 'Chờ thanh toán', PAID_DEMO: 'Đã thanh toán', PAID: 'Đã thanh toán', CANCELLED: 'Đã hủy', REFUNDED_DEMO: 'Đã hoàn tiền' };
  const delivery = window.WeBuyShipping;
  let orderRequest = 0;
  let sellerOrders = null;
  // seller_list_orders đã lọc các dòng của shop, kể cả đơn nhiều gian hàng.
  function salesRows(orders) {
    return orders.filter(o=>['PAID','PAID_DEMO'].includes(o.status)).map(o=>[
      o.id,new Date(o.createdAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}),o.status,
      (o.items||[]).reduce((sum,item)=>sum+Number(item.lineTotal ?? item.unitPrice*item.quantity),0)
    ]);
  }
  function showSales(orders) {
    const rows=salesRows(orders), total=rows.reduce((sum,row)=>sum+row[3],0);
    const metrics=[['Tiền hàng',money(total)],['Đơn đã trả',rows.length],['Trung bình mỗi đơn',rows.length?money(Math.round(total/rows.length)):'—']];
    q('#sc-sales').innerHTML='<div class="sc-stats">'+metrics.map(([label,value])=>`<article class="sc-stat"><span>${label}</span><strong>${value}</strong></article>`).join('')+'</div>';
  }
  const exportSales=q('#sc-export-sales'), refreshSales=q('#sc-reload-sales');
  const salesNote=q('#sc-sales-note');
  exportSales.onclick=()=>{
    if(!sellerOrders || exportSales.disabled) return;
    try {
      const rows=salesRows(sellerOrders);
      window.WeBuyCSV('webuy-doanh-thu-'+new Date().toISOString().slice(0,10),[
        ['Mã đơn','Ngày tạo (giờ Việt Nam)','Trạng thái','Tiền hàng trước giảm giá (đ)'],...rows
      ]);
      salesNote.textContent='Đã tạo báo cáo gồm '+rows.length+' đơn đã thanh toán.';
    } catch {
      salesNote.textContent='Không tạo được tệp CSV. Vui lòng tải lại trang và thử lại.';
    }
  };
  refreshSales.addEventListener('click',()=>void loadOrders());
  async function loadOrders() {
    if (!USE_API) return;
    q('#sc-revenue').hidden=false;
    refreshSales.disabled=exportSales.disabled=true;
    refreshSales.textContent='Đang tải…';
    salesNote.textContent='';
    q('#sc-sales').textContent='Đang cập nhật…';
    const box = q('#sc-orders-list');
    if (!sellerOrders) box.innerHTML = '<p class="sc-empty">Đang tải đơn hàng…</p>';
    const request=++orderRequest;
    try {
      const orders=await API.fulfillment.sellerOrders(100);
      if (request!==orderRequest) return;
      sellerOrders = orders;
      showSales(orders);
      const paid=salesRows(orders).length;
      exportSales.disabled=!paid;
      salesNote.textContent='Cập nhật lúc '+new Date().toLocaleTimeString('vi-VN')+
        (paid?' · '+paid+' đơn có thể xuất':' · Chưa có đơn đã thanh toán để xuất báo cáo.');
      delivery.watch(box,orders,loadOrders,()=>request===orderRequest && !q('#sc-view-orders').hidden);
      renderOrders();
    }
    catch (error) { if (request!==orderRequest) return; sellerOrders=null; exportSales.disabled=true; salesNote.textContent=errorText(error); q("#sc-sales").textContent="Chưa tải được doanh thu."; box.innerHTML = `<p class="sc-empty" role="alert">${esc(errorText(error))}</p>`; }
    finally {
      if(request===orderRequest) {
        refreshSales.disabled=false;
        refreshSales.textContent='Cập nhật';
      }
    }
  }
  function renderOrders() {
    const box = q('#sc-orders-list');
    if (!box || !sellerOrders) return;
    const filter = q('#sc-order-filter').value;
    const mine = new Set(items.map(p => String(p.id)));
    const list = sellerOrders.filter(o => filter === 'all'
      || (filter === 'todo' && (delivery.next(o).length || delivery.needsWaybill(o)))
      || delivery.state(o) === filter
      || (filter === 'CANCELLED' && ['CANCELLED', 'REFUNDED_DEMO'].includes(o.status))
      || o.status === filter);
    box.innerHTML = list.length ? list.map(o => {
      const lines = (o.items || []).filter(it => mine.size === 0 || mine.has(String(it.productId)));
      return `<article class="sc-group-card sc-order-card"><div class="sc-group-card-head"><div><h3>Đơn ${esc(o.id)}</h3>
          <p>${new Date(o.createdAt).toLocaleString('vi-VN')} · Khách: ${esc(o.buyer || o.shipping?.name || '–')}</p></div>
          <span class="sc-badge">${esc(ORDER_LABEL[o.status] || o.status)}</span></div>
        <ul class="sc-order-lines">${lines.map(it => `<li>${esc(it.name)} × ${Number(it.quantity) || 1} · ${money(it.lineTotal ?? it.unitPrice)}${it.kind === 'group' ? ' · mua chung' : ''}</li>`).join('')}</ul>
        <p>${o.canManageShipment===false ? 'Đơn nhiều shop · Admin quản lý vận đơn chung' : 'Tổng đơn '+money(o.total)}
          · Phí khách trả ${money(o.shippingFee)}${o.shipping?.address ? ' · '+esc(o.shipping.address) : ''}</p>
        ${delivery.progress(o)}
        ${delivery.summary(o)}${delivery.controls(o,true)}</article>`;
    }).join('') : '<p class="sc-empty">Chưa có đơn hàng thuộc bộ lọc này.</p>';
  }
  async function advanceOrder(btn) {
    const {scShip,next,syncGhn}=btn.dataset;
    if (scShip && !confirm(delivery.confirmation(scShip,next))) return;
    try {
      await API.ui.withLoading(btn, () => syncGhn ? API.shipping.syncStatus(syncGhn) :
        API.fulfillment.update(scShip,next), 'Đang cập nhật…');
      toast(syncGhn ? 'Đã đồng bộ trạng thái từ GHN.' : 'Đã cập nhật giao hàng.');
      await loadOrders();
    } catch (error) {
      toast(errorText(error),true);
      if ([403,409].includes(error.status)) await loadOrders();
    }
  }
  if (USE_API) {
    const navOrders = q('[data-sc-view="orders"]');
    if (navOrders) navOrders.hidden = false;
    q('#sc-order-filter')?.addEventListener('change', renderOrders);
    q('#sc-refresh-orders')?.addEventListener('click', () => void loadOrders());
    document.addEventListener('click', e => { const b = e.target.closest('[data-sc-ship],#sc-orders-list [data-sync-ghn]'); if (b) void advanceOrder(b); });
  }

  function switchView(view) {
    const choices = ['overview','products','editor','groups','store'].concat(USE_API ? ['orders'] : []);
    if (!choices.includes(view)) return;
    if (view === 'editor' && !editingId) resetEditor();
    choices.forEach(name => q('#sc-view-' + name).hidden = name !== view);
    qa('[data-sc-view]').forEach(btn => {
      const active = btn.dataset.scView === view;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
    });
    q('#sc-app').classList.remove('sidebar-open');
    q('#sc-menu-toggle').setAttribute('aria-expanded', 'false');
    refreshViews();
    if (view === 'orders' || view === 'overview') void loadOrders();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function productValues(form) {
    const data = new FormData(form);
    const url = USE_API ? '' : String(data.get('imageUrl') || '').trim();
    const current = items.find(item => item.id === editingId);
    const image = pendingImage || url || current?.image || '';
    return {
      name: String(data.get('name') || '').trim(),
      category: String(data.get('category') || ''),
      image,
      description: String(data.get('description') || '').trim(),
      retail: asInt(data.get('retail')),
      group: asInt(data.get('group')),
      minMembers: asInt(data.get('minMembers')),
      groupDurationHours: asInt(data.get('groupDurationHours')),
      parcel: Object.fromEntries(['weight','length','width','height'].map(k=>[k,Number(data.get(k))])),
      stock: asInt(data.get('stock'))
    };
  }
  function validateProduct(value, draft = false) {
    const errors = {};
    // Backend luôn cần danh mục, giá, số người và tồn kho kể cả với bản nháp; ảnh và mô tả được bỏ trống
    const loose = draft && !USE_API;
    if (!value.name || value.name.length > 120 || (USE_API && value.name.length < 2)) errors.name = 'Nhập tên sản phẩm (2–120 ký tự).';
    if (!loose || value.category) if (!categories.includes(value.category)) errors.category = 'Vui lòng chọn danh mục có sẵn.';
    if (!draft || value.image) {
      const okImage = USE_API ? Boolean(value.image) : isPicture(value.image);
      if (!okImage) errors.image = USE_API ? 'Cần tải ảnh sản phẩm lên.' : 'Cần tải ảnh lên hoặc nhập URL ảnh bắt đầu bằng http:// hoặc https://.';
    }
    if (!draft || value.description) if (!value.description || value.description.length > 2000) errors.description = 'Nhập mô tả sản phẩm.';
    if (!loose || Number.isFinite(value.retail)) if (!Number.isSafeInteger(value.retail) || value.retail <= 0 || value.retail > 100000000000) errors.retail = 'Giá mua lẻ phải là số nguyên lớn hơn 0.';
    if (!loose || Number.isFinite(value.group)) if (!Number.isSafeInteger(value.group) || value.group <= 0 || value.group > 100000000000) errors.group = 'Giá mua chung phải là số nguyên lớn hơn 0.';
    if (Number.isFinite(value.retail) && Number.isFinite(value.group) && value.group > value.retail) errors.group = 'Giá mua chung không được cao hơn giá mua lẻ.';
    if (!loose || Number.isFinite(value.minMembers)) if (!Number.isInteger(value.minMembers) || value.minMembers < 2 || value.minMembers > MAX_MEMBERS) errors.minMembers = `Số thành viên tối thiểu phải là số nguyên từ 2 đến ${MAX_MEMBERS.toLocaleString('vi-VN')}.`;
    if (USE_API) {
      // Form gửi parcel dạng đối tượng; sản phẩm tải từ API lưu từng kích thước riêng.
      const parcel = value.parcel ?? {
        weight: value.weight, length: value.length, width: value.width, height: value.height
      };
      for (const key of ['weight', 'length', 'width', 'height']) {
        const n = parcel[key];
        const max = key === 'weight' ? 50000 : 200;
        if (!Number.isInteger(n) || n < 1 || n > max) errors[key] = 'Nhập số nguyên từ 1 đến ' + max + '.';
      }
      if (!Number.isInteger(value.stock) || value.stock < 0 || value.stock > 100000) errors.stock = 'Tồn kho là số nguyên từ 0 đến 100.000.';
    } else if (!draft || Number.isFinite(value.groupDurationHours)) {
      if (![12,24,48,72,168].includes(value.groupDurationHours)) errors.groupDurationHours = 'Chọn thời hạn hợp lệ.';
    }
    return errors;
  }

  function renderSavings() {
    const form = q('#sc-product-form');
    const values = productValues(form);
    const el = q('#sc-savings');
    if (values.retail > 0 && values.group > 0 && values.group <= values.retail && Number.isInteger(values.minMembers) && values.minMembers >= 2) {
      const saving = values.retail - values.group;
      const percent = Math.round(saving / values.retail * 100);
      el.textContent = `Người mua tiết kiệm ${money(saving)} (${percent}%) khi tham gia nhóm đủ ${values.minMembers} thành viên.`;
    } else {
      el.textContent = 'Nhập giá mua lẻ, giá mua chung và số thành viên để xem mức tiết kiệm.';
    }
    const preview = q('#sc-image-preview');
    const src = USE_API ? (values.image ? picture(values.image) : '') : (isPicture(values.image) ? values.image : '');
    preview.hidden = !src;
    if (src && preview.getAttribute('src') !== src) preview.src = src;
  }

  function resetEditor() {
    editingId = null;
    pendingImage = '';
    const form = q('#sc-product-form');
    form.reset();
    clearErrors(form);
    q('#sc-editor-title').textContent = 'Đăng sản phẩm mới';
    q('#sc-publish').textContent = 'Đăng sản phẩm';
    q('#sc-p-duration').value = '24';
    renderSavings();
  }
  function editProduct(id) {
    const item = items.find(p => p.id === id);
    if (!item) { toast('Không tìm thấy sản phẩm.', true); return; }
    editingId = id;
    pendingImage = '';
    const form = q('#sc-product-form');
    form.reset(); clearErrors(form);
    for (const key of ['name','category','description','retail','group','minMembers','groupDurationHours','stock','weight','length','width','height']) {
      const field = form.elements.namedItem(key); if (field) field.value = item[key] ?? '';
    }
    q('#sc-p-image-url').value = !USE_API && /^https?:\/\//i.test(item.image) ? item.image : '';
    q('#sc-editor-title').textContent = 'Chỉnh sửa sản phẩm';
    q('#sc-publish').textContent = 'Lưu & hiển thị sản phẩm';
    renderSavings();
    switchView('editor');
  }

  let saving = false;
  async function persistProduct(status, draft = false) {
    if (saving) return;
    const form = q('#sc-product-form');
    const values = productValues(form);
    if (reportErrors(form, validateProduct(values, draft))) return;
    saving = true;
    const buttons = qa('#sc-publish, #sc-save-draft');
    buttons.forEach(b => { b.disabled = true; });
    try {
      const saved = await backend.saveProduct(values, status, editingId);
      // DigiMar 17/12: sản phẩm mới phải chờ admin duyệt (máy chủ giữ ở bản nháp + chờ duyệt)
      const waiting = status === 'published' && saved && saved.status !== 'published';
      toast(status === 'draft' ? 'Đã lưu bản nháp.' : waiting
        ? 'Đã gửi sản phẩm cho admin duyệt. Sản phẩm sẽ lên sàn ngay khi được duyệt.'
        : 'Đã đăng/lưu sản phẩm thành công! Sản phẩm đã kết nối với Kênh người mua.');
      resetEditor();
      await reload();
      switchView('products');
    } catch (error) {
      toast(errorText(error), true);
    } finally {
      saving = false;
      buttons.forEach(b => { b.disabled = false; });
    }
  }

  function groupMeta(g) {
    const need = Math.max(2, Number(g.need) || 2);
    let count, state;
    if (g.status) { // nhóm từ API: trạng thái do máy chủ tính
      count = Number(g.count) || 0;
      state = g.status === 'COMPLETED' || (['OPEN','FULL'].includes(g.status) && count >= need) ? 'success' : ['OPEN','FULL'].includes(g.status) && now() < g.endsAt ? 'open' : 'expired';
    } else {
      count = Math.max(0, Number(g.demoCount) || 0) + (Array.isArray(g.members) ? g.members.length : 0);
      state = count >= need ? 'success' : now() >= Number(g.endsAt) ? 'expired' : 'open';
    }
    return {need,count,state,progress:Math.min(100,Math.round(count/need*100)),left:Math.max(0,Math.ceil((Number(g.endsAt) - now())/3600000))};
  }
  const myGroups = () => groups.slice().sort((a,b) => (Number(b.createdAt)||Number(b.endsAt)||0)-(Number(a.createdAt)||Number(a.endsAt)||0));
  const sortedItems = () => items.slice().sort((a,b)=>(Number(b.updatedAt)||0)-(Number(a.updatedAt)||0));

  function renderProductRow(p, recent = false) {
    const status = p.approval === 'pending' ? 'pending' : p.approval === 'rejected' && p.status !== 'published' ? 'rejected' : (p.status || 'draft');
    const info = `${money(p.retail)} lẻ · ${money(p.group)} mua chung` + (USE_API ? ` · Còn ${p.stock}` : '');
    const actions = `<button type="button" class="sc-small-btn" data-sc-edit="${esc(p.id)}">Chỉnh sửa</button>
      ${status === 'published' ? `<button type="button" class="sc-small-btn danger" data-sc-toggle="${esc(p.id)}">Ẩn</button>` : status === 'hidden' ? `<button type="button" class="sc-small-btn" data-sc-toggle="${esc(p.id)}">Hiện lại</button>` : ''}
      ${status === 'published' ? `<a class="sc-small-btn" target="_blank" rel="noopener noreferrer" href="product-detail.html?id=${encodeURIComponent(p.id)}">Xem bên mua ↗</a>` : ''}`;
    return `<article class="sc-product-line"><img data-product-image="${esc(p.id)}" src="${esc(picture(p.image))}" alt="Ảnh ${esc(p.name)}" loading="lazy"><div class="sc-product-info"><strong>${esc(p.name || 'Chưa có tên')}</strong><small>${esc(p.category || 'Chưa chọn danh mục')} · ${info}</small><small><span class="sc-state" data-state="${esc(status)}">${statusLabel(status)}</span></small>${status === 'rejected' && p.approvalNote ? `<small class="sc-reject-note">Lý do: ${esc(p.approvalNote)} — sửa rồi bấm Đăng sản phẩm để gửi duyệt lại.</small>` : ''}</div><div class="sc-product-actions">${recent ? `<button type="button" class="sc-small-btn" data-sc-edit="${esc(p.id)}">Chỉnh sửa</button>` : actions}</div></article>`;
  }
  function renderGroupCard(g) {
    const p = items.find(item => item.id === g.productId);
    if (!p) return '';
    const data = groupMeta(g);
    const label = data.state === 'open' ? `Còn khoảng ${data.left} giờ` : data.state === 'success' ? 'Đã đạt mức tối thiểu' : 'Đã hết thời gian';
    return `<article class="sc-group-card"><div class="sc-group-card-head"><div><h3>${esc(p.name)}</h3><p>Mã nhóm: ${esc(g.id)}</p></div><span class="sc-state" data-state="${data.state}">${statusLabel(data.state)}</span></div><p><strong>${data.count}/${data.need}</strong> đã thanh toán · ${Math.max(0,data.need-(g.occupied ?? data.count))} slot còn trống · ${label}</p><div class="sc-progress" role="img" aria-label="Tiến độ ${data.progress}%"><span style="width:${data.progress}%"></span></div><div class="sc-group-foot"><small class="sc-muted">${data.progress}% mục tiêu</small><button class="sc-small-btn" type="button" data-sc-group="${esc(g.id)}">Xem chi tiết →</button></div></article>`;
  }

  function renderOverview() {
    const list = sortedItems();
    const mine = myGroups();
    q('#sc-stat-total').textContent = list.length;
    q('#sc-stat-visible').textContent = list.filter(p=>p.status==='published').length;
    q('#sc-stat-open').textContent = mine.filter(g=>groupMeta(g).state==='open').length;
    q('#sc-stat-success').textContent = mine.filter(g=>groupMeta(g).state==='success').length;
    q('#sc-notification-count').textContent = mine.filter(g=>groupMeta(g).state==='open').length;
    q('#sc-recent-products').innerHTML = list.length ? list.slice(0,5).map(p=>renderProductRow(p,true)).join('') : '<p class="sc-empty">Chưa có sản phẩm. Nhấn “Đăng sản phẩm mới” để bắt đầu.</p>';
    q('#sc-recent-groups').innerHTML = mine.length ? mine.slice(0,4).map(renderGroupCard).join('') : '<p class="sc-empty">Chưa có nhóm mua liên quan. Người mua có thể tạo nhóm tại trang chi tiết sản phẩm đã đăng.</p>';
  }
  function renderMyProducts() {
    const keyword = q('#sc-product-search').value.trim().toLocaleLowerCase('vi-VN');
    const filter = q('#sc-product-filter').value;
    const filtered = sortedItems().filter(p=>(filter==='all'||p.status===filter) && `${p.name} ${p.category}`.toLocaleLowerCase('vi-VN').includes(keyword));
    q('#sc-products-list').innerHTML = filtered.length ? filtered.map(p=>renderProductRow(p)).join('') : '<p class="sc-empty">Không có sản phẩm phù hợp. Thử đổi bộ lọc hoặc đăng sản phẩm mới.</p>';
  }
  function renderGroups() {
    const filter = q('#sc-group-filter').value;
    const list = myGroups().filter(g=>filter==='all'||groupMeta(g).state===filter);
    q('#sc-groups-list').innerHTML = list.length ? list.map(renderGroupCard).join('') : '<p class="sc-empty">Chưa có nhóm mua thuộc bộ lọc này.</p>';
  }
  function refreshViews() { if (!shop) return; renderOverview(); renderMyProducts(); renderGroups(); }

  async function setVisibility(id) {
    const p = items.find(x=>x.id===id);
    if (!p) return;
    let next;
    if (p.status === 'hidden') {
      const errors = validateProduct(p);
      if (Object.keys(errors).length) { toast('Sản phẩm chưa đủ thông tin để công khai. Hãy chỉnh sửa trước.', true); editProduct(id); return; }
      next = 'published';
    } else if (p.status === 'published') next = 'hidden';
    else return;
    try {
      await backend.setStatus(id, next);
      await reload();
      toast(next === 'published' ? 'Đã hiển thị lại sản phẩm trên Kênh người mua.' : 'Đã ẩn sản phẩm khỏi Kênh người mua.');
    } catch (error) { toast(errorText(error), true); }
  }

  function previewProduct() {
    const values = productValues(q('#sc-product-form'));
    if (reportErrors(q('#sc-product-form'), validateProduct(values))) return;
    const root = q('#sc-modal-root');
    const extra = USE_API ? `Tồn kho: <strong>${values.stock}</strong>` : `Thời hạn: <strong>${durationLabel(values.groupDurationHours)}</strong>`;
    root.innerHTML = `<div class="sc-modal-backdrop" role="presentation"><section class="sc-modal" role="dialog" aria-modal="true" aria-label="Xem trước sản phẩm"><button type="button" class="sc-modal-close" data-sc-close aria-label="Đóng">×</button><img src="${esc(picture(values.image))}" alt="Ảnh sản phẩm"><span class="sc-eyebrow">${esc(values.category)}</span><h2>${esc(values.name)}</h2><p>${esc(values.description)}</p><div class="sc-preview-prices"><div>Giá mua lẻ<br><strong>${money(values.retail)}</strong></div><div>Giá mua chung<br><strong>${money(values.group)}</strong></div></div><p>Giá nhóm từ <strong>${values.minMembers} người</strong> · ${extra}</p><button class="sc-btn sc-btn-primary" type="button" data-sc-close>Đóng xem trước</button></section></div>`;
    q('.sc-modal-close', root).focus();
  }
  function groupDetail(id) {
    const g = groups.find(x=>x.id===id);
    if (!g) return;
    const p = items.find(item=>item.id===g.productId);
    const {need,count,state,left} = groupMeta(g);
    const started = g.createdAt ? `<p><strong>Khởi tạo:</strong> ${esc(new Date(Number(g.createdAt)).toLocaleString('vi-VN'))}</p>` : '';
    const end = new Date(Number(g.endsAt)||now()).toLocaleString('vi-VN');
    q('#sc-modal-root').innerHTML = `<div class="sc-modal-backdrop"><section class="sc-modal" role="dialog" aria-modal="true" aria-label="Chi tiết nhóm mua"><button class="sc-modal-close" type="button" data-sc-close aria-label="Đóng">×</button><span class="sc-eyebrow">NHÓM MUA LIÊN QUAN</span><h2>${esc(p?.name||'Sản phẩm')}</h2><p><strong>Mã nhóm:</strong> ${esc(g.id)}</p><p><strong>Trạng thái:</strong> ${statusLabel(state)}</p><p><strong>Thành viên:</strong> ${count}/${need} đã thanh toán</p><p><strong>Slot còn trống:</strong> ${Math.max(0,need-(g.occupied ?? count))}</p>${started}<p><strong>Kết thúc dự kiến:</strong> ${esc(end)}</p><p>${state==='open'?`Còn khoảng ${left} giờ để đạt điều kiện mua chung.`:state==='success'?'Nhóm đã đủ số lượng thành viên tối thiểu.':'Nhóm đã quá thời hạn mà chưa đủ người.'}</p>${p?.status === 'published' ? `<a class="sc-btn sc-btn-primary" href="product-detail.html?id=${encodeURIComponent(p.id)}&group=${encodeURIComponent(g.id)}#group-${encodeURIComponent(g.id)}">Xem nhóm trên WeBuy</a>` : ''}<button class="sc-btn sc-btn-secondary" type="button" data-sc-close>Đóng</button></section></div>`;
    q('.sc-modal-close', q('#sc-modal-root')).focus();
  }

  /* ================================================================== SỰ KIỆN */
  q('#sc-start-registration').addEventListener('click',()=>{
    if (needsLogin) { location.href = 'login.html?' + new URLSearchParams({ next: 'seller-center.html' }); return; }
    q('#sc-intro').hidden=true;q('#sc-registration').hidden=false;
    const form = q('#sc-register-form');
    if (USE_API) {
      form.elements.email.value ||= registrationDefaults.email;
      form.elements.representative.value ||= registrationDefaults.representative;
    }
    q('#sc-reg-store').focus();
  });
  q('#sc-back-intro').addEventListener('click',()=>{q('#sc-registration').hidden=true;q('#sc-intro').hidden=false;});
  q('#sc-register-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = storeValues(form);
    const errors = validateStore(values, true, form);
    if (reportErrors(form, errors)) return;
    const submit = q('[type="submit"]', form);
    submit.disabled = true;
    let logo = '';
    try {
      const logoFile = form.elements.logo.files[0];
      logo = logoFile ? await compressImage(logoFile) : '';
    } catch (error) { setError(form, 'logo', error.message); toast(error.message,true); submit.disabled = false; return; }
    try {
      shop = await backend.register(values, logo);
      await reload();
      activate();
      toast('Đăng ký người bán thành công! Chào mừng đến với WeBuy Seller Center.');
    } catch (error) { toast(errorText(error), true); }
    finally { submit.disabled = false; }
  });
  q('#sc-store-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = storeValues(form);
    if (reportErrors(form, validateStore(values))) return;
    if (USE_API && originChanged) {
      values.origin = q('#sc-pickup').checked ? pickup() : null;
      if (values.origin && (!values.origin.provinceId || !values.origin.districtId || !values.origin.wardCode)) {
        toast('Chọn đủ ba cấp địa chỉ gửi hàng GHN.',true);
        return;
      }
    }
    const submit = q('[type="submit"]', form);submit.disabled=true;
    let logo = '';
    try {
      const file = form.elements.logo.files[0];
      logo = file ? await compressImage(file) : '';
    } catch (error) { setError(form,'logo',error.message);toast(error.message,true); submit.disabled=false; return; }
    try {
      shop = await backend.updateShop(values, logo);
      form.elements.logo.value = '';
      updateIdentity();fillStoreForm();toast('Đã cập nhật thông tin cửa hàng.');
    } catch (error) { toast(errorText(error), true); }
    finally { submit.disabled=false; }
  });

  q('#sc-product-form').addEventListener('submit', event => {event.preventDefault();persistProduct('published');});
  q('#sc-save-draft').addEventListener('click',()=>persistProduct('draft',true));
  q('#sc-product-preview').addEventListener('click',previewProduct);
  q('#sc-product-form').addEventListener('input',event=>{
    if (event.target.name) setError(q('#sc-product-form'),event.target.name,'');
    renderSavings();
  });
  q('#sc-p-image-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    pendingImage = '';
    try { pendingImage = await compressImage(file);setError(q('#sc-product-form'),'imageFile','');setError(q('#sc-product-form'),'image','');renderSavings();toast('Đã tải ảnh. Nhấn “Đăng sản phẩm” để lưu.'); }
    catch(error) {setError(q('#sc-product-form'),'imageFile',error.message);toast(error.message,true);event.target.value='';renderSavings();}
  });
  q('#sc-product-search').addEventListener('input',renderMyProducts);
  q('#sc-product-filter').addEventListener('change',renderMyProducts);
  q('#sc-group-filter').addEventListener('change',renderGroups);
  q('#sc-refresh-groups').addEventListener('click', async ()=>{
    try { await reload(); toast(USE_API ? 'Đã cập nhật dữ liệu nhóm mua từ máy chủ.' : 'Đã cập nhật dữ liệu nhóm mua trên trình duyệt.'); }
    catch (error) { toast(errorText(error), true); }
  });
  q('#sc-notification').addEventListener('click',()=>switchView('groups'));
  q('#sc-menu-toggle').addEventListener('click',()=>{
    const app = q('#sc-app');
    app.classList.toggle('sidebar-open');
    q('#sc-menu-toggle').setAttribute('aria-expanded',String(app.classList.contains('sidebar-open')));
  });
  document.addEventListener('click',event=>{
    const btn = event.target.closest('[data-sc-view],[data-sc-go],[data-sc-edit],[data-sc-toggle],[data-sc-group],[data-sc-close]');
    if (btn) {
      if (btn.dataset.scView) {if(btn.dataset.scView==='editor')resetEditor();switchView(btn.dataset.scView);}
      else if (btn.dataset.scGo) {if(btn.dataset.scGo==='editor')resetEditor();switchView(btn.dataset.scGo);}
      else if (btn.dataset.scEdit) editProduct(btn.dataset.scEdit);
      else if (btn.dataset.scToggle) setVisibility(btn.dataset.scToggle);
      else if (btn.dataset.scGroup) groupDetail(btn.dataset.scGroup);
      else if (btn.hasAttribute('data-sc-close')) q('#sc-modal-root').innerHTML='';
    }
    if (event.target.classList.contains('sc-modal-backdrop')) q('#sc-modal-root').innerHTML='';
  });
  document.addEventListener('keydown',event=>{if(event.key==='Escape' && q('#sc-modal-root').innerHTML)q('#sc-modal-root').innerHTML='';});
  const quietReload = () => reload().catch(error => console.warn('Seller Center: chưa tải lại được dữ liệu', error));
  document.addEventListener('webuy:lan-state', quietReload);
  window.addEventListener('pageshow', event => { if (shop && event.persisted) quietReload(); });
  setInterval(() => {
    if (!shop || document.hidden) return;
    if (USE_API) reload({ products: false }).catch(() => {}); // cập nhật tiến độ nhóm mua
    else { renderOverview(); renderGroups(); }
  }, 60000);

  /* ================================================================== KHỞI ĐỘNG */
  const watchChanges = () => backend.watch(async signedChange => {
    if (signedChange) { location.reload(); return; }
    try {
      const state = await backend.init();
      shop = state.shop || null;
      if (shop) { updateIdentity(); await reload(); }
    } catch (error) { console.warn(error); }
  });

  async function start() {
    try {
      const state = await backend.init();
      needsLogin = !!state.needsLogin;
      shop = state.shop || null;
      categories = state.categories || LOCAL_CATEGORIES;
      Object.assign(registrationDefaults, state.defaults || {});
      setupMode();
      if (shop) await reload();
      activate(!!shop);
      watchChanges();
    } catch (error) {
      setupMode();
      activate();
      toast(errorText(error), true);
    }
  }
  start();
})();
