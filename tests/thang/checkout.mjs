// Run from repository root after installing jsdom as described in README.md.
import {JSDOM} from 'jsdom';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = f => readFileSync(f, 'utf8');
const w = new JSDOM(read('checkout.html'), {
  url:'https://example.test/checkout.html', runScripts:'outside-only'
}).window;
const $ = id => w.document.getElementById(id);
const tick = () => new Promise(resolve => setTimeout(resolve, 30));
let balance = 0, stale = false, calls = 0, delay;
let channel, offline = false;
const listeners = [], orders = [];
w.BroadcastChannel = class { constructor() { channel = this; } };
let user = {user:{id:'test'}};
w.WeBuyAPI = {
  mode:'supabase', auth:{getSession:async()=>user,onChange(cb){listeners.push(cb)}},
  newRequestId:()=> 'qa',
  orders:{place:async(...args)=>{orders.push(args);throw {status:409, message:'QA only'};}},
  cart:{get:async()=>({count:1,items:[{id:'1',available:true,kind:'group',name:'Test',quantity:1,lineTotal:389000}]})},
  ui:{withLoading:(_,fn)=>fn(),productThumbnail:()=>'',errorMessage:e=>e.message},
  wallet:{get:async()=>offline ? Promise.reject(new Error("offline")) : ({balance,checkin:{today:'2026-12-13',rewards:[10,10,15,20,20,25,40],nextDay:1},gamesToday:{},ledger:[]})},
  checkout:{
    shippingZones:async()=>[],
    shipping:async action=>action==='quote_shipping'
      ? {shippingQuoteId:'qa',subtotal:389000,shippingFee:0,rawShippingFee:31900}
      : {data:[]},
    quote:async(ids,area,voucher,use)=>{
      calls++;
      const b = stale ? 0 : balance;
      const used = use && b>=10 ? Math.min(b,389) : 0;
      if (delay) await delay;
      const discount=voucher ? 10000 : 0;
      return {subtotal:389000,coinBalance:b,coinCap:Math.min(b,389),coinUsed:used,
        coinDiscount:100*used,voucherDiscount:discount,shippingFee:0,total:389000-discount-100*used,
        coinError:use&&!used ? {code:'COINS_NOT_APPLICABLE',message:'Đơn này chưa đủ điều kiện'} : null};
    }
  }
};
try {
  for (const f of ['supabase-commerce','rewards-art','rewards']) w.eval(read('js/'+f+'.js'));
  await tick();
  $('ghn-ward').add(new w.Option('Test','123',true,true));
  $('use-coins').click();
  await tick();
  const quote = ()=>$('checkout-quote').textContent;
  const blocked = ()=>$('checkout-form').querySelector('[type=submit]').disabled;
  assert.ok(blocked());
  balance=60;
  await w.WeBuyRewards.sync(); await tick();
  assert.match(quote(),/Dùng 60 Xu.*6\.000đ.*383\.000đ/s);
  assert.ok(!blocked());
  const count=calls;
  await w.WeBuyRewards.sync(); await tick();
  assert.equal(calls,count);
  let release;
  delay = new Promise(resolve=>{ release=resolve; });
  $('use-coins').click();
  delay=null;
  $('use-coins').click();
  await tick(); release(); await tick();
  assert.match(quote(),/383\.000đ/);
  stale=true;
  $('use-coins').click(); $('use-coins').click(); await tick();
  assert.ok(blocked());
  assert.match(quote(),/đồng bộ/);
  assert.ok(calls<count+7);
  stale=false;
  $('quote-retry').click(); await tick();
  assert.match(quote(),/383\.000đ/);
  balance=5; await w.WeBuyRewards.sync(); await tick();
  assert.ok(blocked());
  assert.match(quote(),/5 Xu/);
  $('use-ghn').click(); await tick();
  $('use-coins').click(); await tick();
  assert.match(quote(),/389\.000đ/);
  assert.ok(!blocked());
  balance=60;
  channel.onmessage({data:'refresh'});
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.match(quote(),/60 Xu/);
  $('use-coins').click(); await tick();
  $('voucher-code').value='QA10';
  $('voucher-apply').click(); await tick();
  assert.match(quote(),/373\.000đ/);
  $('voucher-code').value='';
  $('voucher-apply').click(); await tick();
  const form=$('checkout-form');
  $('checkout-name').value='QA';
  $('checkout-address').value='QA test';
  $('checkout-phone').value='0900000000';
  const submit=()=>form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  balance=40;
  submit(); await tick();
  assert.equal(orders.length,0);
  assert.match(quote(),/385\.000đ/);
  offline=true; submit(); await tick();
  assert.equal(orders.length,0);
  offline=false; submit(); submit(); await tick();
  assert.equal(orders.length,1);
  assert.equal(orders[0][3].useCoins,40);
  user={user:{id:'other'}};
  balance=0;
  listeners.forEach(cb=>cb(user));
  await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(w.WeBuyRewards.getState().balance,0);
  assert.equal($('use-coins').checked,false);
  assert.match(quote(),/Số dư: 0 Xu/);
  console.log('checkout wallet OK');
} finally { w.close(); }

// Check real API adapter notifications with a stubbed Supabase transport.
const tab = new JSDOM('',{url:'https://example.test/',runScripts:'outside-only'}).window;
let sent=0;
tab.BroadcastChannel=class { postMessage(m){if(m==='refresh') sent++;} close(){} };
tab.WEBUY_API_CONFIG={mode:'supabase',supabaseUrl:'https://example.test',supabaseKey:'test'};
tab.supabase={createClient:()=>({rpc:async()=>({data:{},status:200})})};
tab.eval(read('js/api-client.js'));
const api=tab.WeBuyAPI;
await api.wallet.get();
assert.equal(sent,0);
await api.wallet.checkin();
await api.wallet.finishGame('qa',1);
await api.orders.place([],{},'qa');
await api.orders.cancel('qa');
await api.orders.refundDemo('qa');
assert.equal(sent,5);
console.log('wallet signals OK');
tab.close();
