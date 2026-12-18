/* Shared navigation links for new frontend areas. */
(() => {
  'use strict';
  const nav=document.querySelector('.primary-nav');
  if(nav){
    const links=[['seller-center.html','Kênh người bán','seller'],['groups.html','Nhóm mua','groups'],['reverse-bidding.html','Đấu giá ngược','bidding']];
    links.forEach(([href,label,key])=>{if(!nav.querySelector(`a[href="${href}"]`)){const a=document.createElement('a');a.className='nav-item';a.href=href;a.dataset.featureNav=key;a.textContent=label;nav.append(a);}});
    const file=location.pathname.split('/').pop();
    if(file==='groups.html'||file==='reverse-bidding.html'){nav.querySelectorAll('.nav-item').forEach(a=>a.classList.remove('is-active'));const active=nav.querySelector(`a[href="${file}"]`);active?.classList.add('is-active');active?.setAttribute('aria-current','page');}
  }

  const policy = nav?.querySelector('a[href="policy.html"]');
  // Preserve the existing wishlist counter on pages where wishlist.js runs.
  const actions = document.querySelector('.site-header .header-actions');
  const cart = actions?.querySelector('.header-cart');
  if (cart && !document.body.classList.contains('home')) {
    const anchor = actions.querySelector('.notice-bell') || cart;
    let heart = actions.querySelector('.header-wish');
    if (!heart) {
      heart = document.createElement('a');
      heart.href = 'profile.html#yeu-thich';
      heart.className = 'header-wish';
      heart.setAttribute('aria-label', 'Yêu thích của tôi');
      heart.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 20.3s-7.4-4.4-9.2-9.1C1.5 7.7 3.7 4.6 7 4.6c2 0 3.6 1.1 5 2.9 1.4-1.8 3-2.9 5-2.9 3.3 0 5.5 3.1 4.2 6.6-1.8 4.7-9.2 9.1-9.2 9.1z"/></svg><span data-wish-count class="wish-counter" hidden></span>';
    }
    actions.insertBefore(heart, actions.querySelector('.wbr-chip') || anchor);
  }
  if (policy) {
    policy.textContent = 'Hỏi đáp - Chính sách';
    const sections = [
      ['hoi-dap','Hỏi đáp WeBuy'],['nhom','Mua chung'],['xu','Xu WeBuy'],['vanchuyen','Vận chuyển'],
      ['voucher','Voucher'],['thanhtoan','Thanh toán'],['danhgia','Đánh giá sản phẩm'],
      ['seller','Người bán'],['dulieu','Quyền riêng tư'],['lienhe','Liên hệ và hỗ trợ']
    ];
    const panel = document.createElement('nav');
    panel.id='policy-links';
    panel.setAttribute('aria-label','Danh mục chính sách');
    panel.hidden=true;
    panel.innerHTML=sections.map(([id,label])=>`<a href="policy.html#${id}">${label}</a>`).join('');
    policy.setAttribute('aria-haspopup','true');
    policy.setAttribute('aria-expanded','false');
    policy.setAttribute('aria-controls','policy-links');
    document.body.append(panel);
    let timer=0;
    function show(open) {
      clearTimeout(timer);
      policy.setAttribute('aria-expanded',String(open));
      panel.hidden=!open;
      if (!open) return;
      const box=policy.getBoundingClientRect();
      panel.style.left=Math.max(10,Math.min(box.left-12,innerWidth-panel.offsetWidth-10))+'px';
      panel.style.top=box.bottom+'px';
      panel.style.maxHeight=Math.max(90,innerHeight-box.bottom-12)+'px';
    }
    const hideSoon=()=>{clearTimeout(timer);timer=setTimeout(()=>show(false),180);};
    // Rê chuột vào chữ "Chính sách" là hiện danh sách, rời ra thì ẩn.
    for (const el of [policy,panel]) {
      el.addEventListener('pointerenter',e=>{if (e.pointerType!=='touch') show(true);});
      el.addEventListener('pointerleave',e=>{if (e.pointerType!=='touch') hideSoon();});
    }
    policy.addEventListener('focus',()=>show(true));
    policy.addEventListener('keydown',e=>{
      if (e.key==='ArrowDown') { e.preventDefault(); show(true); panel.firstElementChild.focus({preventScroll:true}); }
    });
    panel.addEventListener('keydown',e=>{
      if (e.key==='Tab' && e.shiftKey && e.target===panel.firstElementChild) {
        e.preventDefault(); policy.focus({preventScroll:true}); show(false);
      } else if (e.key==='Tab' && !e.shiftKey && e.target===panel.lastElementChild) {
        e.preventDefault(); show(false); (policy.nextElementSibling || policy).focus();
      }
    });
    panel.onclick=()=>show(false);
    document.addEventListener('click',e=>{if (!policy.contains(e.target) && !panel.contains(e.target)) show(false);});
    document.addEventListener('focusin',e=>{if (!policy.contains(e.target) && !panel.contains(e.target)) show(false);});
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !panel.hidden) { policy.focus({preventScroll:true}); show(false); }
    });
    for (const [host,event] of [[nav,'scroll'],[window,'resize'],[window,'scroll']])
      host.addEventListener(event,()=>{if (!panel.hidden) show(true);},{passive:true});
  }

  // Tính cả sản phẩm ngoài trang kết quả hiện tại.
  const api=window.WeBuyAPI;
  const catalog=document.getElementById('catalog-cat-grid');
  const home=document.getElementById('home-cat-grid');
  if ((catalog || home) && api?.mode==='supabase' && !window.WeBuyLan) {
    api.products.buyerCategories().then(rows=>{
      const counts=new Map(rows.map(row=>[row.name,Number(row.count)]));
      if (!rows.length || ![...counts.values()].every(Number.isFinite)) return;
      const total=[...counts.values()].reduce((a,b)=>a+b,0);
      function update() {
        document.querySelectorAll('[data-category-count],.cat-filter-count').forEach(el=>{
          const name=el.dataset.categoryCount || el.closest('button')?.querySelector('.cat-filter-name')?.textContent;
          const n=name==='Tất cả' ? total : counts.get(name);
          if (n!=null) el.textContent=n+' sản phẩm';
        });
      }
      update();
      home?.addEventListener('webuy:categories',update);
    }).catch(()=>{}); // Giữ số đếm của danh sách đã tải nếu truy vấn phụ lỗi.
  }
})();
