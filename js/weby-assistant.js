/* WeBuy | Trợ lý mua chung.
 *
 * Bản AI (mặc định khi chạy Supabase): gửi câu hỏi tới Edge Function "weby-chat", nơi Gemini đọc dữ liệu thật
 * (catalog, nhóm đang mở, đấu giá ngược, voucher, phí ship, đơn/Xu của người hỏi) rồi trả lời. API key chỉ nằm trên server.
 * Nếu function chưa deploy, chưa có key hoặc lỗi, trợ lý tự quay về bộ trả lời theo quy tắc bên dưới.
 * Tắt AI: đặt assistantAI: false trong js/api-config.js.
 *
 * Bộ trả lời theo quy tắc (chạy trên trình duyệt, dùng khi không có AI):
 * Cách hoạt động: 1) chuẩn hóa câu hỏi (bỏ dấu, chữ thường) → 2) nhận diện Ý ĐỊNH (intent)
 * → 3) trích THAM SỐ (danh mục, ngân sách, khu vực, từ khóa sản phẩm, kiểu sắp xếp)
 * → 4) truy vấn dữ liệu thật của site (WEBUY_PRODUCTS, nhóm trong localStorage hoặc Supabase)
 * → 5) trả lời kèm lý do và đường dẫn.
 *
 * Intent hỗ trợ: chào hỏi, trợ giúp, cảm ơn, NHÓM (sắp đủ / sắp hết hạn / theo khu vực, danh mục, sản phẩm),
 * TÌM SẢN PHẨM (danh mục, ngân sách, khoảng giá, rẻ nhất, đắt nhất, tiết kiệm nhất, từ khóa),
 * HỎI GIÁ một sản phẩm, và câu hỏi chính sách: mua chung là gì, Xu, voucher, phí ship, thanh toán, hủy/hoàn, đánh giá.
 */
(() => {
  'use strict';
  if (document.getElementById('weby-assistant')) return;

  /* ------------------------------------------------------------------ Tiện ích */
  const GROUP_KEY = 'webuy_demo_v2_groups', LOCATION_KEY = 'webuy_demo_v2_location', UID_KEY = 'webuy_demo_v2_uid';
  const products = () => window.WEBUY_PRODUCTS || [];
  const money = n => new Intl.NumberFormat('vi-VN').format(Math.round(Number(n) || 0)) + 'đ';
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const words = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
  /* Có chứa cụm từ (khớp nguyên từ, không khớp một phần chữ) */
  const has = (q, phrase) => (' ' + q + ' ').includes(' ' + phrase + ' ');
  const hasAny = (q, list) => list.some(p => has(q, p));
  const savingPct = p => p.retail > 0 ? Math.round((1 - p.group / p.retail) * 100) : 0;
  const timeLeft = ms => {
    if (ms <= 0) return 'đã hết hạn';
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000);
    return h >= 24 ? `còn ${Math.floor(h / 24)} ngày ${h % 24} giờ` : h > 0 ? `còn ${h} giờ ${m} phút` : `còn ${m} phút`;
  };

  /* ------------------------------------------------------------------ Khu vực */
  const REGION_ALIASES = {
    hcm: ['ho chi minh', 'tp hcm', 'tphcm', 'hcm', 'sai gon', 'sg'],
    hn: ['ha noi', 'hn'],
    dn: ['da nang'],
    hue: ['hue'],
    hp: ['hai phong'],
    ct: ['can tho'],
    dna: ['dong nai', 'bien hoa']
  };
  const regions = () => (window.WeBuyRegions || []).filter(r => r.code !== 'all');
  const regionName = code => (window.WeBuyRegions || []).find(r => r.code === code)?.name || ({ hcm: 'TP.HCM', hn: 'TP. Hà Nội', dn: 'Đà Nẵng', hue: 'TP. Huế', hp: 'Hải Phòng', ct: 'Cần Thơ', dna: 'Đồng Nai', all: 'Toàn quốc' }[code] || code);
  function findRegion(q) {
    if (hasAny(q, ['gan toi', 'gan minh', 'gan day', 'khu vuc cua toi', 'khu vuc cua minh', 'cho toi o', 'noi toi o', 'khu toi'])) {
      const saved = readJSON(LOCATION_KEY, null);
      if (saved && saved.code && saved.code !== 'all') return saved.code;
    }
    for (const [code, list] of Object.entries(REGION_ALIASES)) if (hasAny(q, list)) return code;
    for (const r of regions()) {
      const n = words(r.name).replace(/^tp /, '');
      if (n.length > 2 && has(q, n)) return r.code;
    }
    return null;
  }

  /* ------------------------------------------------------------------ Danh mục */
  const CATEGORY_TERMS = [
    ['Balo & túi ví', ['balo', 'ba lo', 'tui', 'tui xach', 'tui deo', 'tui vi', 'vi nu', 'vi da', 'vi tien', 'cai vi', 'vi cam tay', 'cap']],
    ['Áo thun', ['ao thun', 'ao phong', 'ao', 'quan ao', 'thoi trang']],
    ['Thiết bị gia dụng', ['gia dung', 'do gia dung', 'binh giu nhiet', 'binh nuoc', 'den ban', 'den hoc', 'den ngu', 'quat', 'noi com', 'noi chien', 'am sieu toc']],
    ['Trang sức', ['trang suc', 'day chuyen', 'vong tay', 'vong co', 'lac tay', 'bong tai', 'khuyen tai', 'chiec nhan', 'nhan bac', 'nhan doi']],
    ['Thiết bị điện tử', ['dien tu', 'do cong nghe', 'tai nghe', 'loa', 'ban phim', 'chuot', 'sac du phong', 'dong ho thong minh']],
    ['Sắc đẹp', ['sac dep', 'lam dep', 'my pham', 'kem chong nang', 'chong nang', 'son', 'duong da', 'skincare', 'mun', 'trang diem']]
  ];
  const GENERIC_TERMS = new Set(['gia dung', 'do gia dung', 'dien tu', 'do cong nghe', 'trang suc', 'sac dep', 'lam dep', 'my pham', 'thoi trang', 'quan ao', 'ao']);
  const findCategoryTerm = q => { for (const [name, terms] of CATEGORY_TERMS) { const t = terms.find(x => has(q, x)); if (t) return { name, term: t }; } return null; };
  /* Bỏ tên tỉnh/thành khỏi câu để "Hà Nội" không bị hiểu thành "nồi", "Sơn La" thành "son"... */
  function stripRegions(q) {
    let out = ' ' + q + ' ';
    const names = Object.values(REGION_ALIASES).flat().concat(regions().map(r => words(r.name).replace(/^tp /, '')).filter(n => n.length > 2));
    names.sort((a, b) => b.length - a.length).forEach(n => { out = out.split(' ' + n + ' ').join(' '); });
    return out.trim().replace(/\s+/g, ' ');
  }
  /* Lấy lại cụm từ có dấu trong tên sản phẩm, VD 'den ban' → 'đèn bàn' */
  function prettyTerm(name, term) {
    const orig = String(name).split(/\s+/), n = term.split(' ').length;
    for (let i = 0; i + n <= orig.length; i++) { const part = orig.slice(i, i + n).join(' '); if (words(part) === term) return part.toLowerCase(); }
    return term;
  }
  /* Thu hẹp sản phẩm theo câu hỏi: một sản phẩm cụ thể > từ khóa cụ thể trong danh mục > cả danh mục > nhóm khớp từ khóa */
  function narrow(q0) {
    const q = stripRegions(q0), m = matchProducts(q), ct = findCategoryTerm(q);
    if (m.length && (m.length === 1 || m[0].score > m[1].score) && m[0].score >= 3) return { kind: 'one', product: m[0].p, label: m[0].p.name };
    if (ct) {
      let list = products().filter(p => p.category === ct.name), label = ct.name;
      if (!GENERIC_TERMS.has(ct.term)) {
        const named = list.filter(p => has(words(p.name), ct.term));
        if (named.length) { list = named; label = prettyTerm(named[0].name, ct.term); }
      }
      return { kind: 'many', products: list, label, category: ct.name };
    }
    if (m.length) { const best = m[0].score; return { kind: 'many', products: m.filter(x => x.score >= best - 1).map(x => x.p), label: 'từ khóa bạn hỏi' }; }
    return null;
  }

  /* ------------------------------------------------------------------ Ngân sách
   * Chỉ hiểu là tiền khi: có đơn vị (k, nghìn, tr, triệu, đ, đồng, vnd), hoặc số >= 1000,
   * hoặc đứng sau từ chỉ tiền (dưới, tầm, khoảng, tối đa, ngân sách, có...) và không đi kèm đơn vị đếm (người, nhóm...). */
  const COUNT_UNITS = ['nguoi', 'nhom', 'thanh', 'mon', 'cai', 'chiec', 'sp', 'san', 'ngay', 'gio', 'phut', 'xu', 'lan', 'luot', 'suat', 'sao', 'phan'];
  function parseAmount(numStr, unit, extra) {
    let digits = numStr;
    if (/^\d{1,3}([.,]\d{3})+$/.test(digits)) digits = digits.replace(/[.,]/g, '');
    let n = Number(digits.replace(',', '.'));
    if (!Number.isFinite(n)) return null;
    if (['k', 'nghin', 'ngan', 'ng'].includes(unit)) n *= 1000;
    else if (['tr', 'trieu', 'cu'].includes(unit)) n = n * 1000000 + (extra ? Number(extra) * (extra.length === 1 ? 100000 : 1000) : 0);
    else if (!unit && n < 1000) n *= 1000;
    return n > 0 ? n : null;
  }
  function findBudget(q) {
    const re = /(\d[\d.,]*)\s*(trieu|nghin|ngan|dong|vnd|ng|tr|cu|k|d)?(?![a-z])\s*(\d{1,3})?(?:\s+([a-z]+))?/g;
    const found = [];
    let m;
    while ((m = re.exec(q))) {
      const unit = m[2] || '', next = m[4] || '';
      const before = q.slice(0, m.index).trim().split(' ').slice(-2).join(' ');
      const moneyContext = /(duoi|tam|khoang|toi da|ngan sach|budget|co|re hon|tren|tu|den|hon|gia|tien)$/.test(before);
      const rawNum = Number(m[1].replace(/[.,]/g, ''));
      if (!unit && COUNT_UNITS.includes(next)) continue;
      if (!unit && rawNum < 1000 && !moneyContext) continue;
      const v = parseAmount(m[1], unit, unit && (unit === 'tr' || unit === 'trieu' || unit === 'cu') ? m[3] : null);
      if (v) found.push({ v, before });
    }
    if (!found.length) return null;
    if (found.length >= 2 && (has(q, 'tu') || has(q, 'den') || q.includes(' - '))) {
      const [a, b] = [found[0].v, found[1].v].sort((x, y) => x - y);
      return { min: a, max: b };
    }
    const f = found[0];
    if (/(tren|hon|tu)$/.test(f.before) && !/(re hon)$/.test(f.before)) return { min: f.v, max: null };
    return { min: null, max: f.v };
  }

  /* ------------------------------------------------------------------ Từ khóa sản phẩm */
  const STOP = new Set(('co khong ko k nao nhom mua chung cho toi minh ban la gi voi va cua the nay do duoc can muon tim kiem san pham mon cai chiec ' +
    'gia bao nhieu re dat dang mo sap du so luong nguoi thanh vien con thieu o tai tu den duoi tren khoang tam nghin trieu dong nhat nhu hay giup xem goi y ' +
    'ai em anh chi oi a nhe nha voi di thi ma neu khi vay roi chua da se dang it nhieu mot hai ba hon het han gio phut ngay hom nay ' +
    'shop webuy trang web loai kieu mau nhung cac moi tot dep hot ban chay can tiem tiet kiem sale giam duoi tren').split(' '));
  const productIndex = () => products().map(p => {
    const t = words(p.name).split(' ');
    return { p, tokens: new Set(t), bigrams: new Set(t.slice(1).map((w, i) => t[i] + ' ' + w)) };
  });
  function matchProducts(q) {
    const qt = q.split(' ').filter(w => w.length >= 2 && !STOP.has(w));
    if (!qt.length) return [];
    const qb = q.split(' ').slice(1).map((w, i, a) => q.split(' ')[i] + ' ' + w);
    return productIndex().map(({ p, tokens, bigrams }) => {
      let score = 0;
      qt.forEach(w => { if (tokens.has(w)) score += w.length >= 4 ? 2 : 1; });
      qb.forEach(b => { if (bigrams.has(b)) score += 3; });
      return { p, score };
    }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score);
  }

  /* ------------------------------------------------------------------ Dữ liệu nhóm (local hoặc cloud) */
  const api = () => (window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' && !window.WeBuyLan) ? window.WeBuyAPI : null;
  function localGroups() {
    const uid = readJSON(UID_KEY, null), list = readJSON(GROUP_KEY, []);
    return (Array.isArray(list) ? list : []).map(g => {
      const p = products().find(x => String(x.id) === String(g.productId));
      if (!p) return null;
      const count = (Number(g.demoCount) || 0) + (Array.isArray(g.members) ? g.members.length : 0);
      const need = Number(g.need) || Number(p.minMembers) || 2;
      const endsAt = Number(g.endsAt);
      return { id: g.id, product: p, count, need, missing: Math.max(0, need - count), endsAt, regionCode: g.regionCode || 'all',
        open: Date.now() < endsAt && count < need, mine: Array.isArray(g.members) && g.members.includes(uid) };
    }).filter(Boolean);
  }
  /* Nhớ danh sách nhóm 30 giây và tải sẵn khi mở trợ lý, để câu hỏi về nhóm trả lời ngay */
  let groupCache = null;
  function loadGroups() {
    if (groupCache && Date.now() - groupCache.at < 30000) return groupCache.p;
    const p = fetchGroups();
    groupCache = { at: Date.now(), p };
    p.then(list => { if (!list.length) groupCache = null; }, () => { groupCache = null; });
    return p;
  }
  async function fetchGroups() {
    const a = api();
    if (a && a.groups && a.groups.listOpen) {
      try {
        const res = await a.groups.listOpen({ pageSize: 48 });
        const items = res.items || res.groups || [];
        return items.map(item => {
          const g = item.group || item, p0 = item.product || {};
          const p = products().find(x => String(x.id) === String(p0.id)) || { ...p0, id: String(p0.id) };
          const need = Number(g.capacity), count = Number(g.occupied);
          return { id: g.id, product: p, count, need, missing: Math.max(0, need - count), endsAt: Date.parse(g.endsAt),
            regionCode: g.regionCode || 'all', open: g.status === 'OPEN', mine: !!item.myReservation };
        });
      } catch (e) { throw e; } // Không dùng dữ liệu demo trong chế độ thật.
    }
    return localGroups();
  }

  /* ------------------------------------------------------------------ Giao diện */
  const root = document.createElement('div');
  root.id = 'weby-assistant';
  root.innerHTML = `<button class="assistant-launch" type="button" aria-label="Mở trợ lý mua chung" aria-expanded="false"><span aria-hidden="true">✦</span><b>Trợ lý WeBuy</b></button><section class="assistant-panel" hidden aria-label="Trợ lý mua chung"><header><div><strong>Trợ lý mua chung WeBuy</strong><small>Tra cứu sản phẩm, nhóm mua & đấu giá ngược</small></div><button type="button" class="assistant-close" aria-label="Đóng">×</button></header><div class="assistant-messages" aria-live="polite"></div><form class="assistant-form"><input name="question" placeholder="Hỏi sản phẩm, nhóm, đấu giá, Xu..." autocomplete="off" maxlength="200" required><button type="submit">Gửi</button></form><p class="assistant-disclaimer"></p></section>`;
  const footer = document.querySelector('.site-footer');
  if (footer) footer.before(root);
  else document.body.append(root);
  root.insertAdjacentHTML('beforeend', '<button type="button" class="mobile-checkin" data-wbr-open>Điểm danh</button>');
  const style = document.createElement('style');
  style.textContent = `.assistant-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.assistant-chip{border:1px solid var(--wb-line,#dfe7dc);background:#fff;color:var(--wb-green-700,#0d6b47);border-radius:20px;padding:5px 10px;font:inherit;font-size:11px;font-weight:700;cursor:pointer}.assistant-chip:hover{background:var(--wb-green-700,#0d6b47);color:#fff}.assistant-message ul{margin:6px 0 0;padding-left:18px}.assistant-message li{margin:2px 0}.assistant-product .ap-tag{display:inline-block;margin-top:3px;font-size:9px;font-weight:800;color:#b44b00;background:#fff1e4;border-radius:10px;padding:1px 7px}.assistant-more{display:inline-block;margin-top:8px;font-weight:800;color:var(--wb-green-700,#0d6b47)}`;
  document.head.append(style);
  const launch = root.querySelector('.assistant-launch'), panel = root.querySelector('.assistant-panel'), messages = root.querySelector('.assistant-messages');

  function append(html, klass = 'assistant-bot') {
    const n = document.createElement('div');
    n.className = 'assistant-message ' + klass;
    n.innerHTML = html;
    n.querySelectorAll('img').forEach(img => img.addEventListener('error', () => img.removeAttribute('src')));
    messages.append(n);
    messages.scrollTop = messages.scrollHeight;
  }
  const chips = list => `<div class="assistant-chips">${list.map(t => `<button type="button" class="assistant-chip" data-ask="${esc(t)}">${esc(t)}</button>`).join('')}</div>`;
  const DEFAULT_CHIPS = ['Có những cuộc đấu giá nào?', 'Nhóm nào sắp đủ người?', 'Có 300k mua balo', 'Sản phẩm tiết kiệm nhất', 'Phí ship về Hà Nội', 'Có mã giảm giá không?', 'Mua chung là gì?'];

  const productCard = (p, line2, line3, tag) => `<a class="assistant-product" href="product-detail.html?id=${encodeURIComponent(p.id)}"><img src="${esc(api()?.imageUrl(p.image, p.id) || p.image)}" alt=""><span><b>${esc(p.name)}</b><small>${esc(line2)}</small>${line3 ? `<small>${esc(line3)}</small>` : ''}${tag ? `<span class="ap-tag">${esc(tag)}</span>` : ''}</span><i>→</i></a>`;
  const groupLine = g => `${g.count}/${g.need} thành viên · ${g.missing ? `thiếu ${g.missing} người` : 'đã đủ'} · ${regionName(g.regionCode)} · ${timeLeft(g.endsAt - Date.now())}`;

  /* ------------------------------------------------------------------ Câu trả lời chính sách */
  const FAQ = [
    { id: 'create', test: q => hasAny(q, ['tao nhom', 'lap nhom', 'mo nhom moi', 'tao nhom moi', 'moi ban', 'moi ban be', 'chia se nhom', 'ru ban']),
      answer: () => `Tạo nhóm mua chung:<ul><li>Mở trang sản phẩm → bấm <b>Mua chung</b>. Chọn nhóm hoặc bấm Tạo nhóm.</li><li>Bấm <b>Chia sẻ cho bạn bè</b> để gửi link hoặc QR mời người khác vào.</li><li>Bấm Xác nhận suất và thanh toán để được tính vào nhóm.</li></ul>Tạo hoặc vào nhóm còn được thêm 1 lượt chơi game nhận Xu.` },
    { id: 'how', test: q => hasAny(q, ['mua chung la gi', 'mua chung nhu the nao', 'mua chung hoat dong', 'cach mua chung', 'cach tham gia', 'tham gia nhom nhu the nao', 'tham gia nhom the nao', 'tao nhom', 'lap nhom', 'mo nhom', 'webuy la gi', 'quy trinh'])
        || (has(q, 'mua chung') && hasAny(q, ['la gi', 'the nao', 'ra sao', 'cach'])),
      answer: () => `<b>Mua chung</b> là nhiều người cùng giữ suất một sản phẩm để được <b>giá nhóm</b> rẻ hơn giá lẻ.<ul><li>Chọn sản phẩm → bấm <b>Mua chung</b> để vào nhóm đang mở hoặc tạo nhóm mới.</li><li>Mời bạn bè bằng link hoặc QR để nhóm đủ người trước hạn chốt.</li><li>Chọn Xác nhận suất và thanh toán. Nếu nhóm hết hạn khi chưa đủ người, hệ thống tự hủy và hoàn 100% số tiền đã trả.</li></ul><a class="assistant-more" href="about.html#quy-trinh">Xem quy trình chi tiết →</a>` },
    { id: 'cancel', test: q => hasAny(q, ['huy don', 'huy dat', 'hoan tien', 'tra hang', 'doi tra', 'hoan xu', 'roi nhom', 'thoat nhom', 'huy nhom']),
      answer: () => `Trong <a href="order-payment.html">Đơn hàng</a>, bạn có thể hủy đơn chưa thanh toán. Khi còn chờ đủ người, chọn <b>Hủy đơn và hoàn tiền</b> để trả suất và nhận lại 100% số tiền đã trả, Xu và lượt voucher. Nhóm hết hạn khi chưa đủ người sẽ tự hủy và hoàn tiền. Khi chờ lấy hàng hoặc đang giao, cả hai thao tác đều bị khóa. Sau khi giao, áp dụng chính sách đổi trả.` },
    { id: 'xu', test: q => hasAny(q, ['xu', 'diem danh', 'vi xu', 'tich diem', 'diem thuong']),
      answer: () => `<b>Xu WeBuy</b><ul><li>Điểm danh mỗi ngày: 7 ngày liên tiếp nhận tổng <b>140 xu</b> (10, 10, 15, 20, 20, 25, 40). Bỏ một ngày là chuỗi bắt đầu lại.</li><li>Chơi mini game: mỗi lượt nhận 5–30 xu, tối đa 3 lượt/ngày.</li><li>Dùng: <b>1 xu = 100đ</b>, từ 10 xu trở lên, giảm tối đa <b>10% tiền hàng</b>.</li><li>Hủy đơn: xu đã dùng được hoàn lại một lần vào ví.</li></ul><a class="assistant-more" href="policy.html#xu">Chính sách Xu →</a>` },
    { id: 'voucher', test: q => hasAny(q, ['voucher', 'ma giam', 'ma giam gia', 'ma khuyen mai', 'khuyen mai', 'coupon', 'code', 'ma code', 'uu dai']),
      answer: () => {
        const list = (window.WeBuyExtras && window.WeBuyExtras.vouchers ? window.WeBuyExtras.vouchers() : readJSON('webuy_demo_v2_vouchers', null)) || [
          { code: 'WEBUY10', description: 'Giảm 10% tối đa 30.000đ cho đơn từ 200.000đ', active: true },
          { code: 'GIAM20K', description: 'Giảm 20.000đ cho đơn từ 150.000đ', active: true },
          { code: 'BANMOI50K', description: 'Khách mới: giảm 50.000đ cho đơn từ 300.000đ', active: true }];
        const live = list.filter(v => v.active !== false && (!v.endsAt || Date.parse(v.endsAt) > Date.now()));
        return `Hiện có ${live.length} mã giảm giá:<ul>${live.map(v => `<li><b>${esc(v.code)}</b>: ${esc(v.description)}</li>`).join('')}</ul>Nhập mã ở bước <b>Thanh toán</b>, mỗi đơn dùng một mã. Voucher được trừ trước, sau đó mới trừ Xu.`;
      } },
    { id: 'ship', test: q => hasAny(q, ['ship', 'phi ship', 'van chuyen', 'giao hang', 'phi giao', 'freeship', 'free ship', 'mien phi van chuyen', 'bao lau thi nhan', 'may ngay', 'khi nao nhan']),
      answer: q => {
        const Z = { hcm: [18000, 299000, 2], hn: [18000, 299000, 2], dn: [25000, 399000, 3], hp: [25000, 399000, 3], ct: [25000, 399000, 3], hue: [25000, 399000, 3], dna: [22000, 399000, 3] };
        const code = findRegion(q);
        if (code) {
          const [fee, free, eta] = Z[code] || [32000, 499000, 5];
          return `Giao về <b>${esc(regionName(code))}</b>: phí <b>${money(fee)}</b>, <b>miễn phí</b> cho đơn từ ${money(free)} (tính trên tiền hàng sau voucher và Xu). Thời gian dự kiến khoảng ${eta} ngày.`;
        }
        return `Phí ship theo khu vực nhận hàng:<ul><li>TP.HCM, Hà Nội: 18.000đ, miễn phí từ 299.000đ (~2 ngày)</li><li>Đà Nẵng, Hải Phòng, Cần Thơ, Huế: 25.000đ, miễn phí từ 399.000đ (~3 ngày)</li><li>Đồng Nai: 22.000đ, miễn phí từ 399.000đ (~3 ngày)</li><li>Tỉnh khác: 32.000đ, miễn phí từ 499.000đ (~5 ngày)</li></ul>Bạn hỏi kèm tỉnh (VD: “phí ship về Đà Nẵng”) để mình tính đúng khu vực.`;
      } },
    { id: 'pay', test: q => hasAny(q, ['thanh toan', 'tra tien', 'cod', 'chuyen khoan', 'the tin dung', 'momo', 'vnpay', 'zalopay']),
      answer: () => `Đồ án dùng <b>cổng thanh toán sandbox</b> (mô phỏng, không trừ tiền thật). Sau khi đặt đơn bạn chọn kết quả thanh toán; máy chủ xác thực chữ ký và đúng số tiền rồi mới chuyển đơn sang <b>Đã thanh toán</b>. VNPay Sandbox được dùng để mô phỏng, không thu tiền ngân hàng thật.` },
    { id: 'review', test: q => hasAny(q, ['danh gia', 'review', 'binh luan', 'nhan xet', 'cham sao']),
      answer: () => `Chỉ người đã mua và thanh toán sản phẩm mới viết được đánh giá (1–5 sao), mỗi sản phẩm một đánh giá, có thể sửa hoặc xóa. Mở trang chi tiết sản phẩm và kéo xuống mục <b>Đánh giá</b>.` },
    { id: 'seller', test: q => hasAny(q, ['ban hang', 'mo shop', 'dang ban', 'nguoi ban', 'kenh nguoi ban', 'seller']),
      answer: () => `Muốn bán trên WeBuy, vào <a href="seller-center.html">Kênh người bán</a> để đăng ký cửa hàng. Sản phẩm cần ảnh, mô tả, giá nhóm ≤ giá lẻ và nhóm tối thiểu 2 người.` }
  ];

  /* ------------------------------------------------------------------ Nhóm */
  const isGroupQuestion = q => hasAny(q, ['nhom', 'keo', 'ghep don', 'ghep nhom', 'sap du', 'gan du', 'con thieu', 'thieu nguoi', 'du nguoi', 'du so luong', 'so luong', 'sap chot', 'sap het han', 'dang mo', 'ai dang mua', 'nguoi tham gia'])
    || (has(q, 'mua chung') && hasAny(q, ['nao', 'dang', 'co', 'con', 'sap', 'nhung']));
  async function answerGroups(q, budget) {
    const all = await loadGroups();
    let open = all.filter(g => g.open);
    if (hasAny(q, ['cua toi', 'cua minh', 'toi da tham gia', 'minh da tham gia', 'toi dang tham gia', 'nhom toi'])) {
      const mine = all.filter(g => g.mine);
      if (!mine.length) return append(`Bạn chưa tham gia nhóm nào trên trình duyệt này.` + chips(['Nhóm nào sắp đủ người?']));
      return append(`Bạn đang ở ${mine.length} nhóm:` + mine.slice(0, 4).map(g => productCard(g.product, groupLine(g), `Giá nhóm ${money(g.product.group)}`)).join(''));
    }
    const filters = [];
    const region = findRegion(q), nar = narrow(q);
    if (region) { open = open.filter(g => g.regionCode === region); filters.push(`ở <b>${esc(regionName(region))}</b>`); }
    if (nar) {
      const ids = new Set((nar.kind === 'one' ? [nar.product] : nar.products).map(p => String(p.id)));
      open = open.filter(g => ids.has(String(g.product.id)));
      filters.push(nar.kind === 'one' ? `sản phẩm <b>${esc(nar.label)}</b>` : nar.category ? (nar.label === nar.category ? `danh mục <b>${esc(nar.label)}</b>` : `<b>${esc(nar.label)}</b>`) : esc(nar.label));
    }
    if (budget) {
      open = open.filter(g => (!budget.max || g.product.group <= budget.max) && (!budget.min || g.product.group >= budget.min));
      filters.push(budget.max ? `giá nhóm tối đa <b>${money(budget.max)}</b>` : `giá nhóm từ <b>${money(budget.min)}</b>`);
    }
    const onlyOne = /thieu (1|mot) (nguoi|suat|ban)/.test(q) || hasAny(q, ['chi con 1', 'chi thieu 1', 'con 1 nguoi', 'con mot nguoi']);
    if (onlyOne) open = open.filter(g => g.missing === 1);
    const endingSoon = hasAny(q, ['sap het han', 'sap het gio', 'sap chot', 'sap ket thuc', 'gan het han', 'gan het gio', 'het han som']);
    const nearFull = onlyOne || hasAny(q, ['sap du', 'gan du', 'sap xong', 'sap thanh', 'con thieu', 'thieu it', 'du so luong', 'du nguoi', 'it nguoi nua', 'sap dat']);
    if (endingSoon) open.sort((a, b) => a.endsAt - b.endsAt || a.missing - b.missing);
    else open.sort((a, b) => a.missing - b.missing || a.endsAt - b.endsAt);
    const scope = filters.length ? ' ' + filters.join(', ') : '';
    if (!open.length) {
      const total = all.filter(g => g.open).length;
      return append(`Hiện không có nhóm đang mở${scope}${onlyOne ? ' chỉ thiếu 1 người' : ''}. ${total ? `Toàn hệ thống đang có ${total} nhóm mở khác.` : ''}` +
        chips(total ? ['Nhóm nào sắp đủ người?', 'Nhóm sắp hết hạn'] : ['Mua chung là gì?']) + `<a class="assistant-more" href="groups.html">Xem tất cả nhóm →</a>`);
    }
    const top = open.slice(0, 4);
    let intro;
    if (endingSoon) intro = `Các nhóm${scope} <b>sắp hết hạn</b>, vào sớm để kịp chốt:`;
    else if (nearFull) {
      const ones = open.filter(g => g.missing === 1).length;
      intro = ones ? `Có <b>${ones} nhóm</b>${scope} chỉ còn <b>thiếu 1 người</b> là đủ. Những nhóm gần đủ nhất:` : `Chưa có nhóm${scope} nào chỉ thiếu 1 người. Những nhóm gần đủ nhất:`;
    } else intro = `Đang có <b>${open.length} nhóm mở</b>${scope}. Ưu tiên nhóm gần đủ người:`;
    append(intro + top.map((g, i) => productCard(g.product, groupLine(g), `Giá nhóm ${money(g.product.group)} (lẻ ${money(g.product.retail)}, tiết kiệm ${savingPct(g.product)}%)`, i === 0 && g.missing === 1 ? 'Chỉ cần thêm 1 người' : '')).join('') +
      (open.length > top.length ? `<a class="assistant-more" href="groups.html">Xem thêm ${open.length - top.length} nhóm →</a>` : `<a class="assistant-more" href="groups.html">Mở trang Nhóm mua →</a>`));
  }

  /* ------------------------------------------------------------------ Sản phẩm */
  async function answerProducts(q, budget) {
    const region = findRegion(q), nar = narrow(q), category = nar && nar.category;
    const groups = await loadGroups();
    const openOf = p => groups.filter(g => g.open && String(g.product.id) === String(p.id)).sort((a, b) => a.missing - b.missing);
    const sortCheap = hasAny(q, ['re nhat', 'gia thap', 're', 'gia re', 'binh dan', 'tiet kiem tien']);
    const sortExpensive = hasAny(q, ['dat nhat', 'cao cap', 'gia cao', 'xin nhat']);
    const sortSaving = hasAny(q, ['tiet kiem nhat', 'tiet kiem nhieu', 'giam nhieu', 'giam sau', 'sale', 'giam gia nhieu', 'loi nhat', 'hoi nhat', 'chenh lech']);
    const sortPopular = hasAny(q, ['ban chay', 'pho bien', 'hot', 'nhieu nguoi mua', 'duoc quan tam', 'noi bat']);

    /* Hỏi cụ thể về một sản phẩm (giá, nhóm) */
    const single = nar && (nar.kind === 'one' ? nar.product : nar.products.length === 1 ? nar.products[0] : null);
    if (single && !budget) {
      const p = single, open = openOf(p);
      const lines = `Giá lẻ ${money(p.retail)} · Giá nhóm ${money(p.group)} (tiết kiệm ${savingPct(p)}%) · nhóm từ ${p.minMembers} người`;
      const groupInfo = open.length ? `Đang có ${open.length} nhóm mở, gần đủ nhất: ${groupLine(open[0])}.` : 'Chưa có nhóm nào đang mở, bạn có thể tạo nhóm mới.';
      append(`Thông tin <b>${esc(p.name)}</b>:` + productCard(p, lines, `Danh mục ${p.category}`) + `<p style="margin:8px 0 0">${esc(groupInfo)}</p>`);
      return true;
    }

    let list = products().slice();
    const reasons = [];
    if (nar) {
      const ids = new Set((nar.kind === 'one' ? [nar.product] : nar.products).map(p => p.id));
      list = list.filter(p => ids.has(p.id));
      reasons.push(nar.kind === 'one' ? `sản phẩm <b>${esc(nar.label)}</b>` : nar.category ? (nar.label === nar.category ? `danh mục <b>${esc(nar.label)}</b>` : `<b>${esc(nar.label)}</b>`) : esc(nar.label));
    }
    if (budget) {
      list = list.filter(p => (!budget.max || p.group <= budget.max) && (!budget.min || p.group >= budget.min));
      reasons.push(budget.max && budget.min ? `giá nhóm từ <b>${money(budget.min)}</b> đến <b>${money(budget.max)}</b>` : budget.max ? `giá nhóm không quá <b>${money(budget.max)}</b>` : `giá nhóm từ <b>${money(budget.min)}</b>`);
    }
    if (region) {
      const ids = new Set(groups.filter(g => g.open && g.regionCode === region).map(g => String(g.product.id)));
      list = list.filter(p => ids.has(String(p.id))); reasons.push(`có nhóm mở ở <b>${esc(regionName(region))}</b>`);
    }
    if (sortSaving) { list.sort((a, b) => savingPct(b) - savingPct(a)); reasons.push('xếp theo mức tiết kiệm'); }
    else if (sortExpensive) { list.sort((a, b) => b.group - a.group); reasons.push('xếp giá cao trước'); }
    else if (sortPopular) { list.sort((a, b) => (b.initialMembers || 0) / b.minMembers - (a.initialMembers || 0) / a.minMembers); reasons.push('xếp theo độ quan tâm'); }
    else if (budget && budget.max && !sortCheap) list.sort((a, b) => b.group - a.group); // sát ngân sách trước
    else list.sort((a, b) => a.group - b.group);

    if (!nar && !budget && !region && !sortSaving && !sortExpensive && !sortCheap && !sortPopular) return false;
    if (!list.length) {
      const pool = nar ? (nar.kind === 'one' ? [nar.product] : nar.products) : products();
      const near = budget && budget.max ? pool.slice().sort((a, b) => a.group - b.group).find(p => p.group > budget.max) : null;
      append(`Mình chưa thấy sản phẩm nào theo ${reasons.join(', ')}.` + (near ? ` Lựa chọn gần ngân sách nhất là:` + productCard(near, `Giá nhóm ${money(near.group)} · lẻ ${money(near.retail)}`, `Cần thêm ${money(near.group - budget.max)} so với ngân sách`) : '') + chips(['Sản phẩm tiết kiệm nhất', 'Nhóm nào sắp đủ người?']));
      return true;
    }
    const top = list.slice(0, 3);
    append(`Mình lọc theo ${reasons.join(', ') || 'catalog'}, có <b>${list.length}</b> sản phẩm. Gợi ý:` + top.map(p => {
      const open = openOf(p);
      return productCard(p, `Giá nhóm ${money(p.group)} · lẻ ${money(p.retail)} · tiết kiệm ${savingPct(p)}%`,
        open.length ? `${open.length} nhóm mở, gần đủ nhất ${open[0].missing ? `thiếu ${open[0].missing} người` : 'đã đủ'} (${regionName(open[0].regionCode)})` : `Chưa có nhóm mở · cần ${p.minMembers} người`,
        open[0] && open[0].missing === 1 ? 'Nhóm chỉ thiếu 1 người' : '');
    }).join('') + (list.length > 3 ? `<a class="assistant-more" href="products.html${category ? '?category=' + encodeURIComponent(category) : ''}">Xem tất cả ${list.length} sản phẩm →</a>` : ''));
    return true;
  }

  /* ------------------------------------------------------------------ Điều phối */
  async function respond(text, fallback = true) {
    const q = words(text);
    if (!q) return;
    if (/^(xin chao|chao|hi|hello|helo|alo|hey)( (ban|shop|em|ad|admin|webuy))?$/.test(q) || q === 'chao ban') {
      return append('Chào bạn! Mình có thể tìm sản phẩm, nhóm mua, đấu giá ngược, phí ship, Xu và voucher. Bạn muốn hỏi gì?' + chips(DEFAULT_CHIPS));
    }
    if (hasAny(q, ['cam on', 'thank', 'thanks', 'tks', 'ok cam on'])) return append('Không có gì nhé! Cần gì cứ hỏi mình tiếp.');
    if (hasAny(q, ['ban lam duoc gi', 'giup duoc gi', 'huong dan', 'tro giup', 'help', 'ban la ai'])) {
      return append('Mình là trợ lý mua chung của WeBuy. Mình có thể:<ul><li>Tìm sản phẩm theo danh mục, ngân sách, khoảng giá</li><li>Chỉ nhóm đang mở, sắp đủ người, sắp hết hạn, theo khu vực</li><li>Báo giá lẻ, giá nhóm, mức tiết kiệm của từng sản phẩm</li><li>Giải đáp phí ship, voucher, Xu, thanh toán, hủy đơn</li></ul>' + chips(DEFAULT_CHIPS));
    }
    /* Câu hỏi về NHÓM được ưu tiên trước FAQ "mua chung là gì" chỉ khi không phải câu hỏi cách làm */
    const faq = FAQ.find(f => f.test(q));
    if (faq && ['how', 'create'].includes(faq.id)) return append(faq.answer(q));
    // Preserve decimal and thousands separators only within amounts.
    const budget = findBudget(norm(text).replace(/(\d)[.,](?!\d)/g, '$1 ').replace(/[^a-z0-9.,]+/g, ' ').trim());
    if (isGroupQuestion(q) && !faq) return answerGroups(q, budget);
    if (faq) return append(faq.answer(q));
    if (await answerProducts(q, budget)) return;
    if (!fallback) return false; // để AI trả lời câu bộ quy tắc chưa hiểu
    append('Mình chưa hiểu rõ câu hỏi. Bạn thử hỏi theo các mẫu dưới đây, hoặc ghi rõ món cần mua và ngân sách (VD: “có 300k mua balo”).' + chips(DEFAULT_CHIPS));
  }

  /* ------------------------------------------------------------------ Sự kiện */
  let greeted = false;
  function open() {
    panel.hidden = false; launch.setAttribute('aria-expanded', 'true'); showMode();
    loadGroups().catch(() => {}); // tải sẵn nhóm trong lúc người dùng gõ câu hỏi
    if (!greeted) { greeted = true; append('Chào bạn! Mình có thể tra cứu sản phẩm, nhóm đang mở, đấu giá ngược, voucher, phí ship và Xu từ WeBuy.' + chips(DEFAULT_CHIPS)); }
    panel.querySelector('input').focus();
  }
  launch.addEventListener('click', () => { if (panel.hidden) open(); else { panel.hidden = true; launch.setAttribute('aria-expanded', 'false'); } });
  root.querySelector('.assistant-close').addEventListener('click', () => { panel.hidden = true; launch.setAttribute('aria-expanded', 'false'); });
  /* ------------------------------------------------------------------ Trả lời bằng AI (Edge Function weby-chat) */
  const DISCLAIMER_AI = 'Trợ lý tra cứu dữ liệu WeBuy: sản phẩm, nhóm, đấu giá ngược và chính sách. Kiểm tra giá và điều kiện cuối tại trang tương ứng.';
  const DISCLAIMER_RULES = 'Trợ lý dự phòng: chỉ báo dữ liệu đã tra cứu được, không tự xác nhận tồn kho hay giá chốt.';
  let aiOff = window.WEBUY_API_CONFIG?.assistantAI === false;
  const aiEnabled = () => !aiOff && !!(api() && api().assistant);
  const disclaimer = root.querySelector('.assistant-disclaimer');
  const showMode = () => { disclaimer.textContent = aiEnabled() ? DISCLAIMER_AI : DISCLAIMER_RULES; };
  showMode();
  const history = []; // [{ role: 'user' | 'assistant', content }] gửi kèm để AI hiểu ngữ cảnh
  /* Markdown tối giản và an toàn: **đậm**, gạch đầu dòng, link tương đối trong site */
  function renderAnswer(md) {
    const inline = t => esc(t)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
        const h = href.replace(/&amp;/g, '&');
        return /^[a-z0-9-]+\.html([?#][^"'<>\s]*)?$/i.test(h) ? `<a href="${esc(h)}">${label}</a>` : label;
      });
    let html = '', list = false;
    String(md).split('\n').forEach(line => {
      const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
      if (m) { if (!list) { html += '<ul>'; list = true; } html += `<li>${inline(m[1])}</li>`; return; }
      if (list) { html += '</ul>'; list = false; }
      if (line.trim()) html += `<p style="margin:0 0 6px">${inline(line)}</p>`;
    });
    return html + (list ? '</ul>' : '');
  }
  /* Câu hỏi về dữ liệu riêng của người dùng (đơn, ví Xu, nhóm của tôi) hoặc câu nối tiếp hội thoại: để AI trả lời */
  const PERSONAL = ['cua toi', 'cua minh', 'cua em', 'toi co bao nhieu', 'minh co bao nhieu', 'em co bao nhieu', 'don hang', 'don cua', 'don toi', 'don minh', 'so du', 'con bao nhieu xu', 'nhom toi', 'nhom minh', 'toi da tham gia', 'minh da tham gia', 'toi dat', 'minh dat'];
  const needsAI = q => hasAny(q, PERSONAL);
  // Không lưu câu trả lời động: dữ liệu nhóm, đấu giá và voucher có thể thay đổi bất kỳ lúc nào.
  try { sessionStorage.removeItem('webuy_ai_answer_cache_v1'); } catch {}
  const AI_TIMEOUT_MS = 20000;
  async function respondAI(text) {
    history.push({ role: 'user', content: text });
    const typing = document.createElement('div');
    typing.className = 'assistant-message assistant-bot';
    typing.textContent = 'Đang tra cứu…';
    messages.append(typing); messages.scrollTop = messages.scrollHeight;
    try {
      let timer;
      const res = await Promise.race([api().assistant.chat(history.slice(-8)),
        new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('AI timeout'), { timeout: true })), AI_TIMEOUT_MS); })]).finally(() => clearTimeout(timer));
      if (!res || typeof res.answer !== 'string' || !res.answer.trim()) throw new Error('Empty AI response');
      typing.remove();
      const cards = (res.products || []).slice(0, 3).map(p0 => {
        const p = p0; // dữ liệu thẻ từ Edge Function, không ghi đè giá bằng catalog cũ
        return productCard(p, `Giá nhóm ${money(p.group)} · lẻ ${money(p.retail)} · tiết kiệm ${savingPct(p)}%`, `Nhóm từ ${p.minMembers} người`);
      }).join('');
      append(renderAnswer(res.answer) + cards);
      history.push({ role: 'assistant', content: String(res.answer).slice(0, 800) });
      return true;
    } catch (e) {
      typing.remove();
      history.pop();
      // Lỗi tạm thời không tắt AI vĩnh viễn và không thay bằng dữ liệu mẫu.
      if (e && e.status === 429) { return false; }
      return false;
    }
  }

  const isAuction = q => hasAny(q, ['dau gia', 'bao gia nguoc', 'yeu cau bao gia', 'reverse bidding', 'bao gia cua', 'bao gia shop']);
  async function fallbackAuction(q) {
    if (hasAny(q, PERSONAL) || hasAny(q, ['shop toi','shop minh','toi da tao','minh da tao','toi gui','minh gui'])) {
      return append('Mục đấu giá/báo giá riêng cần được kiểm tra bằng tài khoản của bạn. Mình chưa tra cứu được; hãy vào <a href="reverse-bidding.html">Đấu giá ngược</a> để xem.');
    }
    if (hasAny(q, ['la gi','cach','huong dan','quy trinh','the nao','ra sao'])) {
      return append('WeBuy có <b>đấu giá ngược</b>: người mua đăng yêu cầu kèm giá mục tiêu, shop báo giá, người mua so sánh và chốt một báo giá, rồi thanh toán suất nhóm. <a href="reverse-bidding.html">Xem Đấu giá ngược</a>.');
    }
    try {
      const result = await api().bidHighlights(12);
      if (!Array.isArray(result)) throw new Error('Invalid auction response');
      const rows = result.filter(x => x && Date.parse(x.deadline) > Date.now());
      if (!rows.length) return append('WeBuy có đấu giá ngược nhưng hiện Bảng tin chưa có yêu cầu mở. <a href="reverse-bidding.html#buyer">Tạo yêu cầu mới</a>.');
      // Bảng tin công khai không phải danh sách riêng; không dùng giá/số báo giá tổng hợp có thể chứa báo giá đã ẩn.
      append('Các yêu cầu đấu giá đang mở trên Bảng tin (tối đa 12):<ul>'+rows.map(x =>
        '<li><b>'+esc(x.productType)+'</b> · '+esc(x.people)+' người dự kiến · giá mục tiêu '+money(x.targetPrice)+'/sản phẩm · hạn '+esc(new Date(x.deadline).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}))+'</li>'
      ).join('')+'</ul>Giá mục tiêu không phải giá chốt. <a href="reverse-bidding.html">Đấu giá ngược</a> · <a href="index.html#ban-tin">Bảng tin</a>');
    } catch { append('WeBuy có đấu giá ngược, nhưng mình chưa tra cứu được danh sách hiện tại. <a href="reverse-bidding.html">Mở trang Đấu giá ngược</a>.'); }
  }
  // Khi chạy Supabase, câu hỏi nghiệp vụ ưu tiên server live, kể cả khi bộ quy tắc biết một câu trả lời cũ.
  async function answer(text) {
    const q = words(text);
    if (api()) {
      if (/^(xin chao|chao|hi|hello|helo|alo|hey)( (ban|shop|em|ad|admin|webuy))?$/.test(q) || hasAny(q,['cam on','thank','thanks','tks'])) return respond(text);
      if (aiEnabled() && await respondAI(text)) return true;
      if (isAuction(q)) return fallbackAuction(q);
      // Khi server chưa phản hồi, không dùng voucher mẫu, dữ liệu nhóm local hoặc thông tin tài khoản giả.
      return append('Mình chưa tra cứu được dữ liệu trực tiếp lúc này. Bạn thử lại hoặc xem <a href="products.html">Sản phẩm</a>, <a href="groups.html">Nhóm mua</a>, <a href="policy.html">Chính sách</a> và <a href="profile.html">Hồ sơ</a>.');
    }
    if (isAuction(q)) return append('WeBuy có đấu giá ngược. Bản này chưa kết nối dữ liệu Supabase; <a href="reverse-bidding.html">mở trang Đấu giá ngược</a> để xem dữ liệu tại đó.');
    return respond(text);
  }
  let queue = Promise.resolve();
  const ask = text => {
    append(esc(text), 'assistant-user');
    queue = queue.then(() => answer(text)).catch(() => append('Có lỗi khi tra cứu, bạn thử lại nhé.'));
    return queue;
  };
  root.querySelector('form').addEventListener('submit', e => {
    e.preventDefault();
    const input = e.currentTarget.elements.question, text = input.value.trim();
    if (!text) return;
    input.value = '';
    ask(text);
  });
  messages.addEventListener('click', e => { const c = e.target.closest('[data-ask]'); if (c) ask(c.dataset.ask); });

  /* Cho phép kiểm thử tự động: window.WeBuyAssistant.ask('...') */
  window.WeBuyAssistant = { ask, answer, respond, respondAI, renderAnswer, isAI: aiEnabled, _parse: { words, findBudget, findCategoryTerm, findRegion, matchProducts, narrow, stripRegions } };
})();
