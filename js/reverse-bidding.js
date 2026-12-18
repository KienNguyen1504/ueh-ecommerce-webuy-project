/* WeBuy reverse bidding. Supabase RPC in live mode, isolated fixtures in mock mode. */
(() => {
  'use strict';

  const KEY = 'webuy_demo_v2_reverse_requests';
  const $ = (selector) => document.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const money = (value) => new Intl.NumberFormat('vi-VN').format(Number(value) || 0) + 'đ';
  const readRequests = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item === 'object') : [];
    } catch {
      return [];
    }
  };
  const api = window.WeBuyAPI;
  const live = api?.mode === 'supabase';
  let requests = live ? [] : readRequests();
  let revision = 0, saving = false;

  async function reloadBids() {
    const ticket = ++revision;
    try {
      const session = await api.auth.getSession();
      const rows = session ? await api.bids('list') : [];
      if (ticket !== revision) return;
      requests = rows;
      if (!session) toast('Đăng nhập để tạo yêu cầu hoặc gửi báo giá.');
    } catch (err) {
      if (ticket !== revision) return;
      requests = [];
      toast(err.message || 'Không tải được báo giá.');
    }
    renderAll();
    revealRequest();
  }

  async function submitBid(action, input, form) {
    if (saving) return;
    saving = true;
    try {
      if (!await api.auth.getSession()) return toast('Vui lòng đăng nhập trước.');
      const result = await api.bids(action, input);
      document.dispatchEvent(new Event('webuy:bids-updated'));
      if (action === 'accept' && result?.groupId) {
        toast('Đã chốt giá. Nhóm mua đã mở, đang chuyển tới thanh toán…');
        saving = false;
        return payGroup(result.groupId);
      }
      form?.reset();
      preview();
      toast({create:'Đã tạo yêu cầu.', offer:'Đã lưu báo giá.', accept:'Đã chốt báo giá.'}[action]);
      setActiveTab(action === 'offer' ? 'seller' : 'compare');
      await reloadBids();
    } catch (err) {
      toast(err.message || 'Không thể lưu. Hãy thử lại.');
      if (err.status === 409 || action === 'accept') await reloadBids();
    } finally { saving = false; }
  }
  async function payGroup(groupId) {
    if (saving) return;
    saving = true;
    try {
      const res = await api.groups.startCheckout(groupId);
      if (res?.itemId) { location.href = 'checkout.html?' + new URLSearchParams({ item: res.itemId }); return; }
      if (res?.orderId) { toast(res.paid ? 'Bạn đã thanh toán suất này rồi.' : 'Bạn đã có đơn cho suất này.'); location.href = 'profile.html#orders'; return; }
      toast('Không mở được thanh toán. Hãy thử lại.');
    } catch (err) {
      toast(err.message || 'Không mở được thanh toán.');
    } finally { saving = false; }
    await reloadBids();
  }
  const saveRequests = () => localStorage.setItem(KEY, JSON.stringify(requests));
  const toast = (message) => {
    const node = $('#app-toast');
    if (!node) return;
    node.textContent = message;
    node.className = 'app-toast show';
    window.setTimeout(() => node.classList.remove('show'), 3000);
  };

  const categorySelect = $('#bid-category');
  (window.WEBUY_CATEGORIES || []).forEach((category) => {
    const option = document.createElement('option');
    option.value = category.name;
    option.textContent = category.name;
    categorySelect.append(option);
  });

  function requestStatus(request) {
    if (request.status === 'locked' || request.acceptedQuoteId) return 'locked';
    const deadline = new Date(request.deadline).getTime();
    if (!Number.isFinite(deadline) || deadline <= Date.now() || request.status === 'expired') return 'expired';
    return 'open';
  }

  function updateExpiredRequests() {
    let changed = false;
    requests.forEach((request) => {
      if (request.status !== 'locked' && requestStatus(request) === 'expired' && request.status !== 'expired') {
        request.status = 'expired';
        request.expiredAt = Date.now();
        changed = true;
      }
    });
    if (changed && !live) saveRequests();
    return changed;
  }

  // Two illustrative offers appear with each newly-created request. Sellers may add their own demo quote below.
  function createDemoQuotes(request) {
    const target = Number(request.targetPrice);
    const samples = [
      { seller: 'Nhà bán A', ratio: 0.97, leadTime: 2, note: 'Giá tham khảo; giao dự kiến 2 ngày.' },
      { seller: 'Nhà bán B', ratio: 0.93, leadTime: 3, note: 'Mức giá thấp hơn mục tiêu; giao dự kiến 3 ngày.' }
    ];
    return samples.map((sample, index) => ({
      id: `${request.id}-quote-${index + 1}`,
      seller: sample.seller,
      price: Math.max(1000, Math.round((target * sample.ratio) / 1000) * 1000),
      leadTime: sample.leadTime,
      note: sample.note,
      isDemo: true,
      source: 'sample',
      createdAt: Date.now()
    }));
  }

  function statusMarkup(status) {
    if (status === 'locked') return '<span class="hub-state state-success">Đã khóa</span>';
    if (status === 'expired') return '<span class="hub-state state-expired">Đã hết hạn</span>';
    return '<span class="hub-state state-open">Đang nhận báo giá</span>';
  }

  const regions = window.WeBuyRegions || [];
  const regionName = (code) => (regions.find(r => r.code === code) || {}).name || (code && code !== 'all' ? code.toUpperCase() : 'Toàn quốc');
  const imgUrl = (path, id) => (path && api?.imageUrl) ? api.imageUrl(path, id) : (path || 'images/webuy-group.webp');
  function countdown(deadline) {
    const ms = new Date(deadline).getTime() - Date.now();
    if (!Number.isFinite(ms) || ms <= 0) return 'Đã hết hạn';
    const days = Math.floor(ms / 864e5), hours = Math.floor(ms % 864e5 / 36e5), mins = Math.floor(ms % 36e5 / 6e4);
    if (days > 0) return `Còn ${days} ngày ${hours} giờ`;
    if (hours > 0) return `Còn ${hours} giờ ${mins} phút`;
    return `Còn ${Math.max(1, mins)} phút`;
  }
  // Gợi ý ngày giao: 1 ngày shop chuẩn bị hàng + thời gian giao tiêu chuẩn tới khu vực của người mua
  // (bảng phí ship WeBuy: TP.HCM/Hà Nội 2 ngày, thành phố lớn khác 3 ngày, còn lại 5 ngày).
  const suggestDays = (request) => 1 + (Number(request.etaDays) || 5);

  let myProducts = null, productsLoading = false;
  async function loadMyProducts() {
    if (!live || myProducts || productsLoading) return;
    productsLoading = true;
    try { myProducts = await api.bids('my_products'); }
    catch { myProducts = []; }
    finally { productsLoading = false; }
    renderSellerRequests();
  }

  function productPicker(request, previous) {
    if (!live) return '';
    if (!myProducts) return '<p class="bid-hint">Đang tải sản phẩm của shop…</p>';
    if (!myProducts.length) return `<div class="bid-no-product"><b>Shop chưa có sản phẩm đang bán.</b> Người mua cần xem sản phẩm trước khi chọn. Hãy <a href="seller-center.html">đăng sản phẩm ở Kênh người bán</a> (admin duyệt xong là dùng được) rồi quay lại báo giá.</div>`;
    const chosen = previous?.productId || '';
    return `<label class="bid-field bid-field-wide">Sản phẩm của shop sẽ giao cho khách
        <select name="productId" required data-bid-product>
          <option value="">Chọn sản phẩm đang bán…</option>
          ${myProducts.map(p => `<option value="${esc(p.id)}" ${p.id === chosen ? 'selected' : ''}>${esc(p.name)} · giá lẻ ${money(p.retail)}</option>`).join('')}
        </select></label>
        <div class="bid-product-preview" data-bid-product-preview>${productPreview(myProducts.find(p => p.id === chosen))}</div>`;
  }
  function productPreview(p) {
    if (!p) return '<small>Khách sẽ thấy ảnh, tên và trang chi tiết của sản phẩm bạn chọn.</small>';
    return `<img src="${esc(imgUrl(p.image, p.id))}" alt=""><div><b>${esc(p.name)}</b><small>Giá lẻ ${money(p.retail)} · Giá nhóm hiện tại ${money(p.group)}</small><a href="product-detail.html?id=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Xem trang sản phẩm ↗</a></div>`;
  }

  function renderSellerRequests() {
    updateExpiredRequests();
    const box = $('#bid-seller-requests');
    if (!box) return;
    const sellerRequests = requests.filter(r => !live || !r.mine).reverse();
    if (!sellerRequests.length) {
      box.innerHTML = '<div class="feature-empty"><h3>Chưa có yêu cầu mua nào</h3><p>Chuyển sang tab Người mua: Tạo yêu cầu để tạo nhu cầu mua trước.</p><button class="btn btn-outline" type="button" data-bid-go-create>Đi đến tạo yêu cầu</button></div>';
      return;
    }
    if (live && !myProducts) loadMyProducts();

    box.innerHTML = sellerRequests.map((request) => {
      const status = requestStatus(request);
      const deadline = new Date(request.deadline);
      const deadlineText = deadline.toLocaleString('vi-VN', {hour:'2-digit', minute:'2-digit', day:'2-digit', month:'2-digit', year:'numeric'});
      const quotes = Array.isArray(request.quotes) ? request.quotes : [];
      const previous = live ? (quotes.find(q => q.mine) || null) : null;
      const target = Number(request.targetPrice) || 0;
      const totalQuotes = live ? Number(request.quoteCount ?? quotes.length) : quotes.length;
      let mineText = '<strong class="is-muted">Chưa gửi</strong><small>Hãy gửi giá để khách so sánh</small>';
      if (previous) {
        const diff = Number(previous.price) - target;
        const pct = target ? Math.round(Math.abs(diff) * 100 / target) : 0;
        mineText = `<strong>${money(previous.price)}</strong><small class="${diff > 0 ? 'is-up' : 'is-down'}">${diff === 0 ? 'Bằng đúng giá khách mong muốn' : (diff > 0 ? `Cao hơn ${money(diff)} (+${pct}%)` : `Thấp hơn ${money(-diff)} (−${pct}%)`)}</small>`;
      }
      const suggest = suggestDays(request);
      const lead = previous?.leadTime ?? suggest;
      const formMarkup = status === 'open' ? `
          <form class="bid-seller-quote-form" data-bid-seller-form="${esc(request.id)}" novalidate>
            <h4>${previous ? 'Cập nhật báo giá của shop' : 'Gửi báo giá của shop'}</h4>
            ${productPicker(request, previous)}
            <div class="bid-seller-fields">
              ${live ? '' : `<label class="bid-field">Tên cửa hàng / người bán<input name="sellerName" type="text" minlength="2" maxlength="70" placeholder="Ví dụ: Cửa hàng Phương Nam" required></label>`}
              <label class="bid-field">Giá chào / sản phẩm (VNĐ)<input name="price" type="number" min="1000" step="1000" value="${esc(previous?.price ?? '')}" placeholder="Ví dụ: ${esc(target || 235000)}" required>
                <small class="bid-hint" aria-live="polite" data-price-gap></small>
                <button type="button" class="bid-agree" data-bid-agree="${esc(target)}">Dùng giá khách đề xuất (${money(target)})</button></label>
              <label class="bid-field">Dự kiến giao trong (ngày)<input name="leadTime" type="number" min="1" max="90" step="1" value="${esc(lead)}" required>
                <small class="bid-hint">Ước tính 1 ngày chuẩn bị và ${suggest - 1} ngày vận chuyển tới ${esc(regionName(request.region))}. Điều chỉnh theo hãng giao hàng.</small></label>
            </div>
            <label class="bid-field">Ghi chú báo giá<textarea name="note" rows="2" maxlength="240" placeholder="Ví dụ: Giá đã gồm phí vận chuyển nội thành.">${esc(previous?.note || '')}</textarea></label>
            <p class="bid-form-error" data-bid-seller-error role="alert" hidden></p>
            <button class="btn btn-primary" type="submit" ${live && myProducts && !myProducts.length ? 'disabled' : ''}>${previous ? 'Cập nhật báo giá' : 'Gửi báo giá'}${live ? '' : ' DEMO'}</button>
          </form>` : `<p class="bid-expiry-note${previous && request.acceptedQuoteId === previous.id ? ' won' : ''}">${status === 'expired' ? 'Yêu cầu đã hết hạn, không nhận thêm báo giá.' : (previous && request.acceptedQuoteId === previous.id ? 'Khách đã chọn báo giá của shop bạn. Xem tiến độ trong mục Nhóm mua của cửa hàng.' : 'Người mua đã chọn phương án khác và khóa yêu cầu.')}</p>`;
      return `
        <article class="bid-seller-request-card" data-request-id="${esc(request.id)}">
          <div class="bid-request-head">
            <div><span class="demo-pill">YÊU CẦU MUA${live ? '' : ' DEMO'}</span><h3>${esc(request.productType)}</h3>
              <div class="bid-chips">
                <span class="bid-chip"><small>Danh mục</small>${esc(request.category || 'Chưa chọn danh mục')}</span>
                <span class="bid-chip"><small>Quy mô</small>${Number(request.people) || 0} người</span>
                <span class="bid-chip"><small>Giao tới</small>${esc(regionName(request.region))}</span>
                <span class="bid-chip bid-chip-time ${status === 'open' ? '' : 'is-off'}" title="Hạn chót ${esc(deadlineText)}"><b data-time-left>${esc(status === 'locked' ? 'Đã chốt' : countdown(request.deadline))}</b><small>Hạn ${esc(deadlineText)}</small></span>
              </div></div>
            ${statusMarkup(status)}
          </div>
          <div class="bid-seller-request-facts">
            <span>Giá khách mong muốn<strong>${money(target)}</strong><small>mỗi sản phẩm</small></span>
            <span>Báo giá của bạn${mineText}</span>
            <span>Số shop đã báo giá<strong class="is-count">${totalQuotes}</strong><small>${status !== 'open' ? 'đã kết thúc' : totalQuotes ? 'đang cạnh tranh' : 'bạn có thể là shop đầu tiên'}</small></span>
          </div>
          ${formMarkup}
        </article>`;
    }).join('');
  }

  function renderBuyerQuotes() {
    updateExpiredRequests();
    const box = $('#bid-requests');
    if (!box) return;

    const own = requests.filter(r => !live || r.mine);
    if (!own.length) {
      box.innerHTML = '<div class="feature-empty"><h3>Chưa có yêu cầu mua chung</h3><p>Tạo yêu cầu trước, sau đó người bán có thể gửi báo giá tại tab riêng.</p><button class="btn btn-outline" type="button" data-bid-go-create>Tạo yêu cầu mua</button></div>';
      return;
    }

    box.innerHTML = own.slice().reverse().map((request) => {
      const status = requestStatus(request);
      const quotes = Array.isArray(request.quotes) ? request.quotes.filter((quote) => quote && (live || quote.isDemo)) : [];
      const bestQuote = quotes.length ? quotes.reduce((best, quote) => quote.price < best.price ? quote : best) : null;
      const deadlineText = Number.isFinite(new Date(request.deadline).getTime())
        ? new Date(request.deadline).toLocaleString('vi-VN')
        : 'Không xác định';

      return `
        <article class="bid-request-card" data-request-id="${esc(request.id)}">
          <div class="bid-request-head"><div><span class="demo-pill">YÊU CẦU${live ? '' : ' DEMO'}</span><h3>${esc(request.productType)}</h3>
            <div class="bid-chips"><span class="bid-chip"><small>Danh mục</small>${esc(request.category || 'Chưa chọn danh mục')}</span><span class="bid-chip"><small>Quy mô</small>${Number(request.people) || 0} người</span><span class="bid-chip"><small>Giao tới</small>${esc(regionName(request.region))}</span><span class="bid-chip bid-chip-time ${status === 'open' ? '' : 'is-off'}"><b data-time-left>${esc(status === 'locked' ? 'Đã chốt' : countdown(request.deadline))}</b><small>Hạn ${esc(deadlineText)}</small></span></div></div>${statusMarkup(status)}</div>
          <div class="bid-target"><span>Giá mục tiêu / sản phẩm</span><strong>${money(request.targetPrice)}</strong></div>
          <div class="bid-quotes"><h4>Báo giá nhận được <span class="demo-pill">${live ? 'TỪ CỬA HÀNG' : 'DỮ LIỆU MÔ PHỎNG'}</span></h4>
            ${quotes.length ? quotes.map((quote) => {
              const selected = request.acceptedQuoteId === quote.id;
              const delta = Number(request.targetPrice) - Number(quote.price);
              const gap = delta === 0 ? 'Đúng giá mục tiêu' : (delta > 0 ? 'Thấp hơn ' : 'Cao hơn ') + money(Math.abs(delta)) + ' so với mục tiêu';
              const isBest = bestQuote && quote.id === bestQuote.id;
              let action = '';
              if (selected) action = '<span class="quote-selected">Đã chọn ✓</span>';
              else if (status === 'expired') action = '<span class="quote-unavailable">Đã hết hạn</span>';
              else if (status === 'locked') action = '<span class="quote-unavailable">Yêu cầu đã khóa</span>';
              else action = `<button type="button" data-bid-accept="${esc(request.id)}" data-quote-id="${esc(quote.id)}">Chọn phương án</button>`;
              return `<div class="bid-quote ${selected ? 'is-selected' : ''}">
                <div class="bid-quote-info"><strong>${esc(quote.seller)} ${isBest ? '<span class="demo-pill">GIÁ THẤP NHẤT</span>' : ''}</strong>
                  ${quote.productId ? `<a class="bid-quote-product" href="product-detail.html?id=${encodeURIComponent(quote.productId)}" target="_blank" rel="noopener"><img src="${esc(imgUrl(quote.productImage, quote.productId))}" alt=""><span>${esc(quote.productName || 'Xem sản phẩm')}<small>Xem sản phẩm ↗</small></span></a>` : ''}
                  <small>${esc(quote.note || 'Không có ghi chú')}<br>Dự kiến ${Number(quote.leadTime) || 0} ngày${live ? '' : quote.source === 'seller-form' ? '<br>Người bán nhập' : '<br>Báo giá mẫu'}</small></div>
                <b>${money(quote.price)}<small>${gap}</small></b>${action}
              </div>`;
            }).join('') : '<div class="feature-empty"><p>Chưa có báo giá cho yêu cầu này.</p></div>'}
          </div>
          ${request.acceptedQuoteId ? (request.groupId ? `<div class="bid-next">
            <div><b>Đã chốt giá với shop. Nhóm mua của bạn đã mở!</b><small>Bước tiếp theo: thanh toán suất của bạn, rồi chia sẻ nhóm để đủ ${Number(request.people) || 0} người theo đúng giá đã thỏa thuận.</small></div>
            <button type="button" class="btn btn-primary" data-bid-pay="${esc(request.groupId)}">Thanh toán suất của tôi →</button>
            <a class="btn btn-outline" href="product-detail.html?id=${encodeURIComponent((request.quotes || []).find(q => q.id === request.acceptedQuoteId)?.productId || '')}&group=${encodeURIComponent(request.groupId)}">Xem nhóm &amp; chia sẻ</a>
          </div>` : '<p class="bid-selection-note">Bạn đã chọn một phương án. Yêu cầu này đã được khóa.</p>') : ''}
          ${status === 'expired' ? '<p class="bid-expiry-note">Đã đến hạn chót. Yêu cầu tự khóa và không thể chọn thêm báo giá.</p>' : ''}
          
        </article>`;
    }).join('');
  }

  function renderAll() {
    renderSellerRequests();
    renderBuyerQuotes();
  }

  function setActiveTab(tab) {
    const tabs = {
      buyer: ['#bid-tab-buyer', '#bid-form-panel'],
      seller: ['#bid-tab-seller', '#bid-seller-panel'],
      compare: ['#bid-tab-compare', '#bid-compare-panel']
    };
    Object.entries(tabs).forEach(([key, [buttonSelector, panelSelector]]) => {
      const active = key === tab;
      $(buttonSelector).classList.toggle('is-active', active);
      $(buttonSelector).setAttribute('aria-selected', String(active));
      $(panelSelector).hidden = !active;
    });
    if (tab === 'seller') renderSellerRequests();
    if (tab === 'compare') renderBuyerQuotes();
  }

  $('#bid-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const productType = String(formData.get('productType') || '').trim();
    const people = Number(formData.get('people'));
    const targetPrice = Number(formData.get('targetPrice'));
    const deadline = String(formData.get('deadline') || '');
    const deadlineDate = new Date(deadline);
    const errors = [];

    if (productType.length < 2) errors.push('Nhập loại sản phẩm (ít nhất 2 ký tự).');
    if (!Number.isInteger(people) || people < 2 || people > 99) errors.push('Số người phải là số nguyên từ 2 đến 99.');
    if (!Number.isFinite(targetPrice) || targetPrice < 1000) errors.push('Giá mục tiêu phải từ 1.000đ trở lên.');
    if (!deadline || Number.isNaN(deadlineDate.getTime()) || deadlineDate.getTime() <= Date.now()) errors.push('Hạn chót phải là thời điểm trong tương lai.');

    const error = $('#bid-form-error');
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }

    error.hidden = true;
    const request = {
      id: `bid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      productType,
      category: String(formData.get('category') || ''),
      people,
      targetPrice,
      deadline: deadlineDate.toISOString(),
      status: 'open',
      createdAt: Date.now(),
      quotes: []
    };
    request.region = String(formData.get('region') || 'all');
    if (live) return submitBid('create', {productType, category: request.category, region: request.region, people, targetPrice, deadline: request.deadline}, event.currentTarget);
    request.quotes = createDemoQuotes(request);
    requests.push(request);
    saveRequests();
    event.currentTarget.reset();
    toast('Đã tạo yêu cầu. Chuyển sang tab người bán để gửi thêm báo giá.');
    renderAll();
    setActiveTab('seller');
  });

  // Seller submits a quote for a selected buyer request.
  document.addEventListener('submit', (event) => {
    const form = event.target.closest('[data-bid-seller-form]');
    if (!form) return;
    event.preventDefault();
    const request = requests.find((item) => item.id === form.dataset.bidSellerForm);
    if (!request) {
      toast('Không tìm thấy yêu cầu mua này.');
      renderSellerRequests();
      return;
    }
    if (requestStatus(request) !== 'open') {
      toast('Yêu cầu đã hết hạn hoặc được khóa, không thể gửi báo giá.');
      renderAll();
      return;
    }

    const data = new FormData(form);
    const seller = String(data.get('sellerName') || '').trim();
    const price = Number(data.get('price'));
    const leadTime = Number(data.get('leadTime'));
    const note = String(data.get('note') || '').trim();
    const errors = [];
    if (!live && seller.length < 2) errors.push('Nhập tên cửa hàng (ít nhất 2 ký tự).');
    if (!Number.isFinite(price) || price < 1000) errors.push('Giá chào phải từ 1.000đ trở lên.');
    if (!Number.isInteger(leadTime) || leadTime < 1 || leadTime > 90) errors.push('Thời gian giao phải từ 1 đến 90 ngày.');
    const duplicate = (request.quotes || []).some((quote) => String(quote.seller).trim().toLowerCase() === seller.toLowerCase());
    if (!live && duplicate) errors.push('Tên người bán này đã gửi báo giá cho yêu cầu.');

    const error = form.querySelector('[data-bid-seller-error]');
    if (errors.length) {
      error.textContent = errors.join(' ');
      error.hidden = false;
      return;
    }

    const productId = String(data.get('productId') || '');
    if (live && !productId) { error.textContent = 'Hãy chọn sản phẩm của shop để khách xem trước.'; error.hidden = false; return; }
    if (live) return submitBid('offer', {id: request.id, price, leadTime, note, productId}, form);
    request.quotes = Array.isArray(request.quotes) ? request.quotes : [];
    request.quotes.push({
      id: `${request.id}-seller-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      seller,
      price: Math.round(price),
      leadTime,
      note: note || 'Người bán gửi mức giá đề xuất.',
      isDemo: true,
      source: 'seller-form',
      createdAt: Date.now()
    });
    saveRequests();
    toast('Đã gửi báo giá DEMO. Người mua có thể xem trong tab Chọn báo giá.');
    renderAll();
    setActiveTab('seller');
  });

  document.addEventListener('click', (event) => {
    const create = event.target.closest('[data-bid-go-create]');
    if (create) {
      setActiveTab('buyer');
      $('#bid-form').elements.productType.focus();
      return;
    }

    const compare = event.target.closest('[data-bid-go-compare]');
    if (compare) {
      setActiveTab('compare');
      return;
    }

    const agree = event.target.closest('[data-bid-agree]');
    if (agree) {
      const input = agree.closest('form')?.elements.price;
      if (input) { input.value = agree.dataset.bidAgree; input.dispatchEvent(new Event('input', {bubbles:true})); input.focus(); input.closest('label')?.classList.add('is-agreed'); }
      return;
    }
    const pay = event.target.closest('[data-bid-pay]');
    if (pay) { payGroup(pay.dataset.bidPay); return; }

    const button = event.target.closest('[data-bid-accept]');
    if (!button) return;
    const request = requests.find((item) => item.id === button.dataset.bidAccept);
    if (!request) return;
    const status = requestStatus(request);
    if (status !== 'open') {
      if (status === 'expired') request.status = 'expired';
      if (!live) saveRequests();
      renderBuyerQuotes();
      toast(status === 'expired' ? 'Yêu cầu đã hết hạn, không thể chọn báo giá.' : 'Yêu cầu này đã được khóa.');
      return;
    }
    const quote = (Array.isArray(request.quotes) ? request.quotes : []).find((item) => item.id === button.dataset.quoteId && (live || item.isDemo));
    if (!quote) {
      toast('Không tìm thấy báo giá hợp lệ.');
      return;
    }
    if (live) return submitBid('accept', {id: request.id, quoteId: quote.id});
    request.acceptedQuoteId = quote.id;
    request.status = 'locked';
    request.lockedAt = Date.now();
    saveRequests();
    renderAll();
    setActiveTab('compare');
    toast('Đã chọn báo giá. Yêu cầu đã khóa.');
  });

  document.addEventListener('change', (event) => {
    const select = event.target.closest('[data-bid-product]');
    if (!select) return;
    const box = select.closest('form').querySelector('[data-bid-product-preview]');
    if (box) box.innerHTML = productPreview((myProducts || []).find(p => p.id === select.value));
  });

  const regionSelect = $('#bid-region');
  if (regionSelect) {
    let saved = 'all';
    try { saved = JSON.parse(localStorage.getItem('webuy_demo_v2_location') || '{}').code || 'all'; } catch {}
    regionSelect.innerHTML = regions.map(r => `<option value="${esc(r.code)}">${esc(r.name)}</option>`).join('') || '<option value="all">Toàn quốc</option>';
    regionSelect.value = saved;
    regionSelect.dataset.default = regionSelect.value;
    $('#bid-form').addEventListener('reset', () => setTimeout(() => { regionSelect.value = regionSelect.dataset.default; }, 0));
  }

  document.addEventListener('input', e => {
    const price = e.target.closest('[data-bid-seller-form] input[name="price"]');
    if (!price) return;
    const field = price.closest('label');
    const gap = field.querySelector('[data-price-gap]');
    const target = Number(field.querySelector('[data-bid-agree]').dataset.bidAgree);
    const delta = Number(price.value) - target;
    field.classList.toggle('is-agreed', !!price.value && delta === 0);
    gap.textContent = !price.value || !price.validity.valid ? '' :
      delta === 0 ? 'Bằng giá khách đề xuất' :
      (delta > 0 ? 'Cao hơn ' : 'Thấp hơn ') + money(Math.abs(delta)) + ' mỗi sản phẩm';
  });
  const fields = $('#bid-form').elements;
  function preview() {
    const values = {
      productType: fields.productType.value.trim() || 'Sản phẩm của bạn',
      region: regionName(fields.region?.value),
      people: fields.people.value || '—',
      deadline: fields.deadline.value ? new Date(fields.deadline.value).toLocaleString('vi-VN', {dateStyle:'short',timeStyle:'short'}) : '—',
      targetPrice: fields.targetPrice.value ? money(fields.targetPrice.value) : '—'
    };
    for (const [key,value] of Object.entries(values)) {
      const el = document.querySelector('[data-preview="' + key + '"]');
      if (el) el.textContent = value;
    }
  }
  $('#bid-form').addEventListener('input', preview);
  $('#bid-form').addEventListener('reset', () => setTimeout(preview,0));
  preview();

  let pendingId;
  function revealRequest() {
    if (!pendingId) return;
    const card = [...document.querySelectorAll('.bid-panel:not([hidden]) [data-request-id]')]
      .find(item => item.dataset.requestId === pendingId);
    if (!card) return;
    pendingId = null;
    card.scrollIntoView({block:'start'});
    card.classList.add('bid-highlight');
  }
  function followLink() {
    const match = /^#(seller|compare|buyer)(?:-([a-z0-9-]+))?$/i.exec(location.hash);
    if (!match) return;
    pendingId = match[2];
    setActiveTab(match[1]);
    document.querySelector('.bid-tabs').scrollIntoView({block:'start'});
    if (live) reloadBids();
    else revealRequest();
  }
  window.addEventListener('hashchange', followLink);
  document.querySelector('.bid-tabs').addEventListener('click', () => {
    pendingId = null;
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  });
  $('#bid-tab-buyer').addEventListener('click', () => setActiveTab('buyer'));
  $('#bid-tab-seller').addEventListener('click', () => { setActiveTab('seller'); if (live) reloadBids(); });
  $('#bid-tab-compare').addEventListener('click', () => { setActiveTab('compare'); if (live) reloadBids(); });

  // Update only the clock. Rebuilding every card here discards unfinished quotes.
  window.setInterval(() => {
    updateExpiredRequests();
    const byId = new Map(requests.map(r => [String(r.id), r]));
    document.querySelectorAll('[data-request-id]').forEach(card => {
      const row = byId.get(card.dataset.requestId);
      const timer = card.querySelector('[data-time-left]');
      if (!row || !timer || requestStatus(row) === 'locked') return;
      timer.textContent = countdown(row.deadline);
      if (requestStatus(row) !== 'expired') return;
      timer.closest('.bid-chip-time')?.classList.add('is-off');
      const badge = card.querySelector('.hub-state.state-open');
      if (badge) badge.outerHTML = statusMarkup('expired');
      card.querySelectorAll('[data-bid-accept], [data-bid-seller-form] button[type=submit]').forEach(b => {
        b.disabled = true;
        b.textContent = 'Đã hết hạn';
      });
    });
  }, 15000);

  if (live) {
    api.auth.onChange(() => { requests = []; renderAll(); setTimeout(reloadBids, 0); });
    reloadBids();
  } else renderAll();
  followLink();
})();
