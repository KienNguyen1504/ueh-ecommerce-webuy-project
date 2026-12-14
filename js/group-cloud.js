/* WeBuy | P2-08, P2-09 (Hưng, 13/12/2026): Chat nhóm và chia sẻ nhóm bằng QR trên Supabase.
 * - Chỉ chạy ở chế độ Supabase (bản mock/Wi-Fi vẫn dùng js/group-sharing.js).
 * - Chat: RPC list_group_messages / send_group_message (migration 20261213000300_hung_group_chat.sql).
 *   Server kiểm tra thành viên; trang tải tin mới mỗi 3 giây khi hộp chat đang mở và tab đang hiển thị.
 * - QR: tạo ngay trong trình duyệt (js/vendor/qrcode-generator.js, MIT), không gửi liên kết cho dịch vụ ngoài.
 * Nút dùng: [data-chat-group="<groupId>"] và [data-share-group="<groupId>"][data-share-product="<productId>"].
 */
(() => {
  'use strict';
  const API = window.WeBuyAPI;
  if (window.WeBuyLan || API?.mode !== 'supabase') return;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const products = () => window.WEBUY_PRODUCTS || [];
  const toast = (msg, error) => {
    const el = document.getElementById('app-toast');
    if (!el) return;
    el.textContent = msg; el.className = 'app-toast show' + (error ? ' is-error' : '');
    clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 3200);
  };
  const errText = err => API.ui.errorMessage(err);
  const uuid = () => crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });

  /* ---------------- Chia sẻ: liên kết + QR tạo tại chỗ ---------------- */
  const groupUrl = (productId, groupId, token) => new URL(`product-detail.html?${new URLSearchParams({ id: productId, group: groupId, ...(token ? { invite: token } : {}) })}#group-${groupId}`, location.href).href;
  function qrSvg(text) {
    if (typeof window.qrcode !== 'function') return '';
    const qr = window.qrcode(0, 'M');
    qr.addData(text); qr.make();
    return qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true, alt: 'Mã QR mở liên kết nhóm', title: 'Mã QR mở liên kết nhóm' });
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Đã sao chép liên kết nhóm.'); }
    catch { const input = document.getElementById('group-share-link'); input?.select(); toast('Hãy nhấn Ctrl+C để sao chép liên kết.'); }
  }
  let lastFocus = null;
  async function share(productId, groupId) {
    if (!productId || !groupId) return;
    let token;
    try {
      if (await API.auth.getSession()) token = await API.groups.inviteLink(groupId);
    } catch (error) {
      toast('Chưa tạo được liên kết mời. ' + errText(error), true);
      return;
    }
    const url = groupUrl(productId, groupId, token), p = products().find(x => String(x.id) === String(productId));
    const root = document.getElementById('app-dialog-root') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'app-dialog-root' }));
    lastFocus = document.activeElement;
    root.innerHTML = `<div class="app-modal-backdrop" data-cloud-share-backdrop><section class="app-modal share-modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
      <button type="button" class="modal-close" data-cloud-share-close aria-label="Đóng">×</button>
      <h2 id="share-title">Chia sẻ nhóm mua</h2>
      <p>${p ? `Rủ bạn bè mua chung <strong>${esc(p.name)}</strong>. ` : ''}Liên kết mở đúng nhóm này, bạn bè đăng nhập là tham gia được.</p>
      <p>${token ? 'Bạn nhận 10 Xu cho mỗi bạn đã có tài khoản dùng link này, thanh toán từ 100.000đ tiền hàng sau giảm và nhóm đủ người thanh toán. Tối đa 50 Xu/nhóm, 200 Xu/tháng.' : 'Link chia sẻ thông thường, không tính Xu. Đăng nhập và tạo nhóm hoặc tham gia nhóm trước khi lấy link thưởng.'}</p>
      <div class="share-field"><input id="group-share-link" value="${esc(url)}" readonly aria-label="Liên kết nhóm"><button type="button" data-cloud-share-copy>Sao chép</button></div>
      <div class="share-qr-wrap cloud-qr">${qrSvg(url)}<span>Quét mã bằng camera điện thoại để mở nhóm</span></div>
      <div class="share-modal-actions">${navigator.share ? '<button class="btn btn-primary" type="button" data-cloud-share-native>Chia sẻ qua ứng dụng</button>' : ''}
        <button class="btn btn-outline" type="button" data-cloud-share-close>Đóng</button></div></section></div>`;
    root.querySelector('[data-cloud-share-copy]').focus();
    const close = () => { root.replaceChildren(); document.removeEventListener('keydown', onKey); lastFocus?.focus?.(); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-cloud-share-backdrop]').addEventListener('click', async e => {
      if (e.target.closest('[data-cloud-share-copy]')) return copy(url);
      if (e.target.closest('[data-cloud-share-native]')) {
        try { await navigator.share({ title: 'Nhóm mua trên WeBuy', text: p ? `Mua chung ${p.name} trên WeBuy` : 'Mua chung trên WeBuy', url }); }
        catch (err) { if (err?.name !== 'AbortError') copy(url); }
        return;
      }
      if (e.target.closest('[data-cloud-share-close]') || e.target.matches('[data-cloud-share-backdrop]')) close();
    });
  }

  /* ---------------- Chat nhóm ---------------- */
  const chat = document.createElement('dialog');
  chat.className = 'group-chat cloud-chat';
  chat.setAttribute('aria-labelledby', 'cloud-chat-title');
  chat.innerHTML = `<header><button type="button" data-chat-close aria-label="Đóng chat">←</button><img alt="" hidden><div><h2 id="cloud-chat-title">Chat nhóm</h2><small data-chat-status></small></div></header>
    <div class="chat-thread" role="log" aria-live="polite"></div>
    <small class="chat-local" role="status" data-chat-note></small>
    <form><label class="sr-only" for="cloud-chat-text">Tin nhắn nhóm</label><input id="cloud-chat-text" maxlength="1000" autocomplete="off" placeholder="Nhắn cho nhóm…" required><button type="submit">Gửi</button></form>`;
  document.body.append(chat);
  const thread = chat.querySelector('.chat-thread'), composer = chat.querySelector('input'), sendBtn = chat.querySelector('[type=submit]');
  const note = chat.querySelector('[data-chat-note]'), statusEl = chat.querySelector('[data-chat-status]');
  let room = null, messages = [], ticket = 0, loading = false, pending = null, timer = null;
  const POLL_MS = 3000;
  const STATUS = { OPEN: 'Đang ghép nhóm', FULL: 'Đã đủ chỗ', COMPLETED: 'Đã chốt nhóm', EXPIRED: 'Đã hết hạn', CANCELLED: 'Đã hủy' };

  function draw(meta) {
    if (meta) {
      statusEl.textContent = `${meta.members}/${meta.capacity} thành viên · ${STATUS[meta.status] || meta.status}`;
      composer.disabled = sendBtn.disabled = !meta.canSend;
      composer.placeholder = meta.canSend ? 'Nhắn cho nhóm…' : 'Nhóm đã đóng, chỉ xem lại tin nhắn';
    }
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    thread.replaceChildren();
    const intro = document.createElement('p'); intro.className = 'chat-event';
    intro.textContent = messages.length ? 'Tin nhắn chỉ thành viên nhóm xem được' : 'Chưa có tin nhắn. Hãy chào cả nhóm!';
    thread.append(intro);
    let day = '';
    for (const m of messages) {
      const d = new Date(m.createdAt), label = d.toLocaleDateString('vi-VN');
      if (label !== day) { const el = document.createElement('p'); el.className = 'chat-event'; el.textContent = label; thread.append(el); day = label; }
      const bubble = document.createElement('div');
      bubble.className = 'chat-bubble' + (m.mine ? ' mine' : '') + (m.sending ? ' is-sending' : '');
      const who = document.createElement('b'), text = document.createElement('p'), time = document.createElement('time');
      who.textContent = m.name + (m.creator && !m.mine ? ' · Trưởng nhóm' : '');
      text.textContent = m.text;
      time.dateTime = m.createdAt;
      time.textContent = m.sending ? 'Đang gửi…' : d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      bubble.append(who, text, time); thread.append(bubble);
    }
    if (atBottom || meta?.first) thread.scrollTop = thread.scrollHeight;
  }
  async function load(first = false) {
    if (!room || !chat.open || loading || (document.hidden && !first)) return;
    const run = ticket, group = room;
    loading = true;
    try {
      const after = messages.filter(m => !m.sending).at(-1)?.id || 0;
      const res = await API.groups.messages(group, after);
      if (run !== ticket) return;
      const known = new Set(messages.map(m => m.id));
      const fresh = res.items.filter(m => !known.has(m.id));
      messages = messages.filter(m => !m.sending).concat(fresh, messages.filter(m => m.sending));
      note.textContent = 'Tin nhắn lưu trên máy chủ WeBuy, đồng bộ mọi thiết bị';
      draw({ ...res, first });
      if (!document.hidden && chat.open && messages.length) {
        const last = messages.filter(m => !m.sending).at(-1);
        if (last) document.dispatchEvent(new CustomEvent('webuy:chat-seen', {
          detail: { group, id: last.id, uid: window.WeBuyAuthUI?.getSession()?.user.id }
        }));
      }
    } catch (err) {
      if (run !== ticket) return;
      if (err?.code === 'PGRST202' || (err?.status === 404 && err?.code !== 'GROUP_NOT_FOUND')) {
        chat.close(); toast('Chat nhóm đang được cập nhật trên máy chủ, bạn thử lại sau nhé.', true);
      } else if (err?.code === 'NOT_GROUP_MEMBER' || err?.status === 403 || err?.status === 401) {
        chat.close(); toast(errText(err), true);
      } else note.textContent = errText(err) + ' Đang thử lại…';
    } finally { if (run === ticket) loading = false; }
  }
  async function open(groupId, productId) {
    if (!window.WeBuyAuthUI?.getSession?.()) {
      location.href = 'login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search);
      return;
    }
    ticket++; room = groupId; messages = []; loading = false; pending = null;
    const p = products().find(x => String(x.id) === String(productId));
    const img = chat.querySelector('header img');
    img.hidden = !p; if (p) img.src = p.image;
    chat.querySelector('h2').textContent = p ? p.name : 'Chat nhóm';
    statusEl.textContent = 'Đang tải…'; note.textContent = '';
    composer.value = ''; composer.disabled = sendBtn.disabled = true;
    thread.innerHTML = '<p class="chat-event">Đang tải tin nhắn…</p>';
    if (!chat.open) chat.showModal();
    await load(true);
    if (chat.open && !composer.disabled) composer.focus();
    clearInterval(timer); timer = setInterval(load, POLL_MS);
  }
  chat.addEventListener('close', () => { clearInterval(timer); ticket++; room = null; });
  chat.querySelector('[data-chat-close]').addEventListener('click', () => chat.close());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  chat.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    const text = composer.value.trim();
    if (!text || !room || sendBtn.disabled) return;
    // Gửi lại cùng mã yêu cầu nếu lần trước lỗi mạng -> server không tạo tin trùng.
    if (!pending || pending.text !== text) pending = { text, requestId: uuid() };
    const run = ticket, temp = { id: 'tmp-' + pending.requestId, text, mine: true, name: 'Bạn', createdAt: new Date().toISOString(), sending: true };
    messages = messages.filter(m => !m.sending).concat(temp);
    composer.value = ''; draw(); thread.scrollTop = thread.scrollHeight;
    sendBtn.disabled = true;
    try {
      await API.groups.sendMessage(room, text, pending.requestId);
      if (run !== ticket) return;
      pending = null;
      messages = messages.filter(m => m !== temp);
      await load();
    } catch (err) {
      if (run !== ticket) return;
      messages = messages.filter(m => m !== temp);
      composer.value = text; draw();
      note.textContent = errText(err) + ' Tin nhắn vẫn còn trong ô soạn.';
      if (err?.code === 'GROUP_CLOSED') load();
    } finally { if (run === ticket && !composer.disabled) { sendBtn.disabled = false; composer.focus(); } }
  });

  document.addEventListener('click', e => {
    const chatBtn = e.target.closest('[data-chat-group]');
    if (chatBtn) { e.preventDefault(); open(chatBtn.dataset.chatGroup, chatBtn.dataset.chatProduct || window.WeBuyLiveCommerce?.product?.id); return; }
    const shareBtn = e.target.closest('[data-share-group]');
    if (shareBtn) { e.preventDefault(); share(shareBtn.dataset.shareProduct || window.WeBuyLiveCommerce?.product?.id, shareBtn.dataset.shareGroup); }
  });
  window.WeBuyGroupCloud = { share, openChat: open };
  let lastUid = window.WeBuyAuthUI?.getSession?.()?.user.id;
  window.addEventListener('webuy:session', e => {
    const uid = e.detail?.session?.user.id;
    if (uid !== lastUid && chat.open) chat.close();
    lastUid = uid;
  });
  const params = new URLSearchParams(location.search);
  const target = params.get('group');
  if (params.get('chat') === '1' && /^[a-f0-9-]{36}$/i.test(target || '')) {
    const openFromBell = () => {
      if (!window.WeBuyAuthUI?.getSession?.()) return;
      window.removeEventListener('webuy:session', openFromBell);
      params.delete('chat');
      history.replaceState(null, '', '?' + params + location.hash);
      void open(target, params.get('id'));
    };
    window.addEventListener('webuy:session', openFromBell);
    openFromBell();
  }
})();
