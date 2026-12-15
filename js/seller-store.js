(async () => {
  const id = new URLSearchParams(location.search).get('id');
  const title = document.getElementById('store-title');
  const count = document.getElementById('store-count');
  const catalog = document.getElementById('store-catalog');
  title.textContent = 'Đang tải cửa hàng…';
  try {
    const api = window.WeBuyAPI;
    const shop = id ? await api.publicStore(id) : null;
    if (!shop) { title.textContent = 'Không tìm thấy cửa hàng'; return; }
    document.title = shop.name + ' | WeBuy';
    title.textContent = shop.name;
    if (shop.logo) document.getElementById('store-logo').src = api.imageUrl(shop.logo);
    document.getElementById('store-description').textContent = shop.description || '';
    const products = shop.products || [];
    count.textContent = products.length ? 'Đang bán · ' + products.length + ' sản phẩm' : 'Chưa có sản phẩm đang bán';
    catalog.replaceChildren();
    for (const p of products) {
      const card = document.createElement('a'), img = document.createElement('img'), name = document.createElement('b'), price = document.createElement('small');
      card.href = 'product-detail.html?id=' + encodeURIComponent(p.id);
      img.src = api.imageUrl(p.image, p.id); img.alt = p.name; img.loading = 'lazy'; name.textContent = p.name;
      price.textContent = new Intl.NumberFormat('vi-VN').format(p.group) + 'đ · Từ ' + p.minMembers + ' người';
      card.append(img,name,price); catalog.append(card);
    }
  } catch (error) {
    console.error('Public store:', error);
    title.textContent = 'Không thể tải cửa hàng';
    count.textContent = 'Vui lòng tải lại trang để thử lại.';
  }
})();
