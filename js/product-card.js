// Thẻ sản phẩm dùng chung ở trang chủ và danh mục.
(() => {
  'use strict';
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('vi-VN').format(Number(n) || 0) + 'đ';
  const detailURL = p => `product-detail.html?id=${encodeURIComponent(String(p.id))}`;
  const ICON_HEART = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 20.3s-7.4-4.4-9.2-9.1C1.5 7.7 3.7 4.6 7 4.6c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.3 0 5.5 3.1 4.2 6.6-1.8 4.7-9.2 9.1-9.2 9.1z"></path></svg>';
  const ICON_COMPARE = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h12l-3-3M20 17H8l3 3"></path></svg>';
  const toolsHTML = p => `
        <div class="card-tools">
          <button class="tool-btn wish-btn fx-press fx-pop" type="button" data-wish="${esc(p.id)}" aria-pressed="false" aria-label="Thêm ${esc(p.name)} vào yêu thích" title="Yêu thích">${ICON_HEART}</button>
          <button class="tool-btn compare-btn fx-press fx-pop" type="button" data-compare="${esc(p.id)}" aria-pressed="false" aria-label="Thêm ${esc(p.name)} vào so sánh" title="So sánh">${ICON_COMPARE}</button>
        </div>`;

  const actionsHTML = p => {
    const id = esc(p.id), name = esc(p.name);
    return `<div class="fp-actions">
            <a class="fp-btn fp-btn-main fx-press" href="${detailURL(p)}#mua-chung" aria-label="Mua chung ${name}">Mua chung</a>
            <button class="fp-btn fp-btn-ghost fx-press" type="button" data-add-cart="${id}" aria-label="Thêm ${name} vào giỏ hàng" title="Thêm vào giỏ"><svg class="cart-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2.2l2.1 11.2a1.5 1.5 0 0 0 1.5 1.2h8.6a1.5 1.5 0 0 0 1.5-1.1L21 8H6.2"/><circle cx="9.5" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/></svg></button>
          </div>`;
  };
  // search_products trả về số suất còn thiếu của nhóm gần đủ nhất, null khi không có nhóm mở.
  const progressHTML = p => {
    const need = Number(p.minMembers);
    const missing = p.openGroupMissing === undefined ? window.WeBuyCard.localMissing?.(p.id) : p.openGroupMissing;
    if (missing === null) return '<span>Chưa có nhóm mở</span>';
    if (!Number.isInteger(missing) || !Number.isInteger(need) || missing < 1 || missing > need) {
      return '<span>Chưa có dữ liệu nhóm</span>';
    }
    const count = need - missing;
    return `<span><b>${count}/${need}</b> thành viên</span>
      <progress value="${count}" max="${need}" aria-label="Tiến độ nhóm mua" aria-valuetext="${count} trên ${need} thành viên"></progress>`;
  };

  const productCard = p => {
    const id = esc(p.id);
    const retail = Number(p.retail ?? p.price) || 0;
    const group = Number(p.group) || 0;
    const need = Math.max(1, Number(p.minMembers) || 1);
    const off = retail > 0 && group > 0 && group < retail ? Math.round((1 - group / retail) * 100) : 0;
    const name = esc(p.name);
    return `
      <article class="fp-card product-card fx-tilt${p.related ? ' related-card' : ''}" data-product-id="${id}">
        <a class="fp-media fx-skeleton" href="${detailURL(p)}" aria-label="Xem ${name}" draggable="false">
          <img src="${esc(p.image)}" alt="Ảnh minh họa ${name}" width="320" height="288" loading="lazy" decoding="async" draggable="false">
          ${off ? `<span class="fp-off">-${off}%</span>` : ''}
        </a>
        ${toolsHTML(p)}
        <div class="fp-body">
          <p class="fp-cat">${esc(p.category)}</p>
          <h3 class="fp-name"><a class="fp-link" href="${detailURL(p)}">${name}</a></h3>
          <div class="fp-rating" data-rating="${id}" role="img" aria-label="Đang tải đánh giá"><span class="fp-stars" style="--rate:0" aria-hidden="true">★★★★★</span><span class="fp-rating-text"></span></div>
          <div class="fp-prices">
            <strong class="fp-group" aria-label="Giá mua chung ${money(group)}">${money(group)}</strong>
            <s class="fp-retail" aria-label="Giá mua lẻ ${money(retail)}">${money(retail)}</s>
          </div>
          <p class="fp-cond">Giá nhóm từ ${need} thành viên</p>
          ${Number.isInteger(p.cartUserCount) ? `<small>${p.cartUserCount} người đã thêm vào giỏ</small>` : ''}
          <div class="fp-info">
            <div class="fp-members">${progressHTML(p)}</div>
            <a class="fp-details" href="${detailURL(p)}" aria-label="Xem chi tiết ${name}">Xem chi tiết <span aria-hidden="true">→</span></a>
          </div>
          ${actionsHTML(p)}
        </div>
      </article>`;
  };

  window.WeBuyCard = { productCard, toolsHTML, actionsHTML, progressHTML };
})();
