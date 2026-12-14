// P1-10. Run with node test-p1-10.mjs. A fresh, in-memory DB per run.
// Use actual checkout, payment callback, dispatch and fulfillment RPCs.
// Carrier quotes and verified gateway responses are local fixtures.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { boot, rpc } from './run.mjs';

const db = await boot();
const rows = async (sql,args=[]) => (await db.query(sql,args)).rows;
let checks=0;
function equal(actual,expected,label) {
  assert.deepEqual(actual,expected,label);
  checks++;
}
async function as(user,fn,args={},status=200) {
  const r=await rpc(db,user,fn,args);
  equal(r.status,status,fn+' '+(r.body?.message || ''));
  return r.body;
}
async function service(expr,args) {
  return db.transaction(async tx=>{
    await tx.exec('set local role service_role');
    return (await tx.query('select public.'+expr+' as result',args)).rows[0].result;
  });
}
async function account(name,role='buyer') {
  const [{id}]=await rows('insert into auth.users(email) values($1) returning id',[name+'@p110.example.test']);
  if (role!=='buyer') await rows('update profiles set role=$2 where id=$1',[id,role]);
  return id;
}
const admin=await account('admin','admin'), seller=await account('shop','seller'), other=await account('other');
await rows("update stores set owner_id=$1 where id=(select store_id from products where id='2')",[seller]);
await rows("insert into payment_provider_secrets values ('webuy_sandbox',$1)",[randomBytes(32).toString('hex')]);

// Check the financial snapshot, including fees, on both Buyer read paths
// after every transition. Values below are independent expected amounts.
async function check(order,state) {
  const {id,user,raw,fee,total,subtotal,discount}=order;
  const [stored]=await rows('select * from orders where id=$1',[id]);
  const amounts=[raw,raw-fee,fee,subtotal,discount,total];
  equal([stored.raw_shipping_fee,stored.shipping_discount,stored.shipping_fee,stored.subtotal,stored.discount,stored.total],
    amounts,'DB fee snapshot '+state);
  equal(stored.total,stored.subtotal-stored.voucher_discount-stored.coin_discount+stored.shipping_fee,'total formula');
  const detail=await as(user,'get_order',{p_order_id:id});
  const list=await as(user,'list_my_orders');
  const profile=list.find(o=>o.id===id);
  for (const o of [detail,profile]) {
    equal([o.rawShippingFee,o.shippingDiscount,o.shippingFee,o.subtotal,o.discount,o.total],amounts,'buyer fee snapshot');
    equal([o.deliveryState,o.trackingCode,o.carrierShippingFee],[state,order.code??null,null],'buyer tracking & private cost');
  }
  equal(detail.status,state==='UNFULFILLED'?'PENDING':'PAID_DEMO','payment independent of shipping');
  equal(detail.shipping.address,order.address,'stored address');
  equal(stored.carrier_shipping_fee,order.code?52000:null,'actual cost independent of quoted fee');
  if (state==='DELIVERED') {
    equal(Boolean(stored.shipped_at && stored.delivered_at && stored.shipped_at<=stored.delivered_at),true,'chronological delivery');
  }
}
async function checkout(spec) {
  const {user,product,group,region,subtotal,raw,fee,discount,total,provider}=spec;
  const item=group ? (await as(user,'start_group_checkout',{p_group_id:group})).itemId :
    (await as(user,'add_to_cart',{p_product_id:product,p_kind:'retail',p_quantity:1})).items[0].id;
  const fields={p_cart_item_ids:[item],p_voucher_code:spec.voucher??null,p_use_coins:spec.coins??0};
  const q=await as(user,'quote_checkout',{...fields,p_region_code:region});
  equal([q.subtotal,q.coinDiscount+q.voucherDiscount],[subtotal,discount],'checkout net');
  const address='12 Đường thử nghiệm, Phường 1, Quận 3, TP.HCM';
  const shipping={name:'Khách thử nghiệm',phone:'0900000000',address,regionCode:region};
  if (provider) {
    // Same private insert as the Edge quote. No buyer-supplied monetary fields.
    const [quote]=await rows(`insert into shipping_quotes(user_id,item_ids,region_code,province_id,district_id,ward_code,
      subtotal,carrier,raw_fee,customer_fee,parcel)
      values($1,$2,$3,202,1442,'00123',$4,$5,$6,$7,public.dispatch_parcel($1,$2)) returning id`,
    [user,[item],region,subtotal,provider,raw,fee]);
    shipping.shippingQuoteId=quote.id;
  } else equal([q.shipping.baseFee,q.shippingFee,q.total],[raw,fee,total],'regional checkout fee');
  const request={...fields,p_client_request_id:randomUUID(),p_shipping:shipping};
  const o=await as(user,'place_order',request);
  const order={...spec,id:o.id,address};
  equal(o.carrier,provider??'WEBUY_FALLBACK','quoted carrier');
  if (provider) equal([o.shipping.provinceId,o.shipping.districtId,o.shipping.wardCode],[202,1442,'00123'],'GHN locality');
  const replay=await as(user,'place_order',request);
  equal([replay.id,replay.total,replay.replayed],[o.id,total,true],'one order per checkout');
  await check(order,'UNFULFILLED');
  await as(seller,'update_order_fulfillment',{p_order_id:o.id,p_status:'SHIPPING'},409);
  equal(await service('claim_waybill($1)',[o.id]),null,'no unpaid waybill');
  const tx=await as(user,'create_payment',{p_order_id:o.id});
  equal(tx.amount,total,'gateway amount includes exact ship fee');
  const evt=[tx.paymentId,o.id,total,randomUUID(),'SUCCEEDED'];
  for(let i=0;i<2;i++){
    const result=await service('record_gateway_result($1,$2,$3,$4,$5)',evt);
    equal(result.paymentStatus,'SUCCEEDED','gateway replay');
  }
  return order;
}
async function deliver(order,mode) {
  const {id,user}=order;
  const advance=(actor,state,status=200)=>as(actor,'update_order_fulfillment',{p_order_id:id,p_status:state},status);
  if (order.provider) {
    const blocked=await advance(admin,'SHIPPING',409);
    equal(blocked.message,'WAYBILL_REQUIRED','cannot strand untracked GHN shipments');
    const job=await service('claim_waybill($1)',[id]);
    assert.ok(job?.claim && job.parcel.weight>0);
    equal(await service('claim_waybill($1)',[id]),null,'single dispatch worker');
    order.code='QA-'+id;
    equal(await service('finish_waybill($1,$2,$3,52000)',[id,job.claim,order.code]),true,'waybill saved');
    equal((await service('claim_waybill($1)',[id])).trackingCode,order.code,'tracking code reused');
  }
  const locked = async () => {
    await as(user,'cancel_order',{p_order_id:id},409);
    await as(admin,'admin_cancel_order',{p_order_id:id},409);
    await as(admin,'admin_resolve_order',{p_order_id:id,p_expected_status:'PAID_DEMO'},409);
    for (const actor of [user,admin]) await as(actor,'refund_order_demo',{p_order_id:id},409);
  };
  await locked();
  await check(order,'WAITING_PICKUP');
  await advance(user,'SHIPPING',403);
  await advance(admin,'DELIVERED',409);
  await as(other,'get_order',{p_order_id:id},404);
  const snapshot=async()=>as(user,'shipping_sync_target',{p_order_id:id});
  const sync=async(status,target)=>service('apply_ghn_status($1,$2,$3,$4,clock_timestamp())',[id,order.code,target.version,status]);
  if (mode==='ghn') equal((await sync('transporting',await snapshot())).ok,true,'carrier pickup');
  else await advance(seller,'SHIPPING');
  await locked();
  await check(order,'SHIPPING');
  const target=order.code ? await snapshot() : null;
  if (mode==='ghn') equal((await sync('delivered',target)).ok,true,'carrier delivery');
  else await advance(admin,'DELIVERED');
  if (target) equal((await sync('transporting',target)).ok,false,'late GHN response rejected');
  await advance(seller,'SHIPPING',409);
  await check(order,'DELIVERED');
  const shop=(await as(seller,'seller_list_orders')).find(o=>o.id===id);
  const ops=(await as(admin,'admin_search_orders',{p_q:order.code||id,p_fulfillment:'DELIVERED'})).items[0];
  for (const o of [shop,ops]) equal([o.id,o.deliveryState,o.shippingFee,o.trackingCode],[id,'DELIVERED',order.fee,order.code??null],'role agreement');
  equal(ops.carrierShippingFee,order.code?52000:null,'admin carrier cost');
  console.log('PASS',order.label,'|',order.raw,'-',order.raw-order.fee,'=',order.fee,'| total',order.total);
}

try {
  const retail={product:'2',region:'hcm',subtotal:189000,discount:0};
  await deliver(await checkout({...retail,label:'GHN retail',user:await account('retail'),provider:'GHN',raw:20900,fee:20900,total:209900}),'ghn');
  await deliver(await checkout({label:'Free at threshold',user:await account('free'),product:'1',region:'hcm',
    provider:'GHN',subtotal:299000,discount:0,raw:20900,fee:0,total:299000}),'manual');
  const promo=await account('promo');
  await rows("select coin_apply($1,'p1-10-gift',500,'QA')",[promo]);
  await deliver(await checkout({label:'Voucher and coins below threshold',user:promo,product:'1',region:'hcm',
    voucher:'WEBUY10',coins:299,subtotal:299000,discount:59800,raw:18000,fee:18000,total:257200}),'manual');
  await deliver(await checkout({...retail,label:'Fallback with GHN codes',user:await account('fallback'),
    provider:'WEBUY_FALLBACK',raw:18000,fee:18000,total:207000}),'manual');
  const creator=await account('creator'), member=await account('member');
  const {group}=await as(creator,'create_buying_group',{p_product_id:'16',p_region_code:'hcm',p_duration_hours:24,p_request_key:randomUUID()});
  const shared={group:group.id,region:'hcm',subtotal:389000,discount:0,total:389000,provider:'GHN',raw:20900,fee:0};
  const first=await checkout({...shared,user:creator,label:'Group creator'});
  await check(first,'WAITING_GROUP');
  const pending=await rows(await readFile(new URL('./ghn-pending.sql',import.meta.url),'utf8'));
  equal(pending.map(o=>[o.order_id,o.diagnostic]),[[first.id,'WAITING_GROUP']],'read-only waybill diagnostic');
  equal(await service('claim_waybill($1)',[first.id]),null,'incomplete group not shipped');
  await as(admin,'update_order_fulfillment',{p_order_id:first.id,p_status:'SHIPPING'},409);
  const second=await checkout({...shared,user:member,label:'Existing group'});
  equal((await service('dispatch_candidates($1)',[second.id])).sort(),[first.id,second.id].sort(),'both group buyers eligible');
  await deliver(first,'ghn');
  await deliver(second,'manual');
  const [audit]=await rows(await readFile(new URL('./p1-10-audit.sql',import.meta.url),'utf8'));
  equal([audit.bad_fee,audit.bad_total,audit.bad_view,audit.bad_payment],[0,0,0,0],'independent order audit');
  equal([audit.orders,audit.waiting,audit.shipping,audit.delivered,audit.tracked],[6,0,0,6,5],'final audit counts');
  console.log('P1-10:',checks,'assertions passed');
} finally { await db.close(); }
