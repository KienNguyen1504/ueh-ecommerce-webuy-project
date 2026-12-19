/* WeBuy | Lớp API dùng chung ở frontend (checklist: "Lớp API dùng chung ở frontend").
 *
 * Các trang chỉ gọi WeBuyAPI.<nhóm>.<hàm>(), không tự đọc localStorage làm dữ liệu thật,
 * không tự gọi fetch tới Supabase. Đổi giữa giả lập và backend thật ở js/api-config.js.
 *
 *   WeBuyAPI.auth          signUp, signIn, signOut, getSession, onChange
 *   WeBuyAPI.profile       get, update
 *   WeBuyAPI.products      search, get, categories
 *   WeBuyAPI.seller        register, myStore, updateStore, dashboard, listProducts, saveProduct, setStatus, uploadImage
 *   WeBuyAPI.stock         hold, release
 *   WeBuyAPI.groups        list, get, create, join, startCheckout, cancelReservation, cancel
 *   WeBuyAPI.cart          get, add, setQuantity, remove, merge
 *   WeBuyAPI.orders        place, get, list, payDemo, cancel, refundDemo
 *   WeBuyAPI.notifications list, markRead
 *   WeBuyAPI.wishlist      list, set, merge                       (QC V2, cần Supabase)
 *   WeBuyAPI.reviews       list, save, remove                     (QC V2, cần Supabase)
 *   WeBuyAPI.wallet        get, checkin, startGame, finishGame    (QC V2, cần Supabase)
 *   WeBuyAPI.checkout      quote, shippingZones                   (QC V2, cần Supabase)
 *   WeBuyAPI.payments      create, get, vnpay, sandboxPay                (QC V2, cần Supabase + Edge Function)
 *   WeBuyAPI.fulfillment   update, sellerOrders                   (QC V2, cần Supabase)
 *   WeBuyAPI.admin         dashboard, orders, users, products, saveProduct, uploadImage, vouchers, groups, reviews... (QC V2, role admin)
 *   WeBuyAPI.ui            withLoading, errorMessage
 *
 * Mọi hàm trả về Promise. Lỗi luôn là WeBuyAPI.ApiError { status, code, message }:
 *   0 = mất mạng, 400 = dữ liệu sai, 401 = chưa đăng nhập, 403 = không có quyền,
 *   404 = không tìm thấy, 409 = xung đột (hết hàng, sai trạng thái...), 429 = thao tác quá nhanh.
 * Cần nạp js/api-config.js trước file này. Chế độ mock cần thêm js/catalog-data.js.
 */
(() => {
  'use strict';

  const CONFIG = window.WEBUY_API_CONFIG || { mode: 'mock' };
  const MODE = (() => {
    // Trang quản trị đang dùng Supabase phải luôn kiểm tra phiên thật.
    if (CONFIG.mode === 'supabase' && typeof document !== 'undefined' &&
        (document.getElementById('admin-root') || (window.location?.pathname.endsWith('/login.html') &&
          new URLSearchParams(window.location.search).get('next') === 'admin.html'))) return 'supabase';
    if (window.WeBuyLan) return 'mock';
    try { return localStorage.getItem('webuy_api_mode') || CONFIG.mode || 'mock'; } catch { return CONFIG.mode || 'mock'; }
  })();
  const BUCKET = CONFIG.storageBucket || 'store-assets';
  const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

  /* ------------------------------------------------------------------ Lỗi chuẩn hóa */
  class ApiError extends Error {
    constructor(status, code, message) {
      super(message || code);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }
  const fail = (status, code, message) => { throw new ApiError(status, code, message); };

  const FRIENDLY = {
    0: 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại — giao dịch chưa được ghi nhận.',
    401: 'Bạn cần đăng nhập để tiếp tục.',
    403: 'Bạn không có quyền thực hiện thao tác này.',
    404: 'Không tìm thấy dữ liệu.',
    429: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
    500: 'Máy chủ đang gặp sự cố. Vui lòng thử lại sau.'
  };
  function errorMessage(err) {
    if (err instanceof ApiError) return err.message && err.message !== err.code ? err.message : (FRIENDLY[err.status] || 'Có lỗi xảy ra, vui lòng thử lại.');
    return FRIENDLY[500];
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  /* Gọi 1 thao tác có thử lại: chỉ thử lại khi mất mạng hoặc lỗi máy chủ (5xx),
   * và chỉ với thao tác an toàn khi lặp lại (đọc dữ liệu, hoặc có request id như đặt hàng). */
  async function run(name, fn, { retry = false } = {}) {
    const attempts = retry ? 3 : 1;
    for (let i = 0; i < attempts; i++) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) fail(0, 'OFFLINE', FRIENDLY[0]);
      try {
        return await fn();
      } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(0, 'NETWORK', FRIENDLY[0]);
        const transient = err.status === 0 || err.status >= 500;
        if (!transient || i === attempts - 1) {
          if (err.status >= 500) report(name, err);
          throw err;
        }
        await sleep(600 * (i + 1) * (i + 1));
      }
    }
  }

  /* ================================================================== SUPABASE (backend thật) */
  function loadSupabase() {
    if (window.supabase?.createClient) return Promise.resolve(window.supabase);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = CONFIG.supabaseJsUrl;
      s.async = true;
      s.onload = () => resolve(window.supabase);
      s.onerror = () => reject(new ApiError(0, 'SDK_LOAD_FAILED', 'Không tải được thư viện Supabase. Kiểm tra kết nối mạng.'));
      document.head.appendChild(s);
    });
  }

  function supabaseAdapter() {
    if (!CONFIG.supabaseUrl || !CONFIG.supabaseKey) {
      console.error('WeBuyAPI: chế độ supabase cần supabaseUrl và supabaseKey trong js/api-config.js');
    }
    const clientPromise = loadSupabase().then(sb => sb.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    }));

    // Đổi lỗi của Supabase/PostgREST sang ApiError. Migration trả SQLSTATE 'PT404' -> HTTP 404,
    // message = mã lỗi (VD OUT_OF_STOCK), details = câu tiếng Việt.
    function toApiError(error, httpStatus) {
      if (!error) return null;
      const code = String(error.code || '');
      if (/^PT\d{3}$/.test(code)) return new ApiError(Number(code.slice(2)), error.message, error.details || error.message);
      if (code === '42501') return new ApiError(httpStatus === 403 ? 403 : 401, 'AUTH_REQUIRED', FRIENDLY[401]);
      if (code === 'PGRST202') return new ApiError(404, 'RPC_NOT_FOUND', 'Backend chưa có chức năng này (chưa chạy migration?).');
      if (code === '23505') return new ApiError(409, 'DUPLICATE', 'Dữ liệu đã tồn tại.');
      if (code === '23514' || code === '22P02' || code === '22023') return new ApiError(400, 'INVALID_INPUT', 'Dữ liệu gửi lên không hợp lệ.');
      if (!httpStatus || error.name === 'TypeError' || /fetch|network/i.test(error.message || '')) return new ApiError(0, 'NETWORK', FRIENDLY[0]);
      return new ApiError(httpStatus >= 400 ? httpStatus : 500, code || 'SERVER_ERROR', error.message || FRIENDLY[500]);
    }

    async function rpc(fn, args = {}, { includeStatus = false } = {}) {
      const client = await clientPromise;
      const { data, error, status } = await client.rpc(fn, args);
      if (error) throw toApiError(error, status);
      // Invalidate other open wallets after a committed change. Never broadcast
      // credentials or balances, and never retry an order because signaling failed.
      if (['claim_daily_checkin', 'finish_game_session', 'place_order', 'cancel_order', 'refund_order_demo'].includes(fn)) {
        try {
          const channel = new BroadcastChannel('webuy-wallet-refresh');
          channel.postMessage('refresh');
          channel.close();
        } catch { /* Focus/visibility sync covers unsupported browsers. */ }
      }
      return includeStatus ? { data, status } : data;
    }

    const authError = error => {
      const msg = String(error?.message || '');
      if (/invalid login credentials/i.test(msg)) return new ApiError(400, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng.');
      if (/already registered|already exists/i.test(msg)) return new ApiError(409, 'EMAIL_TAKEN', 'Email này đã có tài khoản. Hãy đăng nhập.');
      if (/password/i.test(msg)) return new ApiError(400, 'WEAK_PASSWORD', 'Mật khẩu cần ít nhất 6 ký tự.');
      if (/email not confirmed/i.test(msg)) return new ApiError(403, 'EMAIL_NOT_CONFIRMED', 'Bạn cần xác nhận email trước khi đăng nhập.');
      if (/rate limit/i.test(msg)) return new ApiError(429, 'RATE_LIMITED', FRIENDLY[429]);
      return error?.status ? new ApiError(error.status, 'AUTH_ERROR', msg) : new ApiError(0, 'NETWORK', FRIENDLY[0]);
    };
    const sessionOf = s => s?.user ? { user: { id: s.user.id, email: s.user.email } } : null;

    return {
      client: () => clientPromise,
      rpc,
      toApiError,
      auth: {
        async getSession() { const c = await clientPromise; const { data } = await c.auth.getSession(); return sessionOf(data.session); },
        async signUp({ email, password, name, emailRedirectTo, referral }) {
          const c = await clientPromise;
          const { data, error } = await c.auth.signUp({
            email, password,
            options: { data: { full_name: name || '', ...(referral ? { webuy_ref: referral } : {}) }, emailRedirectTo: emailRedirectTo || new URL('login.html', location.href).href }
          });
          if (error) throw authError(error);
          return { session: sessionOf(data.session), needsConfirmation: !data.session };
        },
        async signIn({ email, password }) {
          const c = await clientPromise;
          const { data, error } = await c.auth.signInWithPassword({ email, password });
          if (error) throw authError(error);
          return sessionOf(data.session);
        },
        async signOut() { const c = await clientPromise; await c.auth.signOut(); },
        onChange(cb) { clientPromise.then(c => c.auth.onAuthStateChange((_e, s) => cb(sessionOf(s)))); }
      },
      async uploadImage(file, folder) {
        const store = await rpc('get_my_store');
        if (!store) fail(403, 'STORE_REQUIRED', 'Bạn cần đăng ký cửa hàng trước.');
        const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
        const path = `${store.id}/${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const c = await clientPromise;
        const { error } = await c.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new ApiError(Number(error.statusCode) || 400, 'UPLOAD_FAILED', 'Không tải được ảnh lên: ' + error.message);
        return path;
      },
      // BUG-06: ảnh admin vào thư mục admin/products (policy store_assets_admin_insert chỉ cho role admin)
      async uploadAdminImage(file) {
        const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[file.type];
        const path = `admin/products/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const c = await clientPromise;
        const { error } = await c.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw new ApiError(Number(error.statusCode) || 400, 'UPLOAD_FAILED', 'Không tải được ảnh lên: ' + error.message);
        return path;
      },
      imageBase: CONFIG.supabaseUrl ? `${CONFIG.supabaseUrl}/storage/v1/object/public/${BUCKET}/` : ''
    };
  }

  /* ================================================================== MOCK (giả lập trên trình duyệt)
   * Làm theo đúng hợp đồng API ở trên để demo cũ vẫn chạy khi chưa có Supabase.
   * Dữ liệu nằm ở localStorage của MÁY NÀY nên không đồng bộ giữa 2 trình duyệt — đó là việc của Supabase. */
  function mockAdapter() {
    const DB_KEY = 'webuy_mock_api_v1';
    const SESSION_KEY = 'webuy_mock_api_v1_session';
    const listeners = [];
    const delay = () => sleep(120 + Math.random() * 120); // giả lập độ trễ mạng để thấy trạng thái "Đang tải"

    const slug = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const fold = t => slug(t).replace(/-/g, ' ');

    function seed() {
      const base = (window.WEBUY_PRODUCTS || []).filter(p => /^\d+$/.test(String(p.id)));
      const categories = [...new Set(base.map(p => p.category))].map((name, i) => ({ id: slug(name), name, sort: i }));
      return {
        users: [], profiles: {}, carts: {}, orders: [], notifications: [], holds: [], seq: 1,
        categories,
        stores: [{ id: 'store-webuy', ownerId: null, name: 'WeBuy Official', slug: 'webuy-official', description: '', phone: '', address: '', logo: null }],
        products: base.map(p => ({
          id: String(p.id), slug: `${slug(p.name)}-${p.id}`, storeId: 'store-webuy', categoryId: slug(p.category),
          name: p.name, description: p.description || '', retail: p.retail, group: p.group, minMembers: p.minMembers || 2,
          image: p.image, badge: p.badge || '', status: 'published', available: 50, held: 0, sold: 0,
          publishedAt: Date.now() - Number(p.id) * 1000, updatedAt: Date.now()
        }))
      };
    }
    const load = () => {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(DB_KEY)); } catch { d = null; /* dữ liệu hỏng: tạo lại */ }
      if (!d || !Array.isArray(d.products)) return seed();
      // Trang được mở trước khi có catalog-data.js: bổ sung sản phẩm/danh mục gốc còn thiếu
      const fresh = seed();
      for (const c of fresh.categories) if (!d.categories.some(x => x.id === c.id)) d.categories.push(c);
      for (const p of fresh.products) if (!d.products.some(x => x.id === p.id)) d.products.push(p);
      return d;
    };
    const save = db => localStorage.setItem(DB_KEY, JSON.stringify(db));
    const sessionUser = () => { try { return JSON.parse(localStorage.getItem(SESSION_KEY))?.userId || null; } catch { return null; } };
    const emit = s => listeners.forEach(cb => { try { cb(s); } catch (e) { console.error(e); } });

    async function tx(fn) { await delay(); const db = load(); const out = fn(db); save(db); return out === undefined ? null : JSON.parse(JSON.stringify(out)); }
    const needUser = () => sessionUser() || fail(401, 'AUTH_REQUIRED', FRIENDLY[401]);
    const storeOf = (db, uid) => db.stores.find(s => s.ownerId === uid);
    const needSeller = (db, uid) => {
      if (!['seller', 'admin'].includes(db.profiles[uid]?.role)) fail(403, 'SELLER_ONLY', 'Chỉ người bán mới dùng được chức năng này.');
      return storeOf(db, uid) || fail(403, 'STORE_REQUIRED', 'Bạn cần đăng ký cửa hàng trước.');
    };
    const catName = (db, id) => db.categories.find(c => c.id === id)?.name || '';
    const productJson = (db, p) => {
      const s = db.stores.find(x => x.id === p.storeId) || {};
      return {
        id: p.id, slug: p.slug, name: p.name, description: p.description, price: p.retail, retail: p.retail, group: p.group,
        minMembers: p.minMembers, category: catName(db, p.categoryId), categoryId: p.categoryId, image: p.image, badge: p.badge,
        status: p.status, stock: { available: p.available, held: p.held, sold: p.sold }, inStock: p.available > 0,
        store: { id: s.id, name: s.name, slug: s.slug }, updatedAt: p.updatedAt
      };
    };
    const findCategory = (db, value) => db.categories.find(c => c.id === value || fold(c.name) === fold(value));
    const notify = (db, userId, eventId, type, title, body = '', link = null) => {
      if (!userId || db.notifications.some(n => n.userId === userId && n.eventId === eventId)) return;
      db.notifications.push({ id: db.seq++, userId, eventId, type, title, body, link, createdAt: new Date().toISOString(), read: false });
    };
    const phoneOk = p => p === '' || /^\+?[0-9]{9,12}$/.test(p);
    const cleanPhone = p => String(p || '').replace(/[\s.-]/g, '');

    async function hash(text) {
      if (!crypto.subtle) return 'plain:' + text;
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('webuy-mock:' + text));
      return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
    }

    function releaseExpired(db) {
      const now = Date.now();
      for (const h of db.holds) {
        if (h.status === 'HELD' && h.expiresAt < now) {
          h.status = 'RELEASED';
          const p = db.products.find(x => x.id === h.productId);
          if (p) { p.held -= h.quantity; p.available += h.quantity; }
        }
      }
      for (const o of db.orders) {
        if (o.status === 'PENDING' && o.paymentExpiresAt < now) {
          o.status = 'CANCELLED'; o.cancelledAt = new Date().toISOString(); o.cancelReason = 'Hết hạn thanh toán';
          notify(db, o.userId, `order:${o.id}:CANCELLED`, 'order', `Đơn ${o.id} đã bị hủy`, o.cancelReason, `order-payment.html?id=${o.id}`);
        }
      }
    }
    const orderJson = o => ({ ...o, paymentExpiresAt: new Date(o.paymentExpiresAt).toISOString(), userId: undefined, requestId: undefined });
    const cartJson = (db, uid) => {
      const items = (db.carts[uid] || []).map(ci => {
        const p = db.products.find(x => x.id === ci.productId);
        if (!p) return null;
        const unit = ci.kind === 'group' ? p.group : p.retail;
        return { id: ci.id, productId: p.id, name: p.name, image: p.image, kind: ci.kind, groupId: ci.groupId, quantity: ci.quantity,
          unitPrice: unit, retail: p.retail, group: p.group, lineTotal: unit * ci.quantity,
          available: p.status === 'published' && p.available >= ci.quantity, stockAvailable: p.available, addedAt: ci.addedAt };
      }).filter(Boolean);
      return { items, count: items.reduce((s, i) => s + i.quantity, 0),
        subtotal: items.filter(i => db.products.find(p => p.id === i.productId).status === 'published').reduce((s, i) => s + i.lineTotal, 0) };
    };
    function setStatus(db, o, next) {
      const allowed = { DRAFT: ['PENDING', 'CANCELLED'], PENDING: ['PAID_DEMO', 'CANCELLED'], PAID_DEMO: ['CANCELLED', 'REFUNDED_DEMO'] };
      if (!(allowed[o.status] || []).includes(next)) fail(409, 'INVALID_STATUS_CHANGE', `Không thể chuyển đơn từ ${o.status} sang ${next}.`);
      o.status = next;
      const titles = { PAID_DEMO: `Đơn ${o.id} đã thanh toán (mô phỏng)`, CANCELLED: `Đơn ${o.id} đã bị hủy`, REFUNDED_DEMO: `Đơn ${o.id} đã hoàn tiền (mô phỏng)` };
      notify(db, o.userId, `order:${o.id}:${next}`, 'order', titles[next], next === 'CANCELLED' ? (o.cancelReason || '') : '', `order-payment.html?id=${o.id}`);
    }
    const myOrder = (db, uid, id) => db.orders.find(o => o.id === id && o.userId === uid) || fail(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');

    const api = {
      async rpc(fn) { fail(404, 'RPC_NOT_FOUND', `Chế độ mock chưa hỗ trợ ${fn}.`); },
      auth: {
        async getSession() {
          const uid = sessionUser();
          const u = uid && load().users.find(x => x.id === uid);
          return u ? { user: { id: u.id, email: u.email } } : null;
        },
        async signUp({ email, password, name }) {
          email = String(email || '').trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'INVALID_EMAIL', 'Email không hợp lệ.');
          if (String(password || '').length < 6) fail(400, 'WEAK_PASSWORD', 'Mật khẩu cần ít nhất 6 ký tự.');
          const passHash = await hash(password);
          const user = await tx(db => {
            if (db.users.some(u => u.email === email)) fail(409, 'EMAIL_TAKEN', 'Email này đã có tài khoản. Hãy đăng nhập.');
            const u = { id: uuid(), email, passHash, createdAt: new Date().toISOString() };
            db.users.push(u);
            db.profiles[u.id] = { name: String(name || '').trim().slice(0, 80), phone: '', address: '', role: 'buyer' };
            return u;
          });
          localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: user.id }));
          const s = { user: { id: user.id, email } };
          emit(s);
          return { session: s, needsConfirmation: false };
        },
        async signIn({ email, password }) {
          email = String(email || '').trim().toLowerCase();
          const passHash = await hash(password);
          await delay();
          const u = load().users.find(x => x.email === email && x.passHash === passHash);
          if (!u) fail(400, 'INVALID_CREDENTIALS', 'Email hoặc mật khẩu không đúng.');
          localStorage.setItem(SESSION_KEY, JSON.stringify({ userId: u.id }));
          const s = { user: { id: u.id, email: u.email } };
          emit(s);
          return s;
        },
        async signOut() { localStorage.removeItem(SESSION_KEY); emit(null); },
        onChange(cb) {
          listeners.push(cb);
          window.addEventListener('storage', e => { if (e.key === SESSION_KEY) api.auth.getSession().then(cb); });
        }
      },
      profile: {
        get: () => tx(db => {
          const uid = needUser();
          const p = db.profiles[uid] || fail(404, 'PROFILE_NOT_FOUND', 'Không tìm thấy hồ sơ.');
          return { id: uid, email: db.users.find(u => u.id === uid)?.email, ...p, storeId: storeOf(db, uid)?.id || null };
        }),
        update: ({ name, phone, address }) => tx(db => {
          const uid = needUser();
          phone = cleanPhone(phone);
          if (String(name || '').trim().length > 80) fail(400, 'INVALID_NAME', 'Họ tên tối đa 80 ký tự.');
          if (!phoneOk(phone)) fail(400, 'INVALID_PHONE', 'Số điện thoại không hợp lệ.');
          if (String(address || '').length > 200) fail(400, 'INVALID_ADDRESS', 'Địa chỉ tối đa 200 ký tự.');
          Object.assign(db.profiles[uid], { name: String(name || '').trim(), phone, address: String(address || '').trim() });
          return { id: uid, email: db.users.find(u => u.id === uid)?.email, ...db.profiles[uid], storeId: storeOf(db, uid)?.id || null };
        })
      },
      products: {
        search: ({ q, category, priceMin, priceMax, sort = 'newest', page = 1, pageSize = 12 } = {}) => tx(db => {
          if (q && String(q).length > 100) fail(400, 'INVALID_QUERY', 'Từ khóa tối đa 100 ký tự.');
          if (!['newest', 'price_asc', 'price_desc', 'name_asc', 'popular'].includes(sort)) fail(400, 'INVALID_SORT', 'Kiểu sắp xếp không hợp lệ.');
          if (!(page >= 1 && page <= 1000)) fail(400, 'INVALID_PAGE', 'Số trang không hợp lệ.');
          if (!(pageSize >= 1 && pageSize <= 48)) fail(400, 'INVALID_PAGE_SIZE', 'Mỗi trang có từ 1 đến 48 sản phẩm.');
          if (priceMin != null && priceMax != null && priceMin > priceMax) fail(400, 'INVALID_PRICE_RANGE', 'Giá thấp nhất phải nhỏ hơn hoặc bằng giá cao nhất.');
          const cat = category ? (findCategory(db, category) || fail(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.')) : null;
          const needle = q ? fold(q) : '';
          let list = db.products.filter(p => p.status === 'published'
            && (!cat || p.categoryId === cat.id)
            && (priceMin == null || p.retail >= priceMin) && (priceMax == null || p.retail <= priceMax)
            && (!needle || [p.name, catName(db, p.categoryId), p.description].some(t => fold(t).includes(needle))));
          const by = { price_asc: (a, b) => a.retail - b.retail, price_desc: (a, b) => b.retail - a.retail,
            name_asc: (a, b) => a.name.localeCompare(b.name, 'vi'), popular: (a, b) => b.sold - a.sold, newest: (a, b) => b.publishedAt - a.publishedAt };
          list = list.sort(by[sort]);
          const total = list.length;
          return { items: list.slice((page - 1) * pageSize, page * pageSize).map(p => productJson(db, p)), total, page, pageSize,
            totalPages: Math.max(1, Math.ceil(total / pageSize)) };
        }),
        get: id => tx(db => {
          const uid = sessionUser();
          const p = db.products.find(x => x.id === String(id) && (x.status === 'published' || x.storeId === storeOf(db, uid)?.id));
          return productJson(db, p || fail(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.'));
        }),
        categories: () => tx(db => db.categories.map(c => ({ id: c.id, name: c.name, count: db.products.filter(p => p.categoryId === c.id && p.status === 'published').length })))
      },
      seller: {
        register: ({ name, description = '', phone = '', address = '' }) => tx(db => {
          const uid = needUser();
          if (storeOf(db, uid)) fail(409, 'ALREADY_SELLER', 'Tài khoản này đã có cửa hàng.');
          name = String(name || '').trim(); phone = cleanPhone(phone);
          if (name.length < 2 || name.length > 80) fail(400, 'INVALID_STORE_NAME', 'Tên cửa hàng từ 2 đến 80 ký tự.');
          if (!phoneOk(phone)) fail(400, 'INVALID_PHONE', 'Số điện thoại không hợp lệ.');
          const s = { id: uuid(), ownerId: uid, name, slug: `${slug(name) || 'cua-hang'}-${uuid().slice(0, 6)}`, description, phone, address, logo: null, createdAt: new Date().toISOString() };
          db.stores.push(s);
          if (db.profiles[uid].role === 'buyer') db.profiles[uid].role = 'seller';
          notify(db, uid, `store-created:${s.id}`, 'seller', `Cửa hàng ${s.name} đã sẵn sàng`, 'Bạn có thể đăng sản phẩm đầu tiên trong Seller Center.', 'seller-center.html');
          return { ...s, ownerId: undefined };
        }),
        myStore: () => tx(db => { const s = storeOf(db, needUser()); return s ? { ...s, ownerId: undefined } : null; }),
        updateStore: ({ name, description = '', phone = '', address = '', logo = null }) => tx(db => {
          const s = needSeller(db, needUser());
          name = String(name || '').trim(); phone = cleanPhone(phone);
          if (name.length < 2 || name.length > 80) fail(400, 'INVALID_STORE_NAME', 'Tên cửa hàng từ 2 đến 80 ký tự.');
          if (!phoneOk(phone)) fail(400, 'INVALID_PHONE', 'Số điện thoại không hợp lệ.');
          Object.assign(s, { name, description, phone, address, logo: logo || s.logo });
          return { ...s, ownerId: undefined };
        }),
        dashboard: () => tx(db => {
          const s = needSeller(db, needUser());
          const mine = db.products.filter(p => p.storeId === s.id);
          const ids = new Set(mine.map(p => p.id));
          const orders = db.orders.filter(o => o.items.some(i => ids.has(i.productId)));
          return {
            products: { total: mine.length, ...Object.fromEntries(['published', 'draft', 'hidden'].map(st => [st, mine.filter(p => p.status === st).length])) },
            stock: { available: mine.reduce((a, p) => a + p.available, 0), held: mine.reduce((a, p) => a + p.held, 0), sold: mine.reduce((a, p) => a + p.sold, 0) },
            orders: { pending: orders.filter(o => o.status === 'PENDING').length, paidDemo: orders.filter(o => o.status === 'PAID_DEMO').length,
              revenueDemo: orders.filter(o => o.status === 'PAID_DEMO').flatMap(o => o.items).filter(i => ids.has(i.productId)).reduce((a, i) => a + i.lineTotal, 0) }
          };
        }),
        listProducts: () => tx(db => { const s = needSeller(db, needUser()); return db.products.filter(p => p.storeId === s.id).sort((a, b) => b.updatedAt - a.updatedAt).map(p => productJson(db, p)); }),
        saveProduct: data => tx(db => {
          const s = needSeller(db, needUser());
          const name = String(data.name || '').trim();
          const retail = Number(data.retail), group = Number(data.group), minMembers = Number(data.minMembers), stock = Number(data.stock);
          if (name.length < 2 || name.length > 120) fail(400, 'INVALID_NAME', 'Tên sản phẩm từ 2 đến 120 ký tự.');
          if (!(Number.isInteger(retail) && retail > 0)) fail(400, 'INVALID_RETAIL_PRICE', 'Giá mua lẻ phải lớn hơn 0.');
          if (!(Number.isInteger(group) && group > 0)) fail(400, 'INVALID_GROUP_PRICE', 'Giá mua chung phải lớn hơn 0.');
          if (group > retail) fail(400, 'GROUP_PRICE_TOO_HIGH', 'Giá mua chung không được cao hơn giá mua lẻ.');
          if (!(Number.isInteger(minMembers) && minMembers >= 2 && minMembers <= 50)) fail(400, 'INVALID_MIN_MEMBERS', 'Số người tối thiểu từ 2 đến 50.');
          if (!(Number.isInteger(stock) && stock >= 0 && stock <= 100000)) fail(400, 'INVALID_STOCK', 'Tồn kho từ 0 đến 100.000.');
          const cat = findCategory(db, data.category) || fail(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.');
          if (data.image && !String(data.image).startsWith(`${s.id}/products/`) && !String(data.image).startsWith('data:image/')) {
            fail(400, 'INVALID_IMAGE_PATH', 'Ảnh phải được tải lên thư mục của cửa hàng bạn.');
          }
          const status = data.status || 'draft';
          let p;
          if (data.id) {
            p = db.products.find(x => x.id === data.id) || fail(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
            if (p.storeId !== s.id) fail(403, 'NOT_PRODUCT_OWNER', 'Bạn không có quyền sửa sản phẩm này.');
          } else {
            p = { id: 's' + uuid().replace(/-/g, '').slice(0, 11), slug: '', storeId: s.id, held: 0, sold: 0, badge: '', publishedAt: null };
            db.products.push(p);
          }
          Object.assign(p, { name, categoryId: cat.id, description: String(data.description || '').trim(), retail, group, minMembers,
            image: data.image || p.image || null, status, available: stock, updatedAt: Date.now(),
            slug: p.slug || `${slug(name) || 'san-pham'}-${uuid().slice(0, 6)}`, publishedAt: p.publishedAt || (status === 'published' ? Date.now() : null) });
          return productJson(db, p);
        }),
        setStatus: (id, status) => tx(db => {
          const s = needSeller(db, needUser());
          if (!['draft', 'published', 'hidden'].includes(status)) fail(400, 'INVALID_STATUS', 'Trạng thái không hợp lệ.');
          const p = db.products.find(x => x.id === id) || fail(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
          if (p.storeId !== s.id) fail(403, 'NOT_PRODUCT_OWNER', 'Bạn không có quyền sửa sản phẩm này.');
          p.status = status; p.updatedAt = Date.now(); if (status === 'published' && !p.publishedAt) p.publishedAt = Date.now();
          return productJson(db, p);
        }),
        async uploadImage(file) {
          // Bản mock không có Storage: đọc ảnh thành data URL để xem trước
          return new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(r.result);
            r.onerror = () => reject(new ApiError(400, 'UPLOAD_FAILED', 'Không đọc được ảnh.'));
            r.readAsDataURL(file);
          });
        }
      },
      stock: {
        hold: (productId, quantity = 1, minutes = 10) => tx(db => {
          const uid = needUser();
          if (!(quantity >= 1 && quantity <= 20)) fail(400, 'INVALID_QUANTITY', 'Số lượng giữ từ 1 đến 20.');
          releaseExpired(db);
          const p = db.products.find(x => x.id === productId && x.status === 'published') || fail(404, 'PRODUCT_NOT_FOUND', 'Sản phẩm không tồn tại hoặc đã ngừng bán.');
          if (p.available < quantity) fail(409, 'OUT_OF_STOCK', `Sản phẩm "${p.name}" không còn đủ hàng.`);
          p.available -= quantity; p.held += quantity;
          const h = { id: uuid(), productId, userId: uid, orderId: null, quantity, status: 'HELD', expiresAt: Date.now() + minutes * 60000 };
          db.holds.push(h);
          return { id: h.id, productId, quantity, status: h.status, expiresAt: new Date(h.expiresAt).toISOString() };
        }),
        release: holdId => tx(db => {
          const uid = needUser();
          const h = db.holds.find(x => x.id === holdId && x.userId === uid) || fail(404, 'HOLD_NOT_FOUND', 'Không tìm thấy lượt giữ hàng.');
          if (h.status !== 'HELD') return { released: false };
          h.status = 'RELEASED';
          const p = db.products.find(x => x.id === h.productId); p.held -= h.quantity; p.available += h.quantity;
          return { released: true };
        })
      },
      cart: {
        get: () => tx(db => cartJson(db, needUser())),
        add: (productId, kind = 'retail', quantity = 1, groupId = null) => tx(db => {
          const uid = needUser();
          if (!(quantity >= 1 && quantity <= 99)) fail(400, 'INVALID_QUANTITY', 'Số lượng từ 1 đến 99.');
          if (kind === 'group' && !groupId) fail(400, 'GROUP_REQUIRED', 'Mua chung cần chọn nhóm.');
          if (!db.products.some(p => p.id === productId && p.status === 'published')) fail(404, 'PRODUCT_NOT_FOUND', 'Sản phẩm không tồn tại hoặc đã ngừng bán.');
          const cart = db.carts[uid] = db.carts[uid] || [];
          const g = kind === 'group' ? groupId : null;
          const line = cart.find(i => i.productId === productId && i.kind === kind && i.groupId === g);
          if (line) line.quantity = Math.min(99, line.quantity + quantity);
          else { if (cart.length >= 50) fail(409, 'CART_FULL', 'Giỏ hàng tối đa 50 dòng sản phẩm.'); cart.push({ id: uuid(), productId, kind, groupId: g, quantity, addedAt: new Date().toISOString() }); }
          return cartJson(db, uid);
        }),
        setQuantity: (itemId, quantity) => tx(db => {
          const uid = needUser();
          if (!(quantity >= 0 && quantity <= 99)) fail(400, 'INVALID_QUANTITY', 'Số lượng từ 0 đến 99.');
          const cart = db.carts[uid] || [];
          const line = cart.find(i => i.id === itemId) || fail(404, 'CART_ITEM_NOT_FOUND', 'Không tìm thấy sản phẩm trong giỏ.');
          if (quantity === 0) cart.splice(cart.indexOf(line), 1); else line.quantity = quantity;
          return cartJson(db, uid);
        }),
        remove: itemId => api.cart.setQuantity(itemId, 0),
        merge: items => tx(db => {
          const uid = needUser();
          if (!Array.isArray(items)) fail(400, 'INVALID_ITEMS', 'Dữ liệu giỏ hàng không hợp lệ.');
          const cart = db.carts[uid] = db.carts[uid] || [];
          let skipped = 0;
          for (const it of items.slice(0, 50)) {
            const kind = it.kind === 'group' ? 'group' : 'retail';
            const g = kind === 'group' ? (it.groupId || null) : null;
            const q = Math.min(99, Math.max(1, parseInt(it.quantity, 10) || 1));
            if ((kind === 'group' && !g) || !db.products.some(p => p.id === String(it.productId) && p.status === 'published')) { skipped++; continue; }
            const line = cart.find(i => i.productId === String(it.productId) && i.kind === kind && i.groupId === g);
            if (line) line.quantity = Math.max(line.quantity, q);
            else cart.push({ id: uuid(), productId: String(it.productId), kind, groupId: g, quantity: q, addedAt: new Date().toISOString() });
          }
          return { ...cartJson(db, uid), skipped };
        })
      },
      orders: {
        place: (itemIds, shipping, requestId) => tx(db => {
          const uid = needUser();
          if (!requestId) fail(400, 'REQUEST_ID_REQUIRED', 'Thiếu mã yêu cầu đặt hàng.');
          const existing = db.orders.find(o => o.userId === uid && o.requestId === requestId);
          if (existing) return { ...orderJson(existing), replayed: true };
          const name = String(shipping?.name || '').trim(), phone = cleanPhone(shipping?.phone), address = String(shipping?.address || '').trim();
          if (name.length < 2) fail(400, 'INVALID_NAME', 'Vui lòng nhập họ tên người nhận.');
          if (!/^\+?[0-9]{9,12}$/.test(phone)) fail(400, 'INVALID_PHONE', 'Số điện thoại người nhận không hợp lệ.');
          if (address.length < 5) fail(400, 'INVALID_ADDRESS', 'Vui lòng nhập địa chỉ nhận hàng.');
          if (!Array.isArray(itemIds) || !itemIds.length) fail(400, 'EMPTY_ORDER', 'Hãy chọn ít nhất 1 sản phẩm.');
          releaseExpired(db);
          const cart = db.carts[uid] || [];
          const lines = itemIds.map(id => cart.find(i => i.id === id));
          if (lines.some(l => !l)) fail(400, 'INVALID_CART_ITEMS', 'Có sản phẩm không nằm trong giỏ hàng của bạn.');
          for (const l of lines) {
            const p = db.products.find(x => x.id === l.productId && x.status === 'published') || fail(404, 'PRODUCT_NOT_FOUND', 'Sản phẩm không tồn tại hoặc đã ngừng bán.');
            if (p.available < l.quantity) fail(409, 'OUT_OF_STOCK', `Sản phẩm "${p.name}" không còn đủ hàng.`);
          }
          const id = 'WB' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + uuid().replace(/-/g, '').slice(0, 6).toUpperCase();
          const expires = Date.now() + 10 * 60000;
          const items = lines.map(l => {
            const p = db.products.find(x => x.id === l.productId);
            p.available -= l.quantity; p.held += l.quantity;
            db.holds.push({ id: uuid(), productId: p.id, userId: uid, orderId: id, quantity: l.quantity, status: 'HELD', expiresAt: expires });
            const unit = l.kind === 'group' ? p.group : p.retail;
            return { productId: p.id, name: p.name, image: p.image, kind: l.kind, groupId: l.groupId, quantity: l.quantity,
              unitPrice: unit, retailPrice: p.retail, groupPrice: p.group, lineTotal: unit * l.quantity };
          });
          const subtotal = items.reduce((a, i) => a + i.lineTotal, 0);
          const o = { id, userId: uid, requestId, status: 'PENDING', subtotal, discount: 0, total: subtotal, shipping: { name, phone, address },
            createdAt: new Date().toISOString(), paymentExpiresAt: expires, paidAt: null, cancelledAt: null, refundedAt: null, cancelReason: null, items };
          db.orders.push(o);
          db.carts[uid] = cart.filter(i => !itemIds.includes(i.id));
          notify(db, uid, `order:${id}:PENDING`, 'order', `Đã tạo đơn ${id}`, 'Hoàn tất thanh toán mô phỏng trong 10 phút để giữ hàng.', `order-payment.html?id=${id}`);
          return orderJson(o);
        }),
        get: id => tx(db => { releaseExpired(db); return orderJson(myOrder(db, needUser(), id)); }),
        list: (limit = 20) => tx(db => { const uid = needUser(); releaseExpired(db); return db.orders.filter(o => o.userId === uid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit).map(orderJson); }),
        payDemo: id => tx(db => {
          releaseExpired(db);
          const o = myOrder(db, needUser(), id);
          if (o.status === 'PAID_DEMO') return orderJson(o);
          if (o.status !== 'PENDING') fail(409, 'ORDER_NOT_PAYABLE', `Đơn ở trạng thái ${o.status} nên không thể thanh toán.`);
          for (const h of db.holds.filter(x => x.orderId === id && x.status === 'HELD')) {
            h.status = 'CONSUMED'; const p = db.products.find(x => x.id === h.productId); p.held -= h.quantity; p.sold += h.quantity;
          }
          o.paidAt = new Date().toISOString();
          setStatus(db, o, 'PAID_DEMO');
          return orderJson(o);
        }),
        cancel: (id, reason) => tx(db => {
          const o = myOrder(db, needUser(), id);
          if (o.status === 'CANCELLED') return orderJson(o);
          if (!['DRAFT', 'PENDING', 'PAID_DEMO'].includes(o.status) || (o.status === 'PAID_DEMO' && ((o.deliveryState || o.fulfillmentStatus) !== 'WAITING_GROUP' || o.trackingCode))) fail(409, 'ORDER_NOT_CANCELLABLE', 'Không thể hủy đơn này.');
          if (o.status === 'PAID_DEMO') {
            for (const i of o.items) { const p = db.products.find(x => x.id === i.productId); if (p) { p.sold = Math.max(0, p.sold - i.quantity); p.available += i.quantity; } }
          }
          for (const h of db.holds.filter(x => x.orderId === id && x.status === 'HELD')) {
            h.status = 'RELEASED'; const p = db.products.find(x => x.id === h.productId); p.held -= h.quantity; p.available += h.quantity;
          }
          o.cancelledAt = new Date().toISOString(); o.cancelReason = String(reason || '').trim() || 'Người mua hủy';
          setStatus(db, o, 'CANCELLED');
          return orderJson(o);
        }),
        refundDemo: id => tx(db => {
          const o = myOrder(db, needUser(), id);
          if (o.status === 'REFUNDED_DEMO') return orderJson(o);
          if (o.status !== 'PAID_DEMO' || (o.deliveryState || o.fulfillmentStatus) !== 'DELIVERED') fail(409, 'ORDER_NOT_REFUNDABLE', 'Chỉ hoàn tiền sau khi đã giao hàng.');
          for (const i of o.items) { const p = db.products.find(x => x.id === i.productId); if (p) { p.sold = Math.max(0, p.sold - i.quantity); p.available += i.quantity; } }
          o.refundedAt = new Date().toISOString();
          setStatus(db, o, 'REFUNDED_DEMO');
          return orderJson(o);
        })
      },
      notifications: {
        list: (limit = 20) => tx(db => {
          const uid = needUser();
          const mine = db.notifications.filter(n => n.userId === uid).sort((a, b) => b.id - a.id);
          return { unread: mine.filter(n => !n.read).length, items: mine.slice(0, limit).map(n => ({ ...n, userId: undefined, eventId: undefined })) };
        }),
        markRead: ids => tx(db => {
          const uid = needUser();
          db.notifications.filter(n => n.userId === uid && (!ids || ids.includes(n.id))).forEach(n => { n.read = true; });
          const mine = db.notifications.filter(n => n.userId === uid).sort((a, b) => b.id - a.id);
          return { unread: mine.filter(n => !n.read).length, items: mine.slice(0, 20).map(n => ({ ...n, userId: undefined, eventId: undefined })) };
        })
      },
      async log() { /* mock: chỉ in ra Console */ },
      imageBase: '',
      resetMock() { localStorage.removeItem(DB_KEY); localStorage.removeItem(SESSION_KEY); emit(null); }
    };
    return api;
  }

  /* ================================================================== Ghép thành WeBuyAPI */
  const isMock = MODE !== 'supabase';
  const impl = isMock ? mockAdapter() : supabaseAdapter();
  const R = (fn, args) => impl.rpc(fn, args);

  function report(endpoint, err) {
    console.error(`[WeBuyAPI] ${endpoint}:`, err);
    if (isMock || err.status === 0) return;
    R('log_client_error', { p_endpoint: endpoint, p_status: err.status, p_code: err.code, p_message: err.message,
      p_context: { page: location.pathname.split('/').pop() } }).catch(() => {});
  }

  // Mỗi hàm: nếu là mock thì gọi bản giả lập, nếu là supabase thì gọi RPC tương ứng trong migration
  const call = (name, mockFn, rpcName, args, opts) => run(name, () => (isMock ? mockFn() : R(rpcName, args)), opts);
  const groupRpc = (name, args, { retry = false, includeStatus = false } = {}) => run(name, () => {
    if (isMock) fail(400, 'SUPABASE_REQUIRED', 'API nhóm cần chế độ Supabase.');
    return impl.rpc(name, args, { includeStatus });
  }, { retry });

  // Các chức năng QC V2 chỉ có trên backend thật; ở chế độ mock trang tự dùng bản demo cục bộ (js/commerce-extras.js).
  const v2 = (name, rpcName, args, retry = false) => run(name, () => {
    if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Chức năng này cần chế độ Supabase.');
    return impl.rpc(rpcName, args);
  }, { retry });

  const searchPage = (p = {}) => call('products.search', () => impl.products.search(p), 'search_products', {
    p_q: p.q || null, p_category: p.category || null, p_price_min: p.priceMin ?? null, p_price_max: p.priceMax ?? null,
    p_sort: p.sort || 'newest', p_page: p.page || 1, p_page_size: p.pageSize || 12,
    p_group_min: p.groupMin ?? null, p_group_max: p.groupMax ?? null, p_min_savings: p.minSavings ?? null,
    p_max_min_members: p.maxMinMembers ?? null, p_group_status: p.groupStatus || null,
    p_region: p.region && p.region !== 'all' ? p.region : null }, { retry: true });
  const getProduct = id => call('products.get', () => impl.products.get(id), 'get_product', { p_id: String(id) }, { retry: true });

  // Tương thích catalog cũ trước migration 20261213000500. Chỉ sửa bản hiển thị
  // của đúng sản phẩm mẫu, giữ nguyên dữ liệu quản trị và các shop khác.
  const homeId = 'thiet-bi-gia-dung', electronicsId = 'thiet-bi-dien-tu';
  const isLegacyHeadset = p => String(p?.id) === '7' && p.categoryId === homeId
    && p.store?.id === '00000000-0000-4000-8000-000000000001'
    && p.slug === 'tai-nghe-chup-tai-cozy-sound-7' && p.name === 'Tai nghe chụp tai Cozy Sound';
  const displayProduct = p => isLegacyHeadset(p)
    ? { ...p, categoryId: electronicsId, category: 'Thiết bị điện tử' } : p;

  const categoryIds = new Map([
    ['Thiết bị gia dụng', homeId], ['Thiết bị điện tử', electronicsId]
  ]);
  const foldCategory = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

  async function buyerCategories() {
    if (isMock) return WeBuyAPI.products.categories();
    const [rows, match] = await Promise.all([
      WeBuyAPI.products.categories(), searchPage({ q: 'Tai nghe chụp tai Cozy Sound', pageSize: 48 })
    ]);
    if (!match.items.some(isLegacyHeadset)) return rows;
    return rows.map(row => {
      if (row.id === homeId) return { ...row, count: Number(row.count) - 1 };
      if (row.id === electronicsId) return { ...row, count: Number(row.count) + 1 };
      return row;
    });
  }

  async function searchProducts(p = {}) {
    if (isMock) return searchPage(p);
    const category = categoryIds.get(p.category) || p.category;
    const query = foldCategory((p.q || '').trim());
    const byCategoryName = query && [...categoryIds.keys()].some(name => foldCategory(name).includes(query));
    if (category !== homeId && category !== electronicsId && !byCategoryName) {
      const result = await searchPage(p);
      return { ...result, items: result.items.map(displayProduct) };
    }
    // Lọc sau khi chuẩn hoá rồi phân trang. Vẫn dùng giá, thứ tự, khu vực
    // và điều kiện nhóm từ máy chủ. Tìm theo tên danh mục cũng phải khớp.
    const pageSize = Number(p.pageSize) || 12, page = Number(p.page) || 1;
    const start = (page - 1) * pageSize;
    const items = [];
    const params = { ...p, category: null, q: byCategoryName ? null : p.q, pageSize: 48 };
    let batch, loaded = 0;
    for (let n = 1; ; n++) {
      batch = await searchPage({ ...params, page: n });
      for (const item of batch.items.map(displayProduct)) {
        if (category && item.categoryId !== category && item.category !== category) continue;
        if (byCategoryName && ![item.name, item.category, item.description].some(v => foldCategory(v || '').includes(query))) continue;
        items.push(item);
      }
      loaded += batch.items.length;
      if (!batch.items.length || loaded >= batch.total) break;
    }
    return { ...batch, items: items.slice(start, start + pageSize), total: items.length, page, pageSize,
      totalPages: Math.max(1, Math.ceil(items.length / pageSize)), filters: { ...batch.filters, category: category || null } };
  }

  const WeBuyAPI = {
    mode: isMock ? 'mock' : 'supabase',
    ApiError,
    newRequestId: uuid,
    publicStore: id => v2('publicStore', 'get_public_store', { p_id: String(id) }, true),

    imageUrl(path, productId) {
      // Đơn cũ có thể thiếu ảnh. Dùng đúng sản phẩm trong catalog nếu còn.
      let src = typeof path === 'string' ? path.trim() : '';
      if (!src && productId != null) {
        src = window.WEBUY_PRODUCTS?.find(p => String(p.id) === String(productId))?.image || '';
      }
      if (!src) return 'images/logo-mark.png';
      if (/^(https?:\/\/|data:image\/|blob:)/i.test(src)) return src;
      // Trang HTML và images/ cùng cấp, kể cả khi website nằm dưới /tên-repo/.
      const local = src.replace(/^(?:\.{0,2}\/)+(?=images\/)/, '');
      if (local.startsWith('images/')) return local;
      const key = src.replace(/^\/+/, '');
      if (key.startsWith('storage/v1/object/public/') && CONFIG.supabaseUrl) {
        return CONFIG.supabaseUrl.replace(/\/$/, '') + '/' + key;
      }
      return impl.imageBase + (key.startsWith(BUCKET + '/') ? key.slice(BUCKET.length + 1) : key);
    },

    auth: {
      getSession: () => run('auth.getSession', () => impl.auth.getSession(), { retry: true }),
      signUp: data => run('auth.signUp', () => impl.auth.signUp(data)),
      signIn: data => run('auth.signIn', () => impl.auth.signIn(data)),
      signOut: () => run('auth.signOut', () => impl.auth.signOut()),
      onChange: cb => impl.auth.onChange(cb),
      passwordClient: async () => { if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Cần kết nối Supabase.'); return impl.client(); }
    },

    profile: {
      get: () => call('profile.get', () => impl.profile.get(), 'get_my_profile', {}, { retry: true }),
      update: d => call('profile.update', () => impl.profile.update(d), 'update_my_profile', { p_name: d.name, p_phone: d.phone, p_address: d.address })
    },

    products: {
      // Lọc V2 (≥5 thuộc tính): category, groupMin/groupMax (giá nhóm), minSavings (%), maxMinMembers, groupStatus
      // ('open' | 'needs_one' | 'none'), region. priceMin/priceMax (giá lẻ) giữ cho client cũ.
      search: searchProducts,
      get: async id => displayProduct(await getProduct(id)),
      buyerCategories,
      categories: () => call('products.categories', () => impl.products.categories(), 'list_categories', {}, { retry: true })
    },

    seller: {
      register: d => call('seller.register', () => impl.seller.register(d), 'register_seller', { p_name: d.name, p_description: d.description || '', p_phone: d.phone || '', p_address: d.address || '' }),
      myStore: () => call('seller.myStore', () => impl.seller.myStore(), 'get_my_store', {}, { retry: true }),
      updateStore: d => call('seller.updateStore', () => impl.seller.updateStore(d), d.origin !== undefined ? 'seller_update_origin' : 'update_my_store', {
        ...(d.origin !== undefined ? { p_origin: d.origin } : {}), p_name: d.name, p_description: d.description || '', p_phone: d.phone || '', p_address: d.address || '', p_logo_path: d.logo || null }),
      dashboard: () => call('seller.dashboard', () => impl.seller.dashboard(), 'seller_dashboard', {}, { retry: true }),
      listProducts: () => call('seller.listProducts', () => impl.seller.listProducts(), 'seller_list_products', {}, { retry: true }),
      saveProduct: d => call('seller.saveProduct', () => impl.seller.saveProduct(d), d.parcel ? 'seller_save_parcel' : 'seller_save_product', {
        ...(d.parcel ? { p_parcel: d.parcel } : {}),
        p_id: d.id || null, p_name: d.name, p_category: d.category, p_description: d.description || '', p_retail_price: Number(d.retail),
        p_group_price: Number(d.group), p_min_members: Number(d.minMembers), p_stock: Number(d.stock), p_image_path: d.image || null, p_status: d.status || 'draft' }),
      setStatus: (id, status) => call('seller.setStatus', () => impl.seller.setStatus(id, status), 'seller_set_product_status', { p_id: id, p_status: status }),
      // Kiểm tra trước ở trình duyệt cho nhanh; Storage trên server kiểm tra lại (2 MB, JPG/PNG/WebP, đúng thư mục cửa hàng)
      uploadImage(file, folder = 'products') {
        if (!(file instanceof Blob)) return Promise.reject(new ApiError(400, 'NO_FILE', 'Hãy chọn một ảnh.'));
        if (!IMAGE_TYPES.includes(file.type)) return Promise.reject(new ApiError(400, 'INVALID_IMAGE_TYPE', 'Chỉ nhận ảnh JPG, PNG hoặc WebP.'));
        if (file.size > IMAGE_MAX_BYTES) return Promise.reject(new ApiError(400, 'IMAGE_TOO_LARGE', 'Ảnh tối đa 2 MB.'));
        if (!['products', 'logo'].includes(folder)) return Promise.reject(new ApiError(400, 'INVALID_FOLDER', 'Thư mục ảnh không hợp lệ.'));
        return run('seller.uploadImage', () => (isMock ? impl.seller.uploadImage(file) : impl.uploadImage(file, folder)));
      }
    },

    stock: {
      hold: (productId, quantity = 1, minutes = 10) => call('stock.hold', () => impl.stock.hold(String(productId), quantity, minutes), 'hold_stock', { p_product_id: String(productId), p_quantity: quantity, p_minutes: minutes }),
      release: holdId => call('stock.release', () => impl.stock.release(holdId), 'release_stock_hold', { p_hold_id: holdId })
    },

    groups: {
      // Group Hub: chỉ nhóm còn hạn và còn chỗ (scope 'open'), hoặc lịch sử nhóm của tôi (scope 'mine')
      listOpen: ({ region = null, category = null, needsOne = false, page = 1, pageSize = 12, scope = 'open' } = {}) =>
        groupRpc('list_open_groups', { p_region: region && region !== 'all' ? region : null, p_category: category,
          p_needs_one: !!needsOne, p_page: page, p_page_size: pageSize, p_scope: scope }, { retry: true }),
      list: (productId, regionCode = null) => groupRpc('list_buying_groups', {
        p_product_id: String(productId), p_region_code: regionCode
      }, { retry: true }),
      get: groupId => groupRpc('get_buying_group', { p_group_id: groupId }, { retry: true }),
      create: (productId, regionCode, durationHours, requestKey) => groupRpc('create_buying_group', {
        p_product_id: String(productId), p_region_code: regionCode, p_duration_hours: durationHours, p_request_key: requestKey
      }, { retry: true, includeStatus: true }),
      join: (groupId, requestKey) => groupRpc('join_buying_group', {
        p_group_id: groupId, p_request_key: requestKey
      }, { retry: true, includeStatus: true }),
      inviteLink: (groupId = null) => groupRpc('webuy_invite_link', { p_group_id: groupId }, { retry: true }),
      startCheckout: (groupId, token) => token
        ? groupRpc('webuy_invited_checkout', { p_group_id: groupId, p_token: token }, { retry: true })
        : groupRpc('start_group_checkout', { p_group_id: groupId }, { retry: true }),
      cancelReservation: reservationId => groupRpc('cancel_group_reservation', { p_reservation_id: reservationId }),
      cancel: groupId => groupRpc('cancel_buying_group', { p_group_id: groupId }),
      // P2-08: chat nhóm trên server, chỉ thành viên nhóm. Gửi lại cùng requestId không tạo tin trùng.
      messages: (groupId, afterId = 0) => groupRpc('list_group_messages', { p_group_id: groupId, p_after_id: afterId, p_limit: 100 }, { retry: true }),
      sendMessage: (groupId, text, requestId) => groupRpc('send_group_message', { p_group_id: groupId, p_body: text, p_request_id: requestId }, { retry: true })
    },

    cart: {
      get: () => call('cart.get', () => impl.cart.get(), 'get_cart', {}, { retry: true }),
      add: (productId, kind = 'retail', quantity = 1, groupId = null) => call('cart.add', () => impl.cart.add(String(productId), kind, quantity, groupId), 'add_to_cart', { p_product_id: String(productId), p_kind: kind, p_quantity: quantity, p_group_ref: groupId }),
      setQuantity: (itemId, quantity) => call('cart.setQuantity', () => impl.cart.setQuantity(itemId, quantity), 'set_cart_item_quantity', { p_item_id: itemId, p_quantity: quantity }),
      remove: itemId => call('cart.remove', () => impl.cart.remove(itemId), 'remove_cart_item', { p_item_id: itemId }),
      // Gộp giỏ localStorage cũ khi đăng nhập. Gọi lại nhiều lần không bị nhân đôi số lượng.
      merge: items => call('cart.merge', () => impl.cart.merge(items), 'merge_cart', { p_items: items }, { retry: true })
    },

    orders: {
      // Tạo requestId cho một nội dung đặt đơn. Retry dùng lại cả requestId lẫn nội dung đã gửi.
      // shipping = { name, phone, address, regionCode }. Server tự tính phí ship, voucher, Xu và tổng tiền.
      place: (itemIds, shipping, requestId, { voucherCode = null, useCoins = 0 } = {}) => call('orders.place', () => impl.orders.place(itemIds, shipping, requestId), 'place_order', { p_cart_item_ids: itemIds, p_shipping: shipping, p_client_request_id: requestId, p_voucher_code: voucherCode || null, p_use_coins: Number(useCoins) || 0 }, { retry: true }),
      get: id => call('orders.get', () => impl.orders.get(id), 'get_order', { p_order_id: id }, { retry: true }),
      list: (limit = 20) => call('orders.list', () => impl.orders.list(limit), 'list_my_orders', { p_limit: limit }, { retry: true }),
      payDemo: id => call('orders.payDemo', () => impl.orders.payDemo(id), 'pay_order_demo', { p_order_id: id }, { retry: true }),
      cancel: (id, reason) => call('orders.cancel', () => impl.orders.cancel(id, reason), 'cancel_order', { p_order_id: id, p_reason: reason || null }, { retry: true }),
      refundDemo: id => call('orders.refundDemo', () => impl.orders.refundDemo(id), 'refund_order_demo', { p_order_id: id }, { retry: true })
    },

    notifications: {
      list: (limit = 20) => call('notifications.list', () => impl.notifications.list(limit), 'get_notifications', { p_limit: limit }, { retry: true }),
      markRead: (ids = null) => call('notifications.markRead', () => impl.notifications.markRead(ids), 'mark_notifications_read', { p_ids: ids })
    },

    wishlist: {
      list: () => v2('wishlist.list', 'get_my_wishlist', {}, true),
      set: (productId, saved = true) => v2('wishlist.set', 'set_wishlist', { p_product_id: String(productId), p_saved: !!saved }),
      merge: ids => v2('wishlist.merge', 'merge_wishlist', { p_product_ids: (ids || []).map(String) }, true)
    },

    reviews: {
      list: (productId, limit = 20, offset = 0) => v2('reviews.list', 'list_product_reviews', { p_product_id: String(productId), p_limit: limit, p_offset: offset }, true),
      save: (productId, rating, content = '') => v2('reviews.save', 'save_my_review', { p_product_id: String(productId), p_rating: Number(rating), p_content: content }),
      remove: productId => v2('reviews.remove', 'delete_my_review', { p_product_id: String(productId) })
    },

    bids: (action, input = {}) => v2('bids.' + action, 'webuy_bids', { p_action: action, p_input: input }),
    // DigiMar 17/12: bảng tin trang chủ — yêu cầu đấu giá ngược đang mở (ẩn danh, khách cũng xem được)
    bidHighlights: (limit = 6) => v2('bids.highlights', 'public_bid_highlights', { p_limit: limit }, true),

    // Hưng 16/12: trang Chính sách và Giới thiệu động (migration 20261216000100_hung_dynamic_pages.sql)
    community: {
      questions: (sort = 'popular', q = null) => v2('community.questions', 'list_policy_questions', { p_sort: sort, p_q: q || null }, true),
      ask: question => v2('community.ask', 'ask_policy_question', { p_question: question }),
      voteQuestion: id => v2('community.voteQuestion', 'toggle_policy_question_vote', { p_id: id }),
      answer: (id, answer) => v2('community.answer', 'answer_policy_question', { p_id: id, p_answer: answer }),
      hideQuestion: (id, hidden = true) => v2('community.hideQuestion', 'hide_policy_question', { p_id: id, p_hidden: hidden }),
      feedback: targets => v2('community.feedback', 'list_content_feedback', { p_targets: targets }, true),
      rate: (target, helpful) => v2('community.rate', 'rate_content', { p_target: target, p_helpful: helpful }),
      stats: () => v2('community.stats', 'site_stats', {}, true),
      contact: (name, email, message) => v2('community.contact', 'submit_contact_message', { p_name: name, p_email: email, p_message: message }),
      myContacts: () => v2('community.myContacts', 'list_my_contact_messages', {}, true),
      adminContacts: () => v2('community.adminContacts', 'admin_list_contact_messages', {}, true),
      replyContact: (id, reply) => v2('community.replyContact', 'admin_reply_contact_message', { p_id: id, p_reply: reply }),
      ideas: (sort = 'popular') => v2('community.ideas', 'list_feature_ideas', { p_sort: sort }, true),
      submitIdea: content => v2('community.submitIdea', 'submit_feature_idea', { p_content: content }),
      voteIdea: id => v2('community.voteIdea', 'toggle_idea_vote', { p_id: id }),
      setIdeaStatus: (id, status) => v2('community.setIdeaStatus', 'admin_set_idea_status', { p_id: id, p_status: status }),
      siteReviews: () => v2('community.siteReviews', 'list_site_reviews', {}, true),
      saveSiteReview: (rating, content) => v2('community.saveSiteReview', 'save_site_review', { p_rating: Number(rating), p_content: content }),
      setSiteReviewStatus: (id, status) => v2('community.setSiteReviewStatus', 'admin_set_site_review_status', { p_id: id, p_status: status })
    },

    wallet: {
      get: (limit = 30) => v2('wallet.get', 'get_my_wallet', { p_limit: limit }, true),
      checkin: () => v2('wallet.checkin', 'claim_daily_checkin', {}),
      startGame: game => v2('wallet.startGame', 'start_game_session', { p_game: game }),
      finishGame: (sessionId, score) => v2('wallet.finishGame', 'finish_game_session', { p_session_id: sessionId, p_score: Number(score) }, true)
    },

    checkout: {
      quote: (itemIds, regionCode = 'all', voucherCode = null, useCoins = 0) => v2('checkout.quote', 'quote_checkout', {
        p_cart_item_ids: itemIds, p_region_code: regionCode || 'all', p_voucher_code: voucherCode || null, p_use_coins: Number(useCoins) || 0 }, true),
      shipping: (action, params = {}) => run('checkout.shipping', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Cần kết nối máy chủ để báo phí GHN.');
        const client = await impl.client();
        const { data, error } = await client.functions.invoke('ghn-shipping', { body: { ...params, action } });
        if (error || !data?.ok) fail(error?.context?.status || 502, 'SHIPPING_UNAVAILABLE',
          'Chưa lấy được dữ liệu GHN. Hãy thử lại hoặc bỏ chọn GHN để dùng phí theo khu vực.');
        return data;
      }),
      shippingZones: () => v2('checkout.shippingZones', 'list_shipping_zones', {}, true)
    },

    shipping: {
      calculateFee: params => run('shipping.calculateFee', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Cần kết nối máy chủ để tính phí.');
        const { data, error } = await (await impl.client()).functions.invoke('calculate-shipping', { body: params });
        if (error || !data?.ok) fail(error?.context?.status || 502, 'FEE_UNAVAILABLE', 'Chưa tính được phí vận chuyển.');
        return data;
      }),
      createShipment: orderId => run('shipping.createShipment', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Cần kết nối máy chủ để tạo vận đơn.');
        const { data, error } = await (await impl.client()).functions.invoke('create-shipment', { body: { orderId } });
        if (error || !data?.ok || !(data.trackingCode || data.tracking_code)) {
          const detail = error?.context?.json ? await error.context.json().catch(() => null) : data;
          const messages = {
            WAYBILL_BUSY:'WeBuy đang tạo mã GHN. Đợi khoảng một phút rồi kiểm tra lại.',
            SAVE_FAILED:'Chưa lưu được mã GHN. Kiểm tra lại vận đơn để đối chiếu với hãng.',
            INVALID_PARCEL:'Kiện hàng chưa hợp lệ. Hãy liên hệ shop để kiểm tra kích thước và khối lượng.',
            GHN_REJECTED:'GHN từ chối yêu cầu tạo vận đơn. Hãy nhờ shop kiểm tra thông tin giao nhận.',
            GHN_UNAVAILABLE:'Chưa nhận được mã từ GHN. Hãy thử lại sau. Bạn không cần thanh toán lại.',
            GHN_AUTH:'Chưa kết nối được tài khoản GHN thử nghiệm. Hãy liên hệ quản trị viên.',
            CLAIM_FAILED:'WeBuy chưa xử lý được yêu cầu tạo mã. Hãy liên hệ quản trị viên.'
          };
          fail(error?.context?.status || 502, detail?.code || 'SHIPMENT_UNAVAILABLE',
            messages[detail?.code] || detail?.message || 'Chưa tạo được vận đơn. Bạn không cần thanh toán lại.');
        }
        return data;
      }),
      versions: ids => v2('shipping.versions','shipping_watch',{p_ids:ids}),
      syncStatus: orderId => run('shipping.syncStatus', async () => {
        if (isMock) fail(400,'SUPABASE_REQUIRED','Kết nối máy chủ để đồng bộ GHN.');
        const { data, error } = await (await impl.client()).functions.invoke('ghn-shipping', {
          body: { action:'sync_status', orderId }
        });
        if (error || !data?.ok) {
          const detail = error?.context?.json ? await error.context.json().catch(()=>null) : (data || error);
          const code = detail?.code || 'SHIPMENT_UNAVAILABLE';
          const messages = {
            STALE_SHIPMENT:'Trạng thái đã thay đổi hoặc GHN trả về dữ liệu cũ. Hãy làm mới đơn.',
            NO_TRACKING_CODE:'Đơn chưa có mã vận đơn GHN.',
            INVALID_SHIPMENT:'Thông tin vận đơn GHN không khớp. Trạng thái được giữ nguyên.',
            FORBIDDEN:'Bạn không quản lý đơn hàng này.',
            NOT_READY:'Đơn chưa đủ điều kiện giao.'
          };
          fail(error?.context?.status || 502, code, messages[code] || 'Chưa thể đồng bộ GHN. Hãy thử lại sau.');
        }
        return data;
      })
    },

    payments: {
      create: orderId => v2('payments.create', 'create_payment', { p_order_id: orderId }, true),
      get: paymentId => v2('payments.get', 'get_payment', { p_payment_id: paymentId }, true),
      vnpay: orderId => run('payments.vnpay', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Thanh toán VNPAY cần chế độ Supabase.');
        const client = await impl.client();
        const { data, error } = await client.functions.invoke('vnpay-gateway', { body: { orderId } });
        if (error || !data?.paymentUrl) fail(error?.context?.status || 502, 'PAYMENT_GATEWAY_ERROR', 'Không tạo được liên kết thanh toán VNPAY.');
        return data;
      }),
      // Trang sandbox gửi lựa chọn tới Edge Function; chỉ Edge Function (giữ secret) mới ký callback.
      sandboxPay: (paymentId, outcome) => run('payments.sandboxPay', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Thanh toán sandbox cần chế độ Supabase.');
        const client = await impl.client();
        const { data, error } = await client.functions.invoke('payment-sandbox', { body: { paymentId, outcome } });
        if (error) throw new ApiError(error.context?.status || 0, 'PAYMENT_GATEWAY_ERROR', 'Chưa nhận được kết quả từ cổng thanh toán. Hãy kiểm tra lại đơn trước khi thử lại.');
        return data;
      })
    },

    // Trợ lý WeBuy (AI): Edge Function "weby-chat" giữ API key Gemini, trình duyệt chỉ gửi lịch sử chat ngắn.
    assistant: {
      chat: messages => run('assistant.chat', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Trợ lý AI cần chế độ Supabase.');
        const client = await impl.client();
        const { data, error } = await client.functions.invoke('weby-chat', { body: { messages } });
        if (error) {
          const res = error.context;
          let body = null;
          try { body = res && typeof res.json === 'function' ? await res.json() : null; } catch { /* không phải JSON */ }
          throw new ApiError(res?.status || 0, body?.code || 'AI_UNAVAILABLE', body?.message || 'Trợ lý AI chưa phản hồi.');
        }
        return data;
      }),
      // P2-07: tìm sản phẩm bằng ảnh qua Edge Function "image-search" (Gemini). image = base64 không kèm tiền tố data:.
      imageSearch: (image, mimeType) => run('assistant.imageSearch', async () => {
        if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Tìm ảnh bằng AI cần chế độ Supabase.');
        const client = await impl.client();
        const { data, error } = await client.functions.invoke('image-search', { body: { image, mimeType } });
        if (error) {
          const res = error.context;
          let body = null;
          try { body = res && typeof res.json === 'function' ? await res.json() : null; } catch { /* không phải JSON */ }
          throw new ApiError(res?.status || 0, body?.code || 'AI_UNAVAILABLE', body?.message || 'Tìm kiếm ảnh bằng AI chưa phản hồi.');
        }
        return data;
      })
    },

    fulfillment: {
      update: (orderId, status) => v2('fulfillment.update', 'update_order_fulfillment', { p_order_id: orderId, p_status: status }),
      sellerOrders: (limit = 30) => v2('fulfillment.sellerOrders', 'seller_list_orders', { p_limit: limit }, true)
    },

    admin: {
      // P2-10: báo cáo analytics tự lưu (track_event), chỉ admin.
      analytics: (from = null, to = null) => v2('admin.analytics', 'admin_analytics', { p_from: from, p_to: to }, true),
      searchUsers: ({ q, role, limit, offset }) => v2('admin.searchUsers', 'admin_search_users',
        { p_q: q || null, p_role: role || null, p_limit: limit, p_offset: offset }, true),
      searchOrders: ({ q, status, fulfillment, limit, offset }) => v2('admin.searchOrders', 'admin_search_orders',
        { p_q: q || null, p_status: status || null, p_fulfillment: fulfillment || null, p_limit: limit, p_offset: offset }, true),
      resolveOrder: (id, expected, reason) => v2('admin.resolveOrder', 'admin_resolve_order',
        { p_order_id: id, p_expected_status: expected, p_reason: reason || null }),
      manageVoucher: (action, voucher, expected = null) => v2('admin.manageVoucher', 'admin_manage_voucher',
        { p_action: action, p_voucher: voucher, p_expected: expected }),
      dashboard: (from = null, to = null) => v2('admin.dashboard', 'admin_dashboard', { p_from: from, p_to: to }, true),
      orders: ({ status = null, fulfillment = null, limit = 50, offset = 0 } = {}) => v2('admin.orders', 'admin_list_orders', { p_status: status, p_fulfillment: fulfillment, p_limit: limit, p_offset: offset }, true),
      cancelOrder: (id, reason) => v2('admin.cancelOrder', 'admin_cancel_order', { p_order_id: id, p_reason: reason || null }),
      users: ({ q = null, role = null, limit = 50 } = {}) => v2('admin.users', 'admin_list_users', { p_q: q, p_role: role, p_limit: limit }, true),
      grantCoins: (userId, amount, reason, requestId) => v2('admin.grantCoins', 'admin_grant_coins', {p_user_id:userId,p_amount:amount,p_reason:reason,p_request_id:requestId}),
      setRole: (userId, role) => v2('admin.setRole', 'admin_set_user_role', { p_user_id: userId, p_role: role }),
      products: ({ q = null, status = null, limit = 100 } = {}) => v2('admin.products', 'admin_list_products', { p_q: q, p_status: status, p_limit: limit }, true),
      updateProduct: (id, d = {}) => v2('admin.updateProduct', 'admin_update_product', { p_id: String(id), p_status: d.status ?? null,
        p_retail_price: d.retail ?? null, p_group_price: d.group ?? null, p_stock: d.stock ?? null, p_category: d.category ?? null }),
      saveCategory: (id, name, sortOrder = 0) => v2('admin.saveCategory', 'admin_save_category', { p_id: id, p_name: name, p_sort_order: sortOrder }),
      deleteCategory: id => v2('admin.deleteCategory', 'admin_delete_category', { p_id: id }),
      vouchers: () => v2('admin.vouchers', 'admin_list_vouchers', {}, true),
      saveVoucher: voucher => v2('admin.saveVoucher', 'admin_save_voucher', { p_voucher: voucher }),
      groups: (status = null) => v2('admin.groups', 'admin_list_groups', { p_status: status, p_limit: 100 }, true),
      reviews: (status = null) => v2('admin.reviews', 'admin_list_reviews', { p_status: status, p_limit: 100 }, true),
      // DigiMar 17/12: người bán đăng SP -> admin duyệt rồi mới lên sàn
      storeReviews: () => v2('admin.storeReviews','admin_store_reviews',{},true),
      reviewStore: (id,expected,state) => v2('admin.reviewStore','admin_review_store',{p_store:id,p_expected:expected,p_state:state}),
      pendingProducts: (limit = 100) => v2('admin.pendingProducts', 'admin_list_pending_products', { p_limit: limit }, true),
      reviewProduct: (id, approve, note = '') => v2('admin.reviewProduct', 'admin_review_product', { p_id: String(id), p_approve: !!approve, p_note: note || '' }),
      setReviewStatus: (id, status) => v2('admin.setReviewStatus', 'admin_set_review_status', { p_review_id: id, p_status: status }),
      // BUG-06: tạo mới (không có id) hoặc sửa toàn bộ sản phẩm; xóa mềm = status 'hidden'
      saveProduct: product => v2('admin.saveProduct', 'admin_save_product', { p_product: product }),
      uploadImage(file) {
        if (!(file instanceof Blob)) return Promise.reject(new ApiError(400, 'NO_FILE', 'Hãy chọn một ảnh.'));
        if (!IMAGE_TYPES.includes(file.type)) return Promise.reject(new ApiError(400, 'INVALID_IMAGE_TYPE', 'Chỉ nhận ảnh JPG, PNG hoặc WebP.'));
        if (file.size > IMAGE_MAX_BYTES) return Promise.reject(new ApiError(400, 'IMAGE_TOO_LARGE', 'Ảnh tối đa 2 MB.'));
        return run('admin.uploadImage', () => {
          if (isMock) fail(400, 'SUPABASE_REQUIRED', 'Chức năng này cần chế độ Supabase.');
          return impl.uploadAdminImage(file);
        });
      }
    },

    ui: {
      errorMessage,
      // Ảnh của dòng đơn/giỏ hàng dùng productId, không dùng id của dòng.
      productThumbnail(item) {
        if (!item) return '';
        const attr = value => String(value ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const src = WeBuyAPI.imageUrl(item.image, item.productId);
        return `<img class="wb-product-thumb" data-product-image="${attr(item.productId)}" src="${attr(src)}" alt="" width="48" height="48">`;
      },
      // Khóa nút trong lúc chờ để tránh bấm 2 lần, hiện "Đang xử lý…", trả nút về như cũ khi xong
      async withLoading(button, task, busyText = 'Đang xử lý…') {
        const old = button ? button.innerHTML : '';
        if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); button.textContent = busyText; }
        try { return await task(); }
        finally { if (button) { button.disabled = false; button.removeAttribute('aria-busy'); button.innerHTML = old; } }
      }
    }
  };

  if (isMock) WeBuyAPI.resetMock = impl.resetMock;
  else WeBuyAPI._toApiError = impl.toApiError; // để kiểm thử cách đổi lỗi
  window.WeBuyAPI = WeBuyAPI;
})();
