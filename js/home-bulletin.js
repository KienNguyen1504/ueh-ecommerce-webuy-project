/* WeBuy — Bảng tin trang chủ (DigiMar 17/12).
 * - Thẻ lớn: nhóm hot đang mở (ít chỗ trống nhất). Chưa có nhóm thì hiện deal mua chung hời nhất.
 * - Cột phải: deal tiết kiệm nhất, nhóm sắp hết hạn / sản phẩm mới lên kệ.
 * - Đấu giá ngược: yêu cầu đang mở (public_bid_highlights, ẩn danh).
 * - Dải chữ chạy: số liệu nhanh.
 * Dữ liệu nhóm nhận từ js/home.js qua sự kiện 'webuy:bulletin'; sản phẩm từ window.WeBuyHomeData.
 */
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
    const h = Math.max(0, Math.round((ms - Date.now()) / 3600000));
    if (h >= 48) return `Còn ${Math.round(h / 24)} ngày`;
    return h ? `Còn ${h} giờ` : 'Sắp hết hạn';
  };

  let products = (window.WEBUY_PRODUCTS || []).filter(p => p && p.id != null);
  let groups = Array.isArray(window.WeBuyBulletinRows) ? window.WeBuyBulletinRows : null;
  let bids = null;

  function hero() {
    const box = root.querySelector('[data-board-hero]');
    const g = groups && groups[0];
    if (g) {
      const fill = Math.round(100 * g.count / Math.max(1, g.need));
      box.dataset.pid = String(g.p.id);
      box.href = `${detailURL(g.p)}&group=${encodeURIComponent(g.id)}#group-${encodeURIComponent(g.id)}`;
      box.innerHTML = `<span class="wb-board-tag">🔥 Nhóm hot đang mở</span>
        <img src="${esc(g.p.image || 'images/webuy-group.webp')}" alt="">
        <div class="wb-board-hero-body">
          <small>${esc(left(g.ends))} · còn ${g.left} chỗ</small>
          <strong>${esc(g.p.name)}</strong>
          <div class="wb-board-price"><b>${money(g.p.group)}</b><s>${money(g.p.retail)}</s>${pct(g.p) ? `<em>-${pct(g.p)}%</em>` : ''}</div>
          <div class="wb-board-bar" role="img" aria-label="Đã có ${g.count} trên ${g.need} thành viên"><span style="width:${fill}%"></span></div>
          <span class="wb-board-cta">Vào nhóm ngay →</span>
        </div>`;
      return;
    }
    const best = [...products].filter(p => saving(p) > 0).sort((a, b) => pct(b) - pct(a))[0];
    if (!best) return;
    box.dataset.pid = String(best.id);
    box.href = detailURL(best);
    box.innerHTML = `<span class="wb-board-tag">💥 Deal mua chung hời nhất</span>
      <img src="${esc(best.image)}" alt="">
      <div class="wb-board-hero-body">
        <small>Chưa có nhóm nào mở — hãy là người mở nhóm đầu tiên</small>
        <strong>${esc(best.name)}</strong>
        <div class="wb-board-price"><b>${money(best.group)}</b><s>${money(best.retail)}</s><em>-${pct(best)}%</em></div>
        <span class="wb-board-cta">Mở nhóm và rủ bạn →</span>
      </div>`;
  }

  function side() {
    const box = root.querySelector('[data-board-side]');
    const used = new Set([root.querySelector('[data-board-hero]').dataset.pid].filter(Boolean));
    const items = [];
    const deal = [...products].filter(p => saving(p) > 0 && !used.has(String(p.id))).sort((a, b) => saving(b) - saving(a))[0];
    if (deal) { used.add(String(deal.id)); items.push({ tag: 'Tiết kiệm nhiều nhất', title: deal.name, note: `Rẻ hơn ${money(saving(deal))} khi mua chung`, img: deal.image, href: detailURL(deal) }); }
    const ending = (groups || []).slice(1).sort((a, b) => a.ends - b.ends)[0];
    if (ending) items.push({ tag: '⏰ Sắp chốt nhóm', title: ending.p.name, note: `${left(ending.ends)} · thiếu ${ending.left} người`, img: ending.p.image,
      href: `${detailURL(ending.p)}&group=${encodeURIComponent(ending.id)}#group-${encodeURIComponent(ending.id)}` });
    const fresh = products.find(p => !used.has(String(p.id)));
    if (items.length < 2 && fresh) items.push({ tag: '✨ Mới lên kệ', title: fresh.name, note: `Giá nhóm ${money(fresh.group)}`, img: fresh.image, href: detailURL(fresh) });
    box.innerHTML = items.map(it => `<a class="wb-board-item" href="${esc(it.href)}">
        <img src="${esc(it.img)}" alt="" loading="lazy">
        <div><small>${esc(it.tag)}</small><strong>${esc(it.title)}</strong><span>${esc(it.note)}</span></div>
      </a>`).join('');
  }

  function bidList() {
    const box = root.querySelector('[data-board-bids]');
    if (!bids) return;
    if (!bids.length) {
      box.innerHTML = `<li class="wb-bid-empty"><b>Bạn ra giá, cửa hàng cạnh tranh báo giá.</b>
        <span>Chưa có yêu cầu nào đang mở. Tạo yêu cầu đầu tiên để nhận giá hời cho cả nhóm.</span>
        <a href="reverse-bidding.html">Tạo yêu cầu mua →</a></li>`;
      return;
    }
    box.innerHTML = bids.slice(0, 4).map(b => {
      const gap = b.bestPrice ? Math.max(0, b.targetPrice - b.bestPrice) : 0;
      return `<li><a href="reverse-bidding.html">
        <div><strong>${esc(b.productType)}</strong><span>${b.people} người · ${esc(left(Date.parse(b.deadline)))}</span></div>
        <div class="wb-bid-price"><small>Giá mong muốn</small><b>${money(b.targetPrice)}</b>
          <em>${b.quotes ? `${b.quotes} báo giá${gap ? ` · rẻ hơn ${money(gap)}` : ''}` : 'Chờ báo giá'}</em></div></a></li>`;
    }).join('');
  }

  function ticker() {
    const box = root.querySelector('[data-board-ticker]');
    const open = groups ? groups.length : 0;
    const top = [...products].sort((a, b) => pct(b) - pct(a))[0];
    const parts = [
      open ? `🔥 ${open} nhóm mua chung đang mở` : '🔥 Mở nhóm mới chỉ mất 30 giây',
      top && pct(top) ? `💸 Giảm tới ${pct(top)}% khi mua chung` : '',
      bids && bids.length ? `⚡ ${bids.length} yêu cầu đấu giá ngược đang chờ báo giá` : '⚡ Đấu giá ngược: bạn ra giá, shop cạnh tranh',
      `🛍️ ${products.length} sản phẩm đang bán`,
      '🔒 Hết hạn chưa đủ người: hoàn 100% tiền'
    ].filter(Boolean);
    const run = parts.map(t => `<span>${esc(t)}</span>`).join('');
    box.innerHTML = run + run;
    // Tem trên banner 12.12: mức giảm cao nhất thật từ dữ liệu sản phẩm
    const burst = document.querySelector('[data-max-discount]');
    if (burst && top && pct(top) > 0) burst.innerHTML = `Giảm đến<b>${pct(top)}%</b>`;
  }

  function paint() { hero(); side(); bidList(); ticker(); }

  document.addEventListener('webuy:bulletin', e => { groups = Array.isArray(e.detail) ? e.detail : []; paint(); });
  window.WeBuyHomeData?.products?.then(({ items }) => { if (items?.length) products = items; paint(); }).catch(() => {});
  if (api && api.bidHighlights) {
    api.bidHighlights(6).then(rows => { bids = Array.isArray(rows) ? rows : []; paint(); }).catch(() => { bids = []; paint(); });
  } else bids = [];
  paint();
})();
