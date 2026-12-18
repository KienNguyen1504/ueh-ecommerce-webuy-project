/* Bảng tin dùng chung dữ liệu nhóm và danh mục với phần mở đầu. */
(() => {
  'use strict';
  const root = document.getElementById('ban-tin');
  if (!root || !root.querySelector('[data-board-hero]')) return;
  const api = window.WeBuyAPI && window.WeBuyAPI.mode === 'supabase' ? window.WeBuyAPI : null;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const detailURL = p => `product-detail.html?id=${encodeURIComponent(String(p.id))}`;
  const saving = p => Math.max(0, Number(p.retail) - Number(p.group));
  const pct = p => Number(p.retail) > 0 ? Math.round(100 * saving(p) / Number(p.retail)) : 0;
  const left = ms => {
    if (!Number.isFinite(ms)) return 'Xem thời hạn';
    const minutes = Math.ceil((ms - Date.now()) / 60000);
    if (minutes <= 0) return 'Đã hết hạn';
    if (minutes < 60) return `Còn ${minutes} phút`;
    if (minutes < 2880) return `Còn ${Math.floor(minutes / 60)} giờ`;
    return `Còn ${Math.floor(minutes / 1440)} ngày`;
  };

  let products = api ? [] : (window.WEBUY_PRODUCTS || []).filter(p => p && p.id != null);
  let groups = window.WeBuyBulletinRows;
  let bids = null;
  let catalogPending = Boolean(api);
  let bidsFailed = false;

  function hero() {
    const box = root.querySelector('[data-board-hero]');
    const g = groups?.[0];
    const p = g?.p || [...products].sort((a, b) => pct(b) - pct(a))[0];
    const pending = groups === undefined || (!g && catalogPending);
    if (pending || !p || groups === null) {
      delete box.dataset.pid;
      box.href = 'groups.html';
      const label = pending ? 'Đang tải nhóm mua…' :
        groups === null ? 'Chưa tải được nhóm mua' : 'Chưa có nhóm đang mở';
      box.innerHTML = `<img src="images/weby-ask.webp" alt="">
        <div class="wb-board-hero-body"><strong>${label}</strong>
        <span class="wb-board-cta">Xem nhóm mua →</span></div>`;
      return;
    }
    box.dataset.pid = String(p.id);
    box.href = detailURL(p) + (g ? `&group=${encodeURIComponent(g.id)}#group-${encodeURIComponent(g.id)}` : '');
    box.innerHTML = `<img src="${esc(p.image || 'images/webuy-group.webp')}" alt="">
      <div class="wb-board-hero-body">
        <span class="wb-board-tag">${g ? 'Nhóm đang mở' : 'Giá nhóm nổi bật'}</span>
        <strong>${esc(p.name)}</strong>
        <div class="wb-board-price"><b>${money(p.group)}</b>${saving(p) > 0 ? `<s>${money(p.retail)}</s><em>−${pct(p)}%</em>` : ''}</div>
        ${g ? `<div class="wb-board-meta"><time datetime="${new Date(g.ends).toISOString()}">${left(g.ends)}</time>
          <span>Còn ${g.left} chỗ</span></div>
          <div class="wb-board-bar" role="img" aria-label="Đã thanh toán ${g.count} trên ${g.need} suất">
            <span style="width:${Math.min(100,100 * g.count / g.need)}%"></span>
          </div>` : '<span class="wb-board-meta">Chưa có nhóm mở. Rủ bạn bè cùng mua!</span>'}
        <span class="wb-board-cta">${g ? 'Vào nhóm' : 'Mở nhóm'} →</span>
      </div>`;
  }

  function side() {
    const box = root.querySelector('[data-board-side]');
    const used = new Set([root.querySelector('[data-board-hero]').dataset.pid].filter(Boolean));
    const items = [];
    const deal = [...products].filter(p => saving(p) > 0 && !used.has(String(p.id))).sort((a, b) => saving(b) - saving(a))[0];
    if (deal) { used.add(String(deal.id)); items.push({ tag: 'Tiết kiệm nhiều nhất', title: deal.name, note: `Rẻ hơn ${money(saving(deal))} khi mua chung`, img: deal.image, href: detailURL(deal) }); }
    const ending = (groups || []).slice(1).filter(g => !used.has(String(g.p.id))).sort((a, b) => a.ends - b.ends)[0];
    if (ending) items.push({ ending: true, tag: 'Sắp chốt nhóm', title: ending.p.name, note: `${left(ending.ends)} · Còn ${ending.left} chỗ`, img: ending.p.image,
      href: `${detailURL(ending.p)}&group=${encodeURIComponent(ending.id)}#group-${encodeURIComponent(ending.id)}` });
    const fresh = products.find(p => !used.has(String(p.id)));
    if (items.length < 2 && fresh) items.push({ tag: 'Gợi ý cho bạn', title: fresh.name, note: `Giá nhóm ${money(fresh.group)}`, img: fresh.image, href: detailURL(fresh) });
    box.innerHTML = items.map(it => `<a class="wb-board-item"${it.ending ? ' data-ending' : ''} href="${esc(it.href)}">
        <img src="${esc(it.img)}" alt="" loading="lazy">
        <div><small>${esc(it.tag)}</small><strong>${esc(it.title)}</strong><span>${esc(it.note)}</span></div>
      </a>`).join('');
  }

  function bidList() {
    const box = root.querySelector('[data-board-bids]');
    if (!bids) return;
    if (!bids.length) {
      box.innerHTML = `<li class="wb-bid-empty"><img src="images/weby-ask.webp" alt="" loading="lazy">
        <b>${bidsFailed ? 'Chưa tải được báo giá' : 'Bạn ra giá, cửa hàng báo giá'}</b>
        <span>${bidsFailed ? 'Mở trang đấu giá ngược để xem các yêu cầu.' : 'Chưa có yêu cầu đang mở. Hãy chọn món và mức giá bạn muốn trả.'}</span></li>`;
      return;
    }
    box.innerHTML = bids.slice(0, 4).map(b => {
      const gap = b.bestPrice ? Math.max(0, b.targetPrice - b.bestPrice) : 0;
      return `<li><a href="reverse-bidding.html">
        <div><strong>${esc(b.productType)}</strong><span>${b.people} người — ${esc(left(Date.parse(b.deadline)))}</span></div>
        <div class="wb-bid-price"><small>Giá mong muốn</small><b>${money(b.targetPrice)}</b>
          <em>${b.quotes ? `${b.quotes} báo giá${gap ? ` — rẻ hơn ${money(gap)}` : ''}` : 'Chờ báo giá'}</em></div></a></li>`;
    }).join('');
  }

  function paint() { hero(); side(); bidList(); }

  document.addEventListener('webuy:bulletin', e => { groups = Array.isArray(e.detail) ? e.detail : null; paint(); });
  window.WeBuyHomeData?.products?.then(({ items }) => { products = items || []; }).catch(() => { products = []; }).finally(() => { catalogPending = false; paint(); });
  if (api && api.bidHighlights) {
    api.bidHighlights(6).then(rows => { bids = Array.isArray(rows) ? rows : []; paint(); }).catch(() => { bidsFailed = true; bids = []; paint(); });
  } else bids = [];
  paint();
})();
