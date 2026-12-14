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
  if (policy) {
    const sections = [
      ['nhom','Mua chung'],['xu','Xu WeBuy'],['vanchuyen','Vận chuyển'],
      ['voucher','Voucher'],['thanhtoan','Thanh toán'],['danhgia','Đánh giá sản phẩm'],
      ['seller','Người bán'],['dulieu','Quyền riêng tư'],['lienhe','Liên hệ và hỗ trợ']
    ];
    const toggle = document.createElement('button');
    toggle.type='button';
    toggle.className='policy-toggle';
    toggle.setAttribute('aria-label','Danh mục chính sách');
    toggle.setAttribute('aria-expanded','false');
    toggle.setAttribute('aria-controls','policy-links');
    toggle.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 6 5 5 5-5"/></svg>';
    const panel = document.createElement('nav');
    panel.id='policy-links';
    panel.setAttribute('aria-label','Danh mục chính sách');
    panel.hidden=true;
    panel.innerHTML=sections.map(([id,label])=>`<a href="policy.html#${id}">${label}</a>`).join('');
    policy.after(toggle);
    document.body.append(panel);
    function show(open) {
      toggle.setAttribute('aria-expanded',String(open));
      panel.hidden=!open;
      if (!open) return;
      const box=policy.getBoundingClientRect();
      panel.style.left=Math.max(10,Math.min(box.left-12,innerWidth-panel.offsetWidth-10))+'px';
      panel.style.top=box.bottom+'px';
      panel.style.maxHeight=Math.max(90,innerHeight-box.bottom-12)+'px';
    }
    toggle.onclick=()=>{
      show(panel.hidden);
      if (!panel.hidden) panel.firstElementChild.focus({preventScroll:true});
    };
    panel.addEventListener('keydown',e=>{
      if (e.key==='Tab' && e.shiftKey && e.target===panel.firstElementChild) {
        e.preventDefault(); show(false); toggle.focus();
      } else if (e.key==='Tab' && !e.shiftKey && e.target===panel.lastElementChild) {
        e.preventDefault(); show(false); (toggle.nextElementSibling || toggle).focus();
      }
    });
    panel.onclick=()=>show(false);
    document.addEventListener('click',e=>{if (!toggle.contains(e.target) && !panel.contains(e.target)) show(false);});
    document.addEventListener('focusin',e=>{if (!toggle.contains(e.target) && !panel.contains(e.target)) show(false);});
    document.addEventListener('keydown',e=>{
      if (e.key==='Escape' && !panel.hidden) { show(false); toggle.focus(); }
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
