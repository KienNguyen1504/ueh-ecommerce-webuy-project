// Đánh giá sao trên thẻ sản phẩm (dưới tên, trên giá).
// Chỉ đọc dữ liệu đánh giá thật qua API sẵn có (reviews.list); không tạo đánh giá mẫu.
// Tải khi thẻ cuộn vào màn hình, tối đa 3 yêu cầu cùng lúc, nhớ kết quả 5 phút.
(() => {
  'use strict';
  const TTL = 5 * 60 * 1000, LIMIT = 3, KEY = 'webuy:card-rating:v1';
  const memory = new Map();
  let stored = {};
  try { stored = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { stored = {}; }
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(stored)); } catch { /* bộ nhớ đầy hoặc bị chặn */ } };
  const queue = [];
  let running = 0;

  const fmt = n => Number(n).toFixed(1).replace('.', ',');
  function paint(box, data) {
    const stars = box.querySelector('.fp-stars'), text = box.querySelector('.fp-rating-text');
    if (!stars || !text) return;
    if (data.count > 0) {
      stars.style.setProperty('--rate', String(Math.max(0, Math.min(5, data.average))));
      text.textContent = fmt(data.average) + ' · ' + data.count + ' đánh giá';
      box.setAttribute('aria-label', 'Đánh giá ' + fmt(data.average) + ' trên 5 sao, ' + data.count + ' lượt');
      box.classList.add('has-rating');
    } else {
      stars.style.setProperty('--rate', '0');
      text.textContent = 'Chưa có đánh giá';
      box.setAttribute('aria-label', 'Chưa có đánh giá');
    }
    box.dataset.ready = '1';
  }
  async function fetchRating(id) {
    const hit = memory.get(id) || (stored[id] && Date.now() - stored[id].t < TTL ? stored[id] : null);
    if (hit) { memory.set(id, hit); return hit; }
    const api = window.WeBuyAPI;
    if (!api?.reviews?.list) throw new Error('no-api');
    const data = await api.reviews.list(id, 1, 0);
    const out = { average: Number(data?.average) || 0, count: Number(data?.count) || 0, t: Date.now() };
    memory.set(id, out); stored[id] = out; save();
    return out;
  }
  function pump() {
    while (running < LIMIT && queue.length) {
      const box = queue.shift();
      running++;
      fetchRating(box.dataset.rating)
        .then(data => paint(box, data))
        .catch(() => { box.setAttribute('aria-label', 'Chưa tải được đánh giá'); })
        .finally(() => { running--; pump(); });
    }
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); queue.push(e.target); }
    pump();
  }, { rootMargin: '240px' }) : null;
  function scan(root) {
    root.querySelectorAll?.('.fp-rating[data-rating]:not([data-seen])').forEach(box => {
      box.dataset.seen = '1';
      if (io) io.observe(box); else { queue.push(box); pump(); }
    });
  }
  scan(document);
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) {
      if (n.matches?.('.fp-rating[data-rating]')) scan(n.parentElement || document); else scan(n);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
