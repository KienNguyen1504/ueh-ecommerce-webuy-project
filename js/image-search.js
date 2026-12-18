/* Tìm sản phẩm bằng hình ảnh.
 * - Chế độ Supabase (P2-07): ảnh thu nhỏ gửi tới Edge Function "image-search" (Gemini), không lưu lại.
 * - Dự phòng / bản mock: so ảnh với đặc trưng ảnh sản phẩm (js/image-features.js) bằng histogram màu
 *   vùng vật thể + lưới sáng 8x8, chỉ xử lý trong trình duyệt. */
(() => {
  'use strict';
  const products=window.WEBUY_PRODUCTS||[], FEAT=window.WEBUY_IMAGE_FEATURES||{};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=n=>new Intl.NumberFormat('vi-VN').format(Number(n)||0)+'đ';
  document.querySelectorAll('.header-search').forEach(form=>{
    if(form.querySelector('[data-image-search-open]'))return;
    const button=document.createElement('button');button.type='button';button.className='header-image-search';button.dataset.imageSearchOpen='';button.setAttribute('aria-label','Tìm kiếm bằng hình ảnh');button.title='Tìm bằng hình ảnh';button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"></path><circle cx="12" cy="13" r="3.5"></circle></svg>';
    const submit=form.querySelector('button[type="submit"]');form.insertBefore(button,submit||null);
  });
  const root=document.createElement('div');root.id='image-search-root';root.innerHTML=`<div class="image-search-backdrop" hidden><section class="image-search-dialog" role="dialog" aria-modal="true" aria-labelledby="image-search-title"><button type="button" class="image-search-close" aria-label="Đóng">×</button><h2 id="image-search-title">Tìm sản phẩm bằng hình ảnh</h2><p>Chọn ảnh JPG, PNG hoặc WebP. WeBuy sẽ tự tìm các sản phẩm giống nhất. Ảnh chỉ được xử lý trong trình duyệt, không tải lên máy chủ.</p><label class="image-dropzone" for="image-search-file"><span>＋</span><b>Chọn ảnh từ thiết bị</b><small>JPG · PNG · WebP, tối đa 8 MB</small><input id="image-search-file" type="file" accept="image/jpeg,image/png,image/webp"></label><div class="image-preview-wrap" hidden><img id="image-search-preview" alt="Ảnh bạn đã chọn"><span id="image-search-filename"></span></div><p id="image-search-error" class="image-search-error" hidden></p><button class="btn btn-primary image-search-submit" type="button" disabled>Tìm sản phẩm tương tự</button><div id="image-search-results" class="image-search-results" aria-live="polite"></div></section></div>`;document.body.append(root);
  const backdrop=root.querySelector('.image-search-backdrop'),file=root.querySelector('#image-search-file'),preview=root.querySelector('.image-preview-wrap'),previewImg=root.querySelector('#image-search-preview'),submit=root.querySelector('.image-search-submit'),error=root.querySelector('#image-search-error'),box=root.querySelector('#image-search-results');let objectUrl='';

  /* Đặc trưng giống hệt script tạo sẵn: ảnh 64x64, trọng số theo khoảng cách tới màu nền (trung vị viền). */
  function features(img){
    const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,64,64);
    const d=x.getImageData(0,0,64,64).data,N=64*64,border=[[],[],[]];
    for(let i=0;i<64;i++)for(const [px,py] of [[i,0],[i,63],[0,i],[63,i]]){const k=(py*64+px)*4;for(let ch=0;ch<3;ch++)border[ch].push(d[k+ch]);}
    const bg=border.map(a=>{a.sort((m,n)=>m-n);return (a[a.length/2-1]+a[a.length/2])/2;});
    const h=new Float64Array(64),gray=new Float64Array(N);let hs=0;
    for(let i=0;i<N;i++){const r=d[i*4],g=d[i*4+1],b=d[i*4+2];const w=Math.min(1,Math.hypot(r-bg[0],g-bg[1],b-bg[2])/60)+.05;const bin=(r>>6)*16+(g>>6)*4+(b>>6);h[bin]+=w;hs+=w;gray[i]=Math.min(255,(r+g+b)/3*w);}
    for(let i=0;i<64;i++)h[i]/=hs;
    const gr=[];for(let by=0;by<8;by++)for(let bx=0;bx<8;bx++){let s=0;for(let yy=0;yy<8;yy++)for(let xx=0;xx<8;xx++)s+=gray[(by*8+yy)*64+bx*8+xx];gr.push(s/64);}
    const mean=gr.reduce((a,b)=>a+b,0)/64,sd=Math.sqrt(gr.reduce((a,b)=>a+(b-mean)**2,0)/64)+1e-6;
    return {h:[...h],g:gr.map(v=>(v-mean)/sd)};
  }
  function score(a,b){
    let inter=0;for(let i=0;i<64;i++)inter+=Math.min(a.h[i],b.h[i]);
    let corr=0;for(let i=0;i<64;i++)corr+=a.g[i]*b.g[i];corr/=64;
    return .40*inter+.60*(Math.max(-1,Math.min(1,corr))+1)/2;
  }
  const loadImg=src=>new Promise((ok,no)=>{const i=new Image();const t=setTimeout(()=>no(new Error('Image timeout')),1200);i.onload=()=>{clearTimeout(t);ok(i);};i.onerror=()=>{clearTimeout(t);no(new Error('Image unavailable'));};i.src=src;});
  async function featureOf(p){
    if(FEAT[p.id])return FEAT[p.id];
    try{return features(await loadImg(p.image));}catch{return null;} // ảnh sản phẩm người bán (nếu đọc được)
  }

  function open(){backdrop.hidden=false;box.innerHTML='';error.hidden=true;
    const note=root.querySelector('.image-search-dialog>p');if(note&&api()&&!aiOff)note.textContent='Chọn ảnh JPG, PNG hoặc WebP. AI của WeBuy (Gemini) nhận diện món đồ và tìm sản phẩm giống nhất. Ảnh được thu nhỏ trước khi gửi và không được lưu lại.';}
  document.addEventListener('click',e=>{if(e.target.closest('[data-image-search-open]'))open();});
  function closeDialog(){backdrop.hidden=true;if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl='';previewImg.removeAttribute('src');preview.hidden=true;file.value='';submit.disabled=true;}
  root.querySelector('.image-search-close').addEventListener('click',closeDialog);
  file.addEventListener('change',()=>{error.hidden=true;
    if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl='';preview.hidden=true;previewImg.removeAttribute('src');box.replaceChildren();
    const f=file.files?.[0];if(!f){submit.disabled=true;return;}
    if(!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>8*1024*1024){error.textContent='File không hợp lệ. Chỉ nhận JPG, PNG, WebP tối đa 8 MB.';error.hidden=false;file.value='';submit.disabled=true;return;}
    objectUrl=URL.createObjectURL(f);previewImg.src=objectUrl;root.querySelector('#image-search-filename').textContent=f.name;preview.hidden=false;submit.disabled=false;
    previewImg.decode?.().then(()=>submit.click()).catch(()=>{}); // chọn ảnh xong tự tìm luôn
  });
  /* P2-07: chế độ Supabase gửi ảnh (đã thu nhỏ) tới Edge Function image-search (Gemini). Lỗi/chưa deploy -> so ảnh tại chỗ. */
  const api=()=>window.WeBuyAPI&&window.WeBuyAPI.mode==='supabase'&&!window.WeBuyLan&&window.WeBuyAPI.assistant?.imageSearch?window.WeBuyAPI:null;
  let aiOff=false;
  function shrink(img,max=384){
    const k=Math.min(1,max/Math.max(img.naturalWidth||img.width,img.naturalHeight||img.height));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round((img.naturalWidth||img.width)*k));c.height=Math.max(1,Math.round((img.naturalHeight||img.height)*k));
    const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);
    return c.toDataURL('image/jpeg',.72).split(',')[1];
  }
  const card=(p,pct,reason)=>`<a class="image-match-card" href="product-detail.html?id=${encodeURIComponent(p.id)}"><img src="${esc(p.image)}" alt="${esc(p.name)}"><span><b>${esc(p.name)}</b><small>${esc(p.category)} · ${money(p.group)}</small><em>Độ giống ${pct}%${reason?' · '+esc(reason):''}</em></span><strong>→</strong></a>`;
  async function exactMatch(){
    const q=features(previewImg);
    const ranked=(await Promise.all(products.map(async p=>{const f=await featureOf(p);return f?{p,s:score(q,f)}:null;}))).filter(Boolean).sort((a,b)=>b.s-a.s);
    const best=ranked[0];
    if(!best || best.s<.985 || (ranked[1] && best.s-ranked[1].s<.015))return null;
    return '<div class="image-search-result-heading"><b>1 sản phẩm khớp ảnh</b></div>'+card(best.p,Math.min(100,Math.round(best.s*100)),'Khớp ảnh trong danh mục');
  }
  async function searchLocal(){
    return '<p>Chưa xác định được sản phẩm đủ chính xác. Hãy thử ảnh rõ hơn hoặc tìm theo tên sản phẩm.</p>';
  }
  /* Nhớ kết quả AI theo ảnh trong phiên: chọn lại cùng ảnh là ra ngay, không gọi API */
  const AI_CACHE=new Map();
  const hashOf=async s=>{try{const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(b)].slice(0,12).map(x=>x.toString(16).padStart(2,'0')).join('');}catch{return s.length+':'+s.slice(-64);}};
  async function searchAI(){
    const image=shrink(previewImg),key=await hashOf(image);
    let res=AI_CACHE.get(key);
    if(!res){res=await api().assistant.imageSearch(image,'image/jpeg');AI_CACHE.set(key,res);if(AI_CACHE.size>20)AI_CACHE.delete(AI_CACHE.keys().next().value);}
    /* 80+ = gần như cùng món; 50-79 = cùng loại khác màu/kiểu (VD balo đen khi shop chỉ có balo kem) vẫn hiện để người dùng chọn */
    const matches=(res.matches||[]).filter(m=>Number(m.score)>=50).sort((a,b)=>b.score-a.score);
    const exact=matches[0]?.score>=80;
    const list=(matches[0]?.score>=95?matches.slice(0,1):matches).map(m=>({p:products.find(x=>String(x.id)===String(m.id))||m,m}));
    return `<div class="image-search-result-heading"><b>${!list.length?'Chưa thấy sản phẩm phù hợp':exact?list.length+' sản phẩm phù hợp':'Chưa có món giống hệt, đây là '+list.length+' sản phẩm cùng loại'}</b></div>`
      +(res.description?`<p class="image-search-ai-note">AI nhận ra: ${esc(res.description)}</p>`:'')
      +(list.length?list.map(({p,m})=>card(p,m.score,m.reason)).join(''):'<p>WeBuy chưa có sản phẩm giống ảnh này. Hãy thử ảnh rõ món đồ hơn.</p>');
  }
  submit.addEventListener('click',async()=>{
    if(!file.files?.[0]||!previewImg.src){error.textContent='Chọn một ảnh trước khi tìm kiếm.';error.hidden=false;return;}
    submit.disabled=true;box.innerHTML='<p class="image-search-loading">Đang phân tích ảnh…</p>';error.hidden=true;
    try{
      await previewImg.decode?.();
      /* So ảnh tại chỗ trước (tức thì, miễn phí). Nếu sau 250ms chưa khớp thì gửi AI luôn, chạy song song,
       * không phải đợi so ảnh của người bán xong mới gọi AI như trước. */
      const useAI=api()&&!aiOff;
      const local=exactMatch().catch(()=>null);
      let html=await Promise.race([local,new Promise(r=>setTimeout(()=>r(undefined),250))]);
      let timer,aiTask=null;
      if(html===undefined||html===null){
        aiTask=useAI?Promise.race([searchAI(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('AI timeout')),20000);})]).finally(()=>clearTimeout(timer)):null;
        aiTask?.catch(()=>{});
        if(html===undefined)html=await local;
      }
      if(html===null&&aiTask){
        try{html=await aiTask;}
        catch(e){
          if(e&&(e.status===429||e.status===400)){error.textContent=e.message;error.hidden=false;}
          else { error.textContent=e?.message==='AI timeout'?'AI phản hồi quá thời gian chờ. Bạn thử lại nhé.':'Không kết nối được dịch vụ tìm ảnh. Bạn thử lại nhé.';error.hidden=false; }
        }
      }
      if(html===null&&error.hidden)html=await searchLocal();
      if(html!==null){box.innerHTML=html;box.querySelectorAll('img').forEach(img=>img.addEventListener('error',()=>img.removeAttribute('src')));}
      else box.replaceChildren();
    }catch{error.textContent='Không đọc được ảnh này. Hãy thử ảnh khác.';error.hidden=false;box.replaceChildren();}
    submit.disabled=false;
  });
  backdrop.addEventListener('click',e=>{if(e.target===backdrop)closeDialog();});
})();
