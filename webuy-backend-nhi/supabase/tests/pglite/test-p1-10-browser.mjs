// P1-10. See docs/P1-10.md for dependencies. Nothing is sent to real providers.
// Front-end -> local Edge handlers -> in-memory application DB, with separate sessions.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { access, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { boot, rpc } from './run.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const here=fileURLToPath(new URL('.',import.meta.url));
const project=fileURLToPath(new URL('../../../../',import.meta.url));
const db=await boot();
const sql=async (s,p=[]) => (await db.query(s,p)).rows;
const token=()=>randomBytes(32).toString('hex');
const anon=token(), key=token(), signatureKey=token(), members=new Map();
const fixture={status:'ready_to_pick',creates:[],events:[],errors:[]};
const sign=s=>createHmac('sha512',signatureKey).update(s).digest('hex');
const artifactDir=process.env.P110_SCREENSHOTS;
let origin, edge, runner, browser;

async function actor(name,role=name) {
  const email=name+'@p110.example.test';
  const [{id}]=await sql('insert into auth.users(email) values($1) returning id',[email]);
  await sql('update profiles set role=$1 where id=$2',[role,id]);
  const bearer=token();
  members.set(bearer,id);
  return {id,email,bearer};
}

// Minimal PostgREST transport. Run RPCs with the same grants as the application.
// No dynamic SQL identifiers or arbitrary table access through the HTTP server.
const argsByFn={
  shipping_quote:['p_region','p_subtotal'], dispatch_parcel:['p_user','p_items'],
  record_gateway_result:['p_payment_id','p_order_id','p_amount','p_event_id','p_status'],
  dispatch_candidates:['p_order'],claim_waybill:['p_order'],
  finish_waybill:['p_order','p_claim','p_tracking','p_fee','p_expected','p_error'],
  apply_ghn_status:['p_order_id','p_tracking','p_version','p_status','p_event_at']
};
async function asService(fn,body) {
  const params=Object.hasOwn(argsByFn,fn) && argsByFn[fn];
  assert.ok(params,'Unexpected private RPC '+fn);
  const vals=params.map(k=>body[k]??null);
  return db.transaction(async tx=>{
    await tx.exec('set local role service_role');
    return (await tx.query('select public.'+fn+'('+vals.map((_,i)=>'$'+(i+1)).join(',')+') as v',vals)).rows[0].v;
  });
}
function provider(name,body) {
  if (name==='create') {
    fixture.creates.push(body);
    return {order_code:'QA'+body.client_order_code,total_fee:52000};
  }
  if (name==='detail') {
    const job=fixture.creates.find(x=>'QA'+x.client_order_code===body.order_code);
    assert.ok(job);
    return {order_code:body.order_code,client_order_code:job.client_order_code,shop_id:123,
      status:fixture.status,updated_date:new Date().toISOString()};
  }
  const responses={
    province:[{ProvinceID:202,ProvinceName:'Hồ Chí Minh'}],
    district:[{DistrictID:1442,ProvinceID:202,DistrictName:'Quận 3'}],
    ward:[{WardCode:'00123',WardName:'Phường 1'},{WardCode:'00124',WardName:'Phường 2'}],
    'available-services':[{service_type_id:2,service_id:456}],
    fee:{total:body.to_ward_code==='00124'?27700:20900},
    leadtime:{leadtime:Math.floor(Date.now()/1000)+172800}
  };
  assert.ok(Object.hasOwn(responses,name),'Unknown GHN route '+name);
  return responses[name];
}
const server=createServer(async(req,res)=>{
  const reply=(obj,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(obj));};
  try {
    const url=new URL(req.url,origin), path=url.pathname;
    const auth=req.headers.authorization||'', bearer=auth.slice(7), user=members.get(bearer);
    const name=path.split('/').pop();
    let text='';
    for await(const chunk of req) text+=chunk;
    const body=text?JSON.parse(text):{};
    if (path.startsWith('/ghn/')) {
      if (name==='detail') {
        assert.equal(req.method,'GET');
        return reply({code:200,data:provider(name,{order_code:url.searchParams.get('order_code')})});
      }
      if (name==='detail-by-client-code') {
        assert.equal(req.method,'GET');
        const ref=url.searchParams.get('client_order_code');
        const job=fixture.creates.find(item=>item.client_order_code===ref);
        if (!job) return reply({code:400},400);
        return reply({code:200,data:{client_order_code:ref,shop_id:123,order_code:'QA'+ref,total_fee:52000,status:'ready_to_pick'}});
      }
      if (name==='create' && fixture.reject) return reply({code:400},400);
      const data=provider(name,body);
      if (name==='create' && fixture.loseResponse) return reply({code:503},503);
      return reply({code:200,data});
    }
    if (path.startsWith('/functions/v1/')) {
      if (name==='vnpay-gateway' && req.method==='GET' && fixture.dropCallback) {
        fixture.dropCallback=false;
        return reply({error:'timeout'},503);
      }
      const response=await fetch(edge+path+url.search,{method:req.method,
        headers:{Authorization:auth,'Content-Type':'application/json'},body:text||undefined});
      const data=await response.json();
      if(name==='vnpay-gateway' && req.method==='GET') fixture.events.push(data.RspCode);
      return reply(data,response.status);
    }
    if(!user && bearer!==key) return reply({},401);
    if(path==='/auth/v1/user') return reply({id:user});
    if(path.startsWith('/rest/v1/rpc/')) {
      if(bearer===key) return reply(await asService(name,body));
      if(!['quote_checkout','shipping_sync_target','create_payment','get_order'].includes(name)) return reply({},403);
      const r=await rpc(db,user,name,body);
      return reply(r.body,r.status);
    }
    if(bearer!==key) return reply({},403);
    if(path==='/rest/v1/orders') {
      return reply(await sql('select id,status,tracking_code from orders where id=$1',[url.searchParams.get('id').slice(3)]));
    }
    if(path==='/rest/v1/shipping_quotes') {
      if(req.method==='DELETE') { await sql('delete from shipping_quotes where expires_at<now()');return reply([]); }
      const [row]=await sql(`insert into shipping_quotes(parcel,user_id,item_ids,region_code,province_id,district_id,
        ward_code,subtotal,carrier,raw_fee,customer_fee,expected_delivery_at)
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
      [JSON.stringify(body.parcel),body.user_id,body.item_ids,body.region_code,body.province_id,body.district_id,
        body.ward_code,body.subtotal,body.carrier,body.raw_fee,body.customer_fee,body.expected_delivery_at]);
      return reply(row,201);
    }
    return reply({},404);
  } catch(e) { fixture.errors.push(e.message);console.error(e.message);reply({},500); }
});

async function start() {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin='http://127.0.0.1:'+server.address().port;
  const env={PATH:process.env.PATH,HOME:process.env.HOME,SUPABASE_URL:origin,SUPABASE_ANON_KEY:anon,
    SUPABASE_SERVICE_ROLE_KEY:key,GHN_TOKEN:token(),GHN_SHOP_ID:'123',VNP_TMN_CODE:'QA110',VNP_HASH_SECRET:signatureKey,
    VNP_RETURN_URL:origin+'/order-payment.html'};
  if(process.env.DENO_DIR) env.DENO_DIR=process.env.DENO_DIR;
  runner=spawn(process.env.DENO_BIN || 'deno',['run','--node-modules-dir=manual','--allow-env',
    '--allow-net=127.0.0.1','p1-10-edge.mjs'],{cwd:here,env,stdio:['ignore','pipe','inherit']});
  const [port]=await Promise.race([once(runner.stdout,'data'),once(runner,'exit').then(()=>{throw Error('Edge runner stopped');})]);
  assert.match(port.toString().trim(),/^\d+$/);
  edge='http://127.0.0.1:'+port.toString().trim();
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_BIN||undefined});
  if (artifactDir) await mkdir(artifactDir,{recursive:true});
}

async function view(user,mobile=false) {
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1340,height:900},
    locale:'vi-VN',timezoneId:'Asia/Ho_Chi_Minh',serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>fixture.errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.exposeFunction('p110Rpc',async (fn,args)=>{
    assert.match(fn,/^[a-z_]+$/);
    assert.ok(Object.keys(args).every(k=>/^p_[a-z_]+$/.test(k)));
    const {body,status}=await rpc(db,user.id,fn,args);
    return {data:status===200?body:null,error:status===200?null:body,status};
  });
  await page.addInitScript(({id,email,bearer,origin})=>{
    if(location.origin!==origin) return;
    localStorage.setItem('webuy_api_mode','supabase');
    localStorage.setItem('webuy_demo_v2_location',JSON.stringify({code:'hcm',name:'TP.HCM'}));
    window.supabase={createClient:()=>({
      auth:{getSession:async()=>({data:{session:{user:{id,email}}}}),onAuthStateChange(){}},
      rpc:(name,args)=>window.p110Rpc(name,args||{}),
      functions:{invoke:async(name,{body})=>{
        const r=await fetch(origin+'/functions/v1/'+name,{method:'POST',headers:{
          Authorization:'Bearer '+bearer,'Content-Type':'application/json'},body:JSON.stringify(body)});
        return r.ok?{data:await r.json()}:{error:{context:r}};
      }}
    })};
  },{...user,origin});
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='sandbox.vnpaytest.vn') {
      // Validate the outbound signed quote, then emulate the hosted return only.
      const params=url.searchParams;
      assert.equal(params.get('vnp_SecureHash'),sign(url.search.slice(1).split('&vnp_SecureHash=')[0]));
      assert.equal(Number(params.get('vnp_Amount')),fixture.total*100);
      const query=new URLSearchParams({vnp_Amount:params.get('vnp_Amount'),vnp_ResponseCode:'00',
        vnp_TmnCode:'QA110',vnp_TransactionNo:'110',vnp_TransactionStatus:'00',vnp_TxnRef:params.get('vnp_TxnRef')}).toString();
      const back=origin+'/order-payment.html?'+query+'&vnp_SecureHash='+sign(query);
      return route.fulfill({contentType:'text/html',body:'<script>location.replace('+JSON.stringify(back)+')</script>'});
    }
    if(url.origin!==origin) return route.abort();
    if(url.pathname.startsWith('/functions/v1/')) return route.continue();
    if(url.pathname==='/js/api-config.js') return route.fulfill({contentType:'text/javascript',
      body:'window.WEBUY_API_CONFIG='+JSON.stringify({mode:'supabase',supabaseUrl:origin,supabaseKey:anon})});
    const rel=url.pathname.slice(1);
    if(!/^[a-zA-Z0-9_./-]+\.(html|js|css|webp|svg|png|jpg|woff2)$/.test(rel) || rel.includes('..')) return route.abort();
    const path=join(project,rel);
    try { await access(path); } catch {return route.fulfill({status:404,body:''});}
    return route.fulfill({path});
  });
  return page;
}

const go=(page,url)=>page.goto(origin+'/'+url,{waitUntil:'domcontentloaded'});
const money=n=>n.toLocaleString('vi-VN')+'đ';
const fits=async (page,name)=>{
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow '+name);
};
const record=async (page,section,name)=>{
  await fits(page,name);
  if(artifactDir) await page.locator(section).screenshot({path:join(artifactDir,name+'.png')});
};
async function checkHeader(page) {
  const avatar=page.locator('.wb-topbar .header-avatar[aria-haspopup=menu]');
  await avatar.waitFor();
  for(const width of [320,360,390,540,541,768,1280]) {
    await page.setViewportSize({width,height:844});
    await fits(page,'header '+width);
    await avatar.click();
    const menu=page.locator('.wb-topbar .wb-account-menu');
    await menu.waitFor();
    const box=await menu.boundingBox();
    assert.ok(box.x>=0 && box.x+box.width<=width+1,'account menu '+width);
    await avatar.click();
    await menu.waitFor({state:'hidden'});
  }
  await page.setViewportSize({width:390,height:844});
}
async function journey({product,subtotal,fee,via}) {
  const user=await actor('buyer'+product,'buyer');
  const b=await view(user,true);
  const add=await rpc(db,user.id,'add_to_cart',{p_product_id:product,p_kind:'retail',p_quantity:1});
  assert.equal(add.status,200);
  const total=fixture.total=subtotal+fee;
  const startCount=fixture.creates.length;
  fixture.status='ready_to_pick';
  await go(b,'checkout.html');
  const submit=b.locator('#checkout-form button[type=submit]');
  await b.locator('#ghn-province').selectOption('202');
  await b.locator('#ghn-district').selectOption('1442');
  const ward=b.locator('#ghn-ward');
  await ward.selectOption('00124');
  await b.locator('#checkout-quote').getByText(/27\.700/).first().waitFor();
  await ward.selectOption('');
  assert.equal(await submit.isDisabled(),true);
  await ward.selectOption('00123');
  await b.locator('#checkout-quote').getByText(/20\.900/).first().waitFor();
  assert.equal(await b.locator('#checkout-quote .checkout-total strong').innerText(),money(total));
  assert.ok((await b.locator('#delivery-info').innerText()).includes(money(total)));
  await b.fill('#checkout-name','Khách kiểm thử');
  await b.fill('#checkout-phone','0900000000');
  await b.fill('#checkout-address','12 Đường thử nghiệm');
  await record(b,'#checkout-quote',product+'-quote');
  await submit.click();
  const pay=b.locator('[data-outcome=vnpay]');
  await pay.waitFor();
  assert.ok((await pay.innerText()).includes(money(total)));
  const [pending]=await sql('select * from orders where user_id=$1',[user.id]);
  const id=pending.id,code='QA'+id;
  assert.equal(pending.status,'PENDING');
  assert.equal(fixture.creates.length,startCount);
  const expected=[20900,20900-fee,fee,total];
  const amounts=o=>[o.raw_shipping_fee,o.shipping_discount,o.shipping_fee,o.total];
  assert.deepEqual(amounts(pending),expected);
  assert.equal(pending.shipping.address,'12 Đường thử nghiệm, Phường 1, Quận 3, Hồ Chí Minh');
  assert.equal(pending.shipping.wardCode,'00123');
  fixture.dropCallback=via==='seller-admin';
  fixture.reject=via==='seller-admin';
  fixture.loseResponse=via==='ghn';
  await pay.click();
  if (via==='seller-admin') {
    await b.getByText('Kiểm tra lại trạng thái',{exact:true}).click();
  }
  await b.locator('.wb-status-PAID_DEMO').waitFor();
  assert.equal(fixture.events.at(-1),'00');
  if (fixture.reject) {
    const retry=b.locator('[data-action=shipment]');
    assert.equal(fixture.creates.length,startCount);
    assert.equal(fixture.events.length,startCount+1);
    assert.equal(await b.locator('[data-action=pay]').count(),0);
    const order=await rpc(db,user.id,'get_order',{p_order_id:id});
    assert.equal(await b.evaluate(o=>window.WeBuyShipping.next(o).length,order.body),0);
    await retry.click();
    await b.locator('#pay-message').filter({hasText:'GHN từ chối'}).waitFor();
    const [failed]=await sql('select attempts,last_error from shipments where order_id=$1',[id]);
    assert.deepEqual(failed,{attempts:2,last_error:'GHN_REJECTED'});
    fixture.reject=false;
    await retry.click();
    await b.locator('.wb-sum').getByText(code,{exact:true}).waitFor();
    assert.equal(await retry.count(),0);
    assert.equal(fixture.events.length,startCount+1);
    console.log('PASS retry after GHN rejection, no second payment');
  } else {
    fixture.loseResponse=false;
    await b.locator('.wb-sum').getByText(code,{exact:true}).waitFor();
    console.log('PASS recovered missing GHN response by client_order_code');
  }
  assert.equal(fixture.creates.length,startCount+1);
  const parcel=fixture.creates.at(-1);
  assert.deepEqual([parcel.client_order_code,parcel.to_ward_code,parcel.cod_amount],[id,'00123',0]);
  const profile=await view(user,true), list=await view(user,true);
  await Promise.all([go(profile,'profile.html'),go(list,'order-payment.html')]);
  const card=profile.locator('#wb-account-orders');
  const allOrders=list.locator('#pay-root .wb-order-list');
  const detail=b.locator('.wb-sum');
  async function expectRoute(page,stage) {
    const route=page.locator(`[data-route-order="${id}"][data-route-state="${stage}"]`).first();
    try {
      await route.waitFor({timeout:30000});
    } catch (error) {
      console.error('Missing timeline',new URL(page.url()).pathname,stage,fixture.errors,
        await page.locator('[data-route-order]').evaluateAll(nodes=>nodes.map(n=>[n.dataset.routeState,n.offsetHeight])),
        await page.locator('.wb-error').allTextContents());
      throw error;
    }
    const current=route.locator('[aria-current="step"] .route-label');
    assert.equal(await current.textContent(),{WAITING_PICKUP:'Chờ lấy hàng',SHIPPING:'Đang vận chuyển',DELIVERED:'Đã giao hàng'}[stage]);
    assert.equal(await route.locator('.is-done').count(),{WAITING_PICKUP:2,SHIPPING:3,DELIVERED:5}[stage]);
    await fits(page,stage);
    return route;
  }
  async function observe(stage,label) {
    await Promise.all([b,list,profile].map(page=>expectRoute(page,stage)));
    for (const box of [card,detail,allOrders]) {
      const tag=box.locator('[data-delivery-state="'+stage+'"] .delivery-tag');
      await tag.waitFor({timeout:22000});
      assert.equal(await tag.innerText(),label);
      assert.ok((await box.innerText()).includes(code));
      assert.ok((await box.innerText()).includes(money(total)));
    }
    await fits(b,'detail '+stage);
    await fits(list,'list '+stage);
    const [stored]=await sql('select * from orders where id=$1',[id]);
    assert.deepEqual(amounts(stored),expected);
    assert.deepEqual([stored.status,stored.fulfillment_status,stored.tracking_code,stored.carrier_shipping_fee],
      ['PAID_DEMO',stage,code,52000]);
    assert.equal(await detail.locator('.wb-sum-row').filter({hasText:fee?'Phí vận chuyển':'Phí vận chuyển phải trả'}).locator('strong').innerText(),money(fee));
    if(!fee) assert.match(await detail.innerText(),/Hỗ trợ vận chuyển\s*−20\.900/);
    await record(profile,'#my-account-orders',product+'-'+stage);
    console.log('PASS',via,stage,'fee',fee,'total',total);
  }
  await observe('WAITING_PICKUP','Chờ lấy hàng');
  if (via==='seller-admin') {
    const s=await view(shop),a=await view(admin);
    await go(s,'seller-center.html');
    await s.locator('[data-sc-view=orders]').click();
    await go(a,'admin.html#shipping');
    await a.locator('[data-reset-filter]').click();
    await Promise.all([s,a].map(page=>expectRoute(page,'WAITING_PICKUP')));
    await s.locator('[data-sc-ship="'+id+'"][data-next=SHIPPING]').click();
    // Keep all three sessions open. No navigation, manual refresh or GHN sync.
    await Promise.all([observe('SHIPPING','Đang giao'),expectRoute(s,'SHIPPING'),expectRoute(a,'SHIPPING')]);
    await record(s,'.sc-order-card','route-seller');
    await record(b,'.route-full','route-mobile');
    await b.setViewportSize({width:1340,height:900});
    await record(b,'.route-full','route-buyer');
    await b.setViewportSize({width:390,height:844});
    const row=a.locator('[data-shipping-id="'+id+'"]');
    await row.waitFor();
    assert.ok((await row.innerText()).includes(code));
    assert.match(await row.innerText(),/52\.000/);
    await record(a,'.ship-panel',product+'-operations');
    await row.locator('[data-next=DELIVERED]').click();
    await Promise.all([observe('DELIVERED','Đã giao'),expectRoute(s,'DELIVERED'),expectRoute(a,'DELIVERED')]);
    console.log('PASS Buyer, Seller and Admin timelines agreed without reloading');
    await a.context().close(); await s.context().close();
  } else {
    fixture.status='transporting';
    await card.locator('[data-sync-ghn]').click();
    await observe('SHIPPING','Đang giao');
    fixture.status='delivered';
    await detail.locator('[data-sync-ghn]').click();
  }
  if (via!=='seller-admin') await observe('DELIVERED','Đã giao');
  await b.reload({waitUntil:'domcontentloaded'});
  await detail.locator('[data-delivery-state=DELIVERED]').waitFor();
  assert.equal(fixture.creates.length,startCount+1);
  assert.equal(await detail.locator('[data-sync-ghn]').count(),0);
  assert.ok((await detail.innerText()).includes(money(total)));
  assert.ok((await detail.innerText()).includes(code));
  await checkHeader(b);
  await checkHeader(list);
  await record(b,'.wb-sum',product+'-receipt');
  await b.context().close();await profile.context().close();await list.context().close();
}
async function groupPayment() {
  const user=await actor('buyer-group','buyer');
  const b=await view(user,true);
  const created=await rpc(db,user.id,'create_buying_group',{
    p_product_id:'16',p_region_code:'hcm',p_duration_hours:24,p_request_key:randomUUID()
  });
  assert.equal(created.status,200);
  const group=created.body.group.id;
  const paidCount=async()=> (await rpc(db,user.id,'get_buying_group',{p_group_id:group})).body.group.confirmedCount;
  assert.equal(await paidCount(),0);
  await go(b,'product-detail.html?id=16&group='+group);
  await b.locator('#detail-group-min').getByText(/Thanh toán để nhận suất/).waitFor();
  await b.locator('#join-group-btn').click();
  await b.locator('.page-title-row p').getByText(/Bạn nhận suất khi thanh toán thành công/).waitFor();
  await record(b,'.page-title-row','group-checkout');
  await b.locator('#ghn-province').selectOption('202');
  await b.locator('#ghn-district').selectOption('1442');
  await b.locator('#ghn-ward').selectOption('00123');
  fixture.total=389000;
  await b.locator('#checkout-quote .checkout-total strong').getByText(/389\.000/).waitFor();
  await b.fill('#checkout-name','Khách kiểm thử');
  await b.fill('#checkout-phone','0900000000');
  await b.fill('#checkout-address','12 Đường thử nghiệm');
  await b.locator('#checkout-form button[type=submit]').click();
  const pay=b.locator('[data-outcome=vnpay]');
  await pay.waitFor();
  assert.equal(await paidCount(),0);
  const before=fixture.creates.length;
  await pay.click();
  await b.locator('.wb-status-PAID_DEMO').waitFor();
  assert.equal(await paidCount(),1);
  assert.equal(await b.locator('[data-action=shipment]').count(),0);
  assert.equal(fixture.creates.length,before);
  await record(b,'.paid-hero','group-paid');
  const cancel=b.locator('[data-action=cancel]');
  await cancel.waitFor();
  await cancel.click();
  await b.locator('.wb-status-CANCELLED').waitFor();
  await b.locator('.wb-alert-ok').getByText(/Đã hoàn 389\.000/).waitFor();
  assert.equal(await paidCount(),0);
  await record(b,'.wb-alert-ok:not(#pay-message)','group-refund');
  await b.context().close();
  console.log('PASS group paid slots 0 -> 1 -> 0, no dispatch, refunded 389000');
}

const shop=await actor('seller'),admin=await actor('admin');
try {
  await sql("update stores set owner_id=$1 where id=(select store_id from products where id='2')",[shop.id]);
  await sql("insert into payment_provider_secrets values ('webuy_sandbox',$1)",[token()]);
  await start();
  await journey({product:'2',subtotal:189000,fee:20900,via:'seller-admin'});
  await journey({product:'1',subtotal:299000,fee:0,via:'ghn'});
  // Verify role routing against the same isolated database as the checkout.
  const buyerPage=await view(await actor('buyer'));
  await go(buyerPage,'admin.html');
  await buyerPage.locator('.admin-access').waitFor({timeout:6000});
  assert.equal(await buyerPage.locator('.admin-kpi').count(),0);
  await buyerPage.context().close();
  const consolePage=await view(admin);
  await go(consolePage,'login.html');
  await consolePage.locator('.dashboard-metrics').waitFor({timeout:8000});
  assert.equal(await consolePage.locator('.site-header,.site-footer,.header-cart').count(),0);
  assert.equal(await consolePage.locator('#console-menu [data-admin-tab="logs"],#console-menu [data-admin-tab="settings"]').count(),0);
  for(const width of [1440,375]) {
    await consolePage.setViewportSize({width,height:920});
    await record(consolePage,'body','admin-'+width);
    for (const tab of ['groups','users','sellers','orders','products','payments','coins','analytics','dashboard']) {
      if(width===375) await consolePage.locator('#toggle-nav').click();
      await consolePage.locator('#console-menu [data-admin-tab="'+tab+'"]').click();
      await consolePage.locator('#admin-root > :not([role=status])').first().waitFor({timeout:8000});
      assert.equal(await consolePage.locator('#admin-root [role=alert]').count(),0,tab);
      await fits(consolePage,tab);
    }
  }
  await consolePage.context().close();
  await groupPayment();
  assert.deepEqual(fixture.events,['00','00','00']);
  assert.deepEqual(fixture.errors,[]);
  console.log('PASS P1-10 browser: two retail checkouts, one group payment, dispatch, receipt reload and group refund');
} finally {
  await browser?.close();
  runner?.kill();
  server.close();
  await db.close();
}
