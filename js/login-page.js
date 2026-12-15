/* WeBuy | Trang đăng nhập / đăng ký (login.html).
 * - Sau khi đăng nhập quay về đúng trang trước đó (?next=...), chỉ chấp nhận trang nội bộ của WeBuy.
 * - Gộp giỏ hàng đang lưu trên trình duyệt vào giỏ của tài khoản (không nhân đôi số lượng).
 * - Đồng bộ tên/SĐT/địa chỉ của tài khoản về hồ sơ demo để trang thanh toán cũ tự điền.
 * Phiên đăng nhập (token) do Supabase SDK tự lưu và làm mới; file này không tự tạo hay đọc token.
 */
(() => {
  'use strict';
  const API = window.WeBuyAPI;
  const q = s => document.querySelector(s);
  const params = new URLSearchParams(location.search);

  // Chỉ cho quay về trang .html của chính website (chặn chuyển hướng sang trang lạ)
  const next = (() => {
    const raw = params.get('next') || '';
    if (/^\.\.\/(product-detail|cart|checkout)\.html(\?[^#\s]*)?(#[\w-]*)?$/.test(raw)) return raw;
    return /^[a-z0-9-]+\.html(\?[^#\s]*)?(#[\w-]*)?$/i.test(raw) && !/^login\.html/i.test(raw) ? raw : 'index.html';
  })();
  q('[data-back]').href = next;
  const referral = q('#signup-referral');
  if (API.mode === 'supabase') {
    const fromGroup = new URL(next, location.href).searchParams.get('invite');
    referral.value = params.get('ref') || fromGroup || '';
  } else referral.parentElement.hidden = true;

  const message = q('#auth-message');
  function show(text, type = 'error') {
    message.textContent = text;
    message.className = `wb-alert wb-alert-${type}`;
    message.hidden = !text;
  }

  const reason = q('#auth-reason');
  if (/^seller-center/.test(next)) { reason.textContent = 'Đăng nhập để vào Seller Center và quản lý cửa hàng của bạn.'; reason.hidden = false; }
  else if (/^admin\.html/.test(next)) { reason.textContent = 'Đăng nhập bằng tài khoản WeBuy đã được cấp quyền quản trị.'; reason.hidden = false; }
  else if (/^order-payment/.test(next)) { reason.textContent = 'Đăng nhập để xem và thanh toán đơn hàng của bạn.'; reason.hidden = false; }

  q('#auth-mode-note').textContent = API.mode === 'mock'
    ? 'Bản demo: tài khoản đang lưu trên trình duyệt này (chế độ mock).'
    : 'Tài khoản được lưu an toàn trên máy chủ WeBuy.';

  /* ---- Chuyển tab ---- */
  const tabs = [q('#tab-login'), q('#tab-signup')];
  function selectTab(tab, focus = false) {
    tabs.forEach(t => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      q('#' + t.getAttribute('aria-controls')).hidden = !on;
    });
    show('');
    if (focus) tab.focus();
    const firstInput = q('#' + tab.getAttribute('aria-controls')).querySelector('input');
    if (!focus && firstInput) firstInput.focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); selectTab(tabs[(i + 1) % 2], true); }
    });
  });
  if (params.get('tab') === 'signup') selectTab(tabs[1]);

  /* ---- Kiểm tra dữ liệu ---- */
  function fieldError(input, text) {
    const box = input.closest('.wb-field');
    let el = box.querySelector('.wb-field-error');
    if (!text) { input.removeAttribute('aria-invalid'); el?.remove(); return false; }
    input.setAttribute('aria-invalid', 'true');
    if (!el) { el = document.createElement('small'); el.className = 'wb-field-error'; el.id = input.id + '-error'; box.appendChild(el); }
    el.textContent = text;
    input.setAttribute('aria-describedby', el.id);
    return true;
  }
  const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

  /* ---- Sau khi đăng nhập ---- */
  async function afterLogin(restore = false) {
    const session = await API.auth.getSession();
    if (!session) return show('Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.');
    const p = await API.profile.get();
    if (!p || p.id !== session.user.id) return show('Không xác minh được hồ sơ. Vui lòng đăng nhập lại.');
    if (p.role === 'admin') return location.replace(next === 'admin.html#shipping' ? next : 'admin.html');
    if (restore) return location.replace(next);
    // 1. Gộp giỏ localStorage cũ vào giỏ tài khoản (lỗi ở bước này không chặn đăng nhập)
    try {
      const local = JSON.parse(localStorage.getItem('webuy_demo_v2_cart') || '[]');
      if (Array.isArray(local) && local.length) {
        await API.cart.merge(local.map(i => ({ productId: String(i.productId), kind: i.kind === 'group' ? 'group' : 'retail', quantity: i.quantity, groupId: i.groupId || null })));
      }
    } catch (e) { console.warn('Không gộp được giỏ hàng:', e); }
    // 2. Đồng bộ hồ sơ về bản demo để các trang cũ hiển thị đúng tên
    try {
      const old = JSON.parse(localStorage.getItem('webuy_demo_v2_profile') || '{}');
      localStorage.setItem('webuy_demo_v2_profile', JSON.stringify({ ...old, name: p.name || old.name || 'Khách WeBuy', email: p.email, phone: p.phone || old.phone || '', address: p.address || old.address || '' }));
    } catch (e) { console.warn('Không đồng bộ được hồ sơ:', e); }
    location.replace(next);
  }

  /* ---- Đăng nhập ---- */
  q('#form-login').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const email = f.email.value.trim();
    const password = f.password.value;
    const bad = [fieldError(f.email, emailOk(email) ? '' : 'Email không hợp lệ.'), fieldError(f.password, password.length >= 6 ? '' : 'Mật khẩu có ít nhất 6 ký tự.')];
    if (bad.some(Boolean)) { f.querySelector('[aria-invalid="true"]').focus(); return; }
    show('');
    try {
      await API.ui.withLoading(f.querySelector('[type="submit"]'), () => API.auth.signIn({ email, password }), 'Đang đăng nhập…');
      show('Đăng nhập thành công, đang chuyển trang…', 'ok');
      await afterLogin();
    } catch (err) {
      show(API.ui.errorMessage(err));
      f.password.select();
    }
  });

  /* ---- Đăng ký ---- */
  q('#form-signup').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const name = f.name.value.trim();
    const email = f.email.value.trim();
    const password = f.password.value;
    const bad = [
      fieldError(f.name, name.length >= 2 ? '' : 'Vui lòng nhập họ tên.'),
      fieldError(f.email, emailOk(email) ? '' : 'Email không hợp lệ.'),
      fieldError(f.password, password.length >= 6 ? '' : 'Mật khẩu cần ít nhất 6 ký tự.'),
      fieldError(f.confirm, f.confirm.value === password ? '' : 'Mật khẩu nhập lại không khớp.')
    ];
    if (bad.some(Boolean)) { f.querySelector('[aria-invalid="true"]').focus(); return; }
    show('');
    try {
      const callback = new URL('login.html', location.href);
      if (next.startsWith('../') || next.startsWith('product-detail.html?')) callback.searchParams.set('next', next);
      const res = await API.ui.withLoading(f.querySelector('[type="submit"]'),
        () => API.auth.signUp({ name, email, password, referral: referral.value.trim(), emailRedirectTo: callback.href }), 'Đang tạo tài khoản…');
      if (res.needsConfirmation) {
        show(`Đã gửi email xác nhận tới ${email}. Bấm vào liên kết trong email rồi quay lại đăng nhập.`, 'ok');
        selectTab(tabs[0]);
        q('#login-email').value = email;
        show(`Đã gửi email xác nhận tới ${email}. Bấm vào liên kết trong email rồi quay lại đăng nhập.`, 'ok');
        return;
      }
      show('Tạo tài khoản thành công, đang chuyển trang…', 'ok');
      await afterLogin();
    } catch (err) {
      show(API.ui.errorMessage(err));
      if (err.code === 'EMAIL_TAKEN') { selectTab(tabs[0]); q('#login-email').value = email; show(API.ui.errorMessage(err)); }
    }
  });

  const recoveryHash = new URLSearchParams(location.hash.slice(1));
  const recovering = recoveryHash.get('type') === 'recovery' || recoveryHash.has('error') || params.has('recovery');
  const recovery = document.createElement('form');
  recovery.className = 'wb-form';
  recovery.hidden = true;
  recovery.innerHTML = '<h2>Đặt lại mật khẩu</h2><div class="wb-field"><label for="reset-pass">Mật khẩu mới</label><input id="reset-pass" type="password" autocomplete="new-password" minlength="6" required></div><div class="wb-field"><label for="reset-confirm">Xác nhận mật khẩu</label><input id="reset-confirm" type="password" autocomplete="new-password" minlength="6" required></div><button class="wb-btn wb-btn-primary" type="submit" disabled>Cập nhật mật khẩu</button><a href="login.html?stay=1">Quay lại đăng nhập</a>';
  q('#form-login').after(recovery);
  const forgot = document.createElement('button');
  forgot.type = 'button'; forgot.className = 'wb-forgot'; forgot.textContent = 'Quên mật khẩu?';
  q('#form-login').querySelector('[type="submit"]').before(forgot);
  forgot.addEventListener('click', async () => {
    const email = q('#login-email').value.trim();
    if (!emailOk(email)) { show('Nhập email đã đăng ký để khôi phục mật khẩu.'); q('#login-email').focus(); return; }
    forgot.disabled = true;
    try {
      const c = await API.auth.passwordClient();
      const {error} = await c.auth.resetPasswordForEmail(email, {redirectTo: new URL('login.html', location.href).href});
      if (error) throw error;
      show('Nếu email có tài khoản, hãy kiểm tra hộp thư và thư rác để đặt lại mật khẩu.', 'ok');
    } catch(e) { show('Chưa gửi được email. Vui lòng thử lại sau.'); }
    finally { setTimeout(()=>forgot.disabled=false, 60000); }
  });
  document.querySelectorAll('.wb-form input[type="password"]').forEach(input => {
    const wrap = document.createElement('div');
    wrap.className = 'wb-password-wrap';
    input.before(wrap); wrap.append(input);
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'wb-password-toggle';
    toggle.setAttribute('aria-controls', input.id);
    const eye = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const render = () => {
      const visible = input.type === 'text';
      toggle.innerHTML = eye;
      if (visible) toggle.querySelector('svg').insertAdjacentHTML('beforeend','<path d="M3 3l18 18"/>');
      toggle.setAttribute('aria-label', visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      toggle.setAttribute('aria-pressed', String(visible));
      toggle.title = visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
    };
    toggle.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; render(); });
    wrap.append(toggle); render();
  });
  if (recovering) {
    tabs.forEach(t=>t.hidden=true);
    q('#form-login').hidden=true; q('#form-signup').hidden=true; recovery.hidden=false;
    API.auth.passwordClient().then(c=>{
      c.auth.onAuthStateChange((event,session)=>{
        if(event==='PASSWORD_RECOVERY' && session) recovery.querySelector('button').disabled=false;
      });
      if(recoveryHash.has('error')) show('Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu lại.');
    }).catch(()=>show('Không kết nối được máy chủ.'));
    recovery.addEventListener('submit',async e=>{
      e.preventDefault();
      const password=q('#reset-pass').value;
      if(password.length<6 || password!==q('#reset-confirm').value) return show('Mật khẩu cần ít nhất 6 ký tự và phải khớp.');
      const button=recovery.querySelector('button'); if(button.disabled)return; button.disabled=true;
      try {
        const c=await API.auth.passwordClient();
        const {error}=await c.auth.updateUser({password}); if(error)throw error;
        await c.auth.signOut(); location.replace('login.html?stay=1&reset=success');
      } catch(e){show('Không cập nhật được mật khẩu. Hãy yêu cầu liên kết mới.');button.disabled=false;}
    });
    return;
  }
  if(params.get('reset')==='success') show('Đã đổi mật khẩu. Vui lòng đăng nhập lại.', 'ok');
  // Đã đăng nhập sẵn thì không cần ở lại trang này
  API.auth.getSession().then(s => { if (s && !params.has('stay')) return afterLogin(true); }).catch(() => show('Không tải được hồ sơ. Vui lòng đăng nhập lại.'));
})();
