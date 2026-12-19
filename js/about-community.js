/* WeBuy | Trang Giới thiệu động (Hưng, 16/12)
 * - Số liệu lấy thật từ database (site_stats).
 * - Góp ý tính năng có bình chọn; admin đổi trạng thái.
 * - Cảm nhận về WeBuy: chỉ người đã mua; admin duyệt rồi mới hiện.
 * - Liên hệ: ai cũng gửi được; admin phản hồi ngay trên trang, người gửi có tài khoản nhận thông báo. */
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
  const busy = (form, task) => API.ui.withLoading(form.querySelector('button[type=submit]'), task, 'Đang gửi…');
  if (!API || !API.community || !$('#cong-dong')) return;
  const C = API.community;

  /* ---------- Số liệu sống ---------- */
  async function loadStats() {
    try {
      const s = await C.stats();
      const put = (key, value) => {
        const el = $('[data-stat="' + key + '"]'); if (!el) return;
        el.dataset.count = value;
        if (el.textContent !== '0') el.textContent = value; // đã chạy hiệu ứng đếm thì hiện số mới luôn
      };
      put('groups', s.openGroups); put('products', s.products); put('orders', s.paidOrders); put('save', s.maxSaving);
    } catch (e) { console.warn('about-community:', e); }
  }

  /* ---------- Góp ý tính năng ---------- */
  const IDEA_STATUS = { reviewing: 'Đang xem xét', building: 'Đang làm', done: 'Đã có', hidden: 'Đã ẩn' };
  async function loadIdeas() {
    let d = { items: [], isAdmin: false };
    try { d = await C.ideas(); } catch (e) { console.warn('about-community:', e); }
    $('#idea-list').innerHTML = d.items.length ? d.items.map(i => `<li class="cm-item idea-row">
        <div class="idea-top"><strong>${esc(i.content)}</strong><em class="cm-badge is-${i.status}">${IDEA_STATUS[i.status] || i.status}</em></div>
        <div class="idea-by"><span>${esc(i.author)}</span><time>${date(i.createdAt)}</time></div>
        <p class="cm-meta"><span><b>${i.votes}</b> lượt ủng hộ</span>
          ${i.mine ? '<span class="cm-note">Góp ý của bạn</span>'
            : `<button type="button" class="cm-vote" data-idea="${i.id}" aria-pressed="${i.voted}">${i.voted ? 'Bỏ bình chọn' : 'Tôi cũng muốn'}</button>`}</p>
        ${d.isAdmin ? `<label class="cm-admin">Admin đổi trạng thái: <select data-idea-status="${i.id}">${Object.keys(IDEA_STATUS)
            .map(k => `<option value="${k}"${k === i.status ? ' selected' : ''}>${IDEA_STATUS[k]}</option>`).join('')}</select></label>` : ''}
      </li>`).join('') : '<li class="cm-empty">Chưa có góp ý nào. Hãy là người đầu tiên!</li>';
  }
  $('#idea-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { await busy(f, () => C.submitIdea(f.elements.content.value)); f.reset(); toast('Đã gửi góp ý. Cảm ơn bạn!'); loadIdeas(); }
    catch (err) { fail(err); }
  });
  $('#idea-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-idea]'); if (!b) return;
    try { await C.voteIdea(Number(b.dataset.idea)); loadIdeas(); } catch (err) { fail(err); }
  });
  $('#idea-list').addEventListener('change', async e => {
    const s = e.target.closest('[data-idea-status]'); if (!s) return;
    try { await C.setIdeaStatus(Number(s.dataset.ideaStatus), s.value); toast('Đã đổi trạng thái góp ý.'); loadIdeas(); }
    catch (err) { fail(err); }
  });

  /* ---------- Cảm nhận về WeBuy ---------- */
  const stars = n => '★'.repeat(n) + '☆'.repeat(5 - n);
  async function loadReviews() {
    let d = { items: [], isAdmin: false, canReview: false, average: null, count: 0 };
    try { d = await C.siteReviews(); } catch (e) { console.warn('about-community:', e); }
    $('#review-avg').textContent = d.count ? `${d.average}/5 — ${d.count} đánh giá` : '';
    $('#review-form').hidden = !d.canReview;
    $('#review-hint').hidden = d.canReview;
    $('#review-list').innerHTML = d.items.length ? d.items.map(r => `<li class="cm-item">
        <p><span class="cm-stars" aria-label="${r.rating} sao">${stars(r.rating)}</span> <strong>${esc(r.name)}</strong>
          ${r.status !== 'approved' ? `<em class="cm-badge">${r.status === 'pending' ? 'Chờ duyệt' : 'Đã ẩn'}</em>` : ''}</p>
        <p>${esc(r.content)}</p>
        ${d.isAdmin ? `<p class="cm-admin">${r.status !== 'approved' ? `<button type="button" class="btn btn-primary" data-review="${r.id}" data-status="approved">Duyệt</button>` : ''}
          ${r.status !== 'hidden' ? `<button type="button" class="btn btn-outline" data-review="${r.id}" data-status="hidden">Ẩn</button>` : ''}</p>` : ''}
      </li>`).join('') : '<li class="cm-empty">Chưa có cảm nhận nào được duyệt.</li>';
  }
  $('#review-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { await busy(f, () => C.saveSiteReview(f.elements.rating.value, f.elements.content.value)); f.reset(); toast('Đã gửi. Đánh giá sẽ hiện sau khi admin duyệt.'); loadReviews(); }
    catch (err) { fail(err); }
  });
  $('#review-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-review]'); if (!b) return;
    try { await C.setSiteReviewStatus(Number(b.dataset.review), b.dataset.status); loadReviews(); loadStats(); } catch (err) { fail(err); }
  });

  /* ---------- Liên hệ ---------- */
  const CONTACT_STATUS = { new: 'Chờ phản hồi', replied: 'Đã phản hồi', closed: 'Đã đóng' };
  async function loadContacts() {
    const box = $('#contact-list');
    const session = window.WeBuyAuthUI && window.WeBuyAuthUI.getSession();
    const profile = window.WeBuyAuthUI && window.WeBuyAuthUI.getProfile();
    if (!session) { box.innerHTML = ''; return; }
    const isAdmin = profile && profile.role === 'admin';
    let items = [];
    try { items = isAdmin ? await C.adminContacts() : await C.myContacts(); } catch (e) { console.warn('about-community:', e); }
    box.innerHTML = (items.length ? `<li class="cm-title">${isAdmin ? 'Hộp thư liên hệ (admin)' : 'Tin bạn đã gửi'}</li>` : '') + items.map(m => `<li class="cm-item">
        ${isAdmin ? `<p class="cm-meta"><strong>${esc(m.name)}</strong> — ${esc(m.email)} — ${date(m.createdAt)}</p>` : `<p class="cm-meta">${date(m.createdAt)}</p>`}
        <p>${esc(m.message)} <em class="cm-badge is-${m.status}">${CONTACT_STATUS[m.status] || m.status}</em></p>
        ${m.reply ? `<p class="cm-reply"><strong>WeBuy phản hồi:</strong> ${esc(m.reply)}</p>` : ''}
        ${isAdmin ? `<form class="cm-form" data-contact="${m.id}"><input name="reply" maxlength="2000" required placeholder="Phản hồi..." value="${esc(m.reply || '')}"><button class="btn btn-primary" type="submit">Phản hồi</button></form>` : ''}
      </li>`).join('');
  }
  $('#contact-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { await busy(f, () => C.contact(f.elements.name.value, f.elements.email.value, f.elements.message.value)); f.elements.message.value = ''; toast('Đã gửi tin. Nhóm WeBuy sẽ phản hồi sớm.'); loadContacts(); }
    catch (err) { fail(err); }
  });
  $('#contact-list').addEventListener('submit', async e => {
    const f = e.target.closest('[data-contact]'); if (!f) return;
    e.preventDefault();
    try { await busy(f, () => C.replyContact(Number(f.dataset.contact), f.elements.reply.value)); toast('Đã phản hồi.'); loadContacts(); }
    catch (err) { fail(err); }
  });

  function loadAll() { loadIdeas(); loadReviews(); loadContacts(); }
  window.addEventListener('webuy:session', loadAll);
  loadStats();
  loadAll();
})();

;(() => {
 const form=document.getElementById('join-we'), auth=window.WeBuyAPI?.auth;
 if(!form || !auth) return;
 const [full,email,pass,again,submit]=form.elements;
 const note=form.nextElementSibling;
 let busy=false;
 const sync=()=>{
   const active=!!window.WeBuyAuthUI?.getSession();
   document.getElementById('join-session').hidden=!active;
   for(const field of form.elements) field.disabled=active||busy;
   if(active) form.reset();
 };
 window.addEventListener('webuy:session',sync);
 sync();
 form.addEventListener('submit',async e=>{
   e.preventDefault();
   if(submit.disabled) return;
   if(!full.value.trim() || pass.value!==again.value){
     note.textContent=!full.value.trim()?'Vui lòng nhập họ tên.':'Mật khẩu nhập lại chưa khớp.';return;
   }
   busy=true;sync();
   note.textContent='Đang tạo tài khoản…';
   try{
     const result=await auth.signUp({name:full.value.trim(),email:email.value.trim(),password:pass.value,emailRedirectTo:new URL('login.html',location.href).href});
     form.reset();
     if(result.needsConfirmation) note.textContent='Kiểm tra email để xác nhận tài khoản WeBuy.';
     else location.assign('products.html');
   }catch(err){note.textContent=err.message || 'Chưa thể đăng ký. Vui lòng thử lại.';busy=false;sync()}
 });
 sync();
})();
