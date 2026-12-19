/* WeBuy | Trang Chính sách động (Hưng, 16/12)
 * - Hỏi đáp: người dùng hỏi, "Tôi cũng hỏi câu này", admin trả lời ngay trên trang.
 * - 👍 👎 cho từng mục chính sách và từng câu trả lời.
 * - Ô tìm kiếm lọc mục chính sách và câu hỏi đáp; từ khóa được ghi vào thống kê.
 * Dữ liệu lưu trong Supabase (migration 20261216000100_hung_dynamic_pages.sql). */
(function () {
  'use strict';
  const API = window.WeBuyAPI;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const date = v => v ? new Date(v).toLocaleDateString('vi-VN') : '';
  const toast = (msg, err) => {
    const el = $('#app-toast'); if (!el) return;
    el.textContent = msg; el.className = 'app-toast show' + (err ? ' is-error' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 3600);
  };
  const fail = e => toast(e && e.status === 401 ? 'Bạn cần đăng nhập để thực hiện.' : API.ui.errorMessage(e), true);

  const box = $('#hoi-dap');
  if (!API || !API.community || !box) return;
  const list = $('#qa-list'), form = $('#qa-form'), sortSel = $('#qa-sort'), search = $('#policy-search');
  const SECTIONS = ['nhom', 'xu', 'vanchuyen', 'voucher', 'thanhtoan', 'danhgia', 'seller', 'dulieu', 'lienhe'];
  let state = { items: [], isAdmin: false };
  let query = '';

  /* ---------- 👍 👎 ---------- */
  function rateHtml(target, c) {
    c = c || { up: 0, down: 0, mine: null };
    return `<div class="qa-rate" data-target="${esc(target)}"><span>Nội dung này có hữu ích không?</span>
      <button type="button" data-helpful="true" aria-pressed="${c.mine === true}">Hữu ích <b>${c.up || 0}</b></button>
      <button type="button" data-helpful="false" aria-pressed="${c.mine === false}">Chưa rõ <b>${c.down || 0}</b></button></div>`;
  }
  async function loadSectionRatings() {
    let counts = {};
    try { counts = await API.community.feedback(SECTIONS.map(s => 'section:' + s)); } catch (e) { console.warn('policy-qa:', e); }
    SECTIONS.forEach(id => {
      const sec = document.getElementById(id); if (!sec) return;
      const old = sec.querySelector(':scope > .qa-rate'); if (old) old.remove();
      sec.insertAdjacentHTML('beforeend', rateHtml('section:' + id, counts['section:' + id]));
    });
  }
  document.addEventListener('click', async e => {
    const btn = e.target.closest('.qa-rate button'); if (!btn) return;
    const wrap = btn.closest('.qa-rate');
    try {
      const c = await API.community.rate(wrap.dataset.target, btn.dataset.helpful === 'true');
      wrap.outerHTML = rateHtml(wrap.dataset.target, c);
    } catch (err) { fail(err); }
  });

  /* ---------- Hỏi đáp ---------- */
  function itemHtml(q) {
    const pending = q.status === 'pending', hidden = q.status === 'hidden';
    const vote = q.mine
      ? '<span class="qa-note">Câu hỏi của bạn</span>'
      : `<button type="button" class="qa-vote" data-vote="${q.id}" aria-pressed="${q.voted}">${q.voted ? 'Bỏ "tôi cũng hỏi"' : 'Tôi cũng hỏi câu này'}</button>`;
    const admin = state.isAdmin ? `
      <form class="qa-admin" data-answer="${q.id}">
        <textarea name="answer" rows="2" maxlength="2000" required placeholder="Admin trả lời câu hỏi này...">${esc(q.answer || '')}</textarea>
        <div><button type="submit" class="btn btn-primary">${q.answer ? 'Sửa câu trả lời' : 'Trả lời'}</button>
        <button type="button" class="btn btn-outline" data-hide="${q.id}" data-hidden="${!hidden}">${hidden ? 'Hiện lại' : 'Ẩn câu hỏi'}</button></div>
      </form>` : '';
    return `<li class="qa-item${pending ? ' is-pending' : ''}${hidden ? ' is-hidden' : ''}">
      <p class="qa-q"><span>${esc(q.question)}</span> ${pending ? '<em class="qa-badge">Chờ trả lời</em>' : q.answer ? '<em class="qa-badge answered">Đã trả lời</em>' : ''}${hidden ? '<em class="qa-badge">Đã ẩn</em>' : ''}</p>
      <p class="qa-meta"><span>${q.votes} người cùng hỏi</span><time>${date(q.createdAt)}</time> ${vote}</p>
      ${q.answer ? `<div class="qa-a"><strong>WeBuy trả lời</strong> ${esc(q.answer)}</div>` : ''}
      ${q.status === 'answered' ? rateHtml('question:' + q.id, { up: q.helpful, down: q.unhelpful, mine: q.myRating }) : ''}
      ${admin}
    </li>`;
  }
  let limit = 3;
  const more = document.createElement('button');
  more.className = 'btn btn-outline';
  more.type = 'button';
  more.hidden = true;
  more.style.marginTop = '16px';
  more.setAttribute('aria-controls', 'qa-list');
  list.after(more);
  function updateMore() {
    const left = state.items.length - limit;
    more.hidden = left <= 0;
    more.style.display = left <= 0 ? 'none' : '';
    more.textContent = 'Xem thêm ' + Math.min(5, Math.max(0, left)) + ' câu hỏi';
  }
  more.onclick = () => {
    const next = state.items.slice(limit, limit + 5);
    list.insertAdjacentHTML('beforeend', next.map(itemHtml).join(''));
    const first = list.children[limit];
    limit += 5;
    updateMore();
    if (first) { first.tabIndex = -1; first.focus({preventScroll:true}); }
  };
  function render() {
    updateMore();
    const items = state.items;
    list.innerHTML = items.length ? items.slice(0,limit).map(itemHtml).join('')
      : `<li class="qa-empty">${query ? 'Không có câu hỏi nào khớp với "' + esc(query) + '".' : 'Chưa có câu hỏi nào. Hãy là người đầu tiên đặt câu hỏi!'}</li>`;
  }
  let sequence = 0;
  async function load() {
    const current = ++sequence;
    try {
      const result = await API.community.questions(sortSel.value, query || null);
      if (current !== sequence) return;
      state = result;
    }
    catch (e) {
      if (current !== sequence) return;
      more.hidden = true;
      list.innerHTML = '<li class="qa-empty">Chưa tải được câu hỏi. <button type="button" class="qa-vote">Thử lại</button></li>';
      list.querySelector('button').onclick = load;
      return;
    }
    render();
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const input = form.elements.question, btn = form.querySelector('button[type=submit]');
    try {
      await API.ui.withLoading(btn, () => API.community.ask(input.value), 'Đang gửi…');
      input.value = '';
      toast('Đã gửi câu hỏi. Bạn sẽ nhận thông báo khi WeBuy trả lời.');
      sortSel.value = 'newest'; load();
    } catch (err) { fail(err); }
  });
  sortSel.addEventListener('change', () => { limit = 3; load(); });

  list.addEventListener('click', async e => {
    const vote = e.target.closest('[data-vote]'), hide = e.target.closest('[data-hide]');
    try {
      if (vote) { await API.community.voteQuestion(Number(vote.dataset.vote)); load(); }
      if (hide) { await API.community.hideQuestion(Number(hide.dataset.hide), hide.dataset.hidden === 'true'); load(); }
    } catch (err) { fail(err); }
  });
  list.addEventListener('submit', async e => {
    const f = e.target.closest('[data-answer]'); if (!f) return;
    e.preventDefault();
    try {
      await API.ui.withLoading(f.querySelector('button[type=submit]'), () => API.community.answer(Number(f.dataset.answer), f.elements.answer.value));
      toast('Đã lưu câu trả lời và gửi thông báo cho người hỏi.');
      load();
    } catch (err) { fail(err); }
  });

  /* ---------- Tìm kiếm ---------- */
  let timer, lastTracked = '';
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      limit = 3;
      query = search.value.trim();
      const q = query.toLowerCase();
      let shown = 0;
      SECTIONS.forEach(id => {
        const sec = document.getElementById(id); if (!sec) return;
        const hit = !q || sec.textContent.toLowerCase().includes(q);
        sec.hidden = !hit; if (hit) shown++;
        const link = document.querySelector('.policy-nav a[href="#' + id + '"]'); if (link) link.hidden = !hit;
      });
      $('#policy-search-result').textContent = q ? `Có ${shown} mục chính sách khớp với "${query}". Xem câu hỏi bên dưới.` : '';
      load();
      if (q.length >= 2 && q !== lastTracked && window.WeBuyAnalytics) { lastTracked = q; window.WeBuyAnalytics.track('search', { term: query }); }
    }, 400);
  });

  window.addEventListener('webuy:session', () => { load(); loadSectionRatings(); });
  load();
  loadSectionRatings();
})();
