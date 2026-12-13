// Isolated E2E across roles. Run with node test-p1-15.mjs, no provider credentials.
import {boot,rpc} from './run.mjs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const db=await boot();
async function call(user,fn,args={}) {
  const result=await rpc(db,user,fn,args);
  assert.equal(result.status,200,fn+' '+JSON.stringify(result.body));
  return result.body;
}
async function user(role='buyer') {
  const {rows:[{id}]}=await db.query("insert into auth.users(email) values($1) returning id",[randomUUID()+'@example.test']);
  if(role==='admin') await db.query("update profiles set role='admin' where id=$1",[id]);
  return id;
}
const seller=await user(), admin=await user('admin'), buyer=await user(), member=await user();
const name='Balo Campus P115';
await call(seller,'register_seller',{p_name:'Campus P115',p_description:'QA',p_phone:'0900000000',p_address:'Hồ Chí Minh'});
const draft=await call(seller,'seller_save_product',{p_id:null,p_name:name,p_category:'balo-tui-vi',p_description:'QA',p_retail_price:299000,p_group_price:249000,p_min_members:2,p_stock:6});
const find=()=>call(buyer,'search_products',{p_q:name});
assert.equal((await find()).total,0);
await call(seller,'seller_set_product_status',{p_id:draft.id,p_status:'published'});
const products=await find();
assert.equal(products.total,1);
assert.equal(products.items[0].id,draft.id);
console.log('PASS seller draft -> published -> buyer search');
async function pay(uid,group=null){
  const item=group?(await call(uid,'start_group_checkout',{p_group_id:group})).itemId:
    (await call(uid,'add_to_cart',{p_product_id:draft.id})).items[0].id;
  const args={p_cart_item_ids:[item],p_voucher_code:group?null:'WEBUY10'};
  const q=await call(uid,'quote_checkout',{...args,p_region_code:'hcm'});
  assert.equal(q.voucherDiscount,group?0:29900);
  assert.equal(q.subtotal,group?249000:299000);
  assert.equal(q.total,q.subtotal-q.voucherDiscount+q.shippingFee);
  const order=await call(uid,'place_order',{...args,p_shipping:{name:'Khách QA',phone:'0900000000',address:'12 Đường thử nghiệm, Quận 3',regionCode:'hcm'},p_client_request_id:randomUUID()});
  assert.equal(order.total,q.total);
  const tx=await call(uid,'create_payment',{p_order_id:order.id});
  assert.equal(tx.amount,q.total);
  const receipt=await db.transaction(async t=>{
    await t.exec('set local role service_role');
    return (await t.query("select public.record_gateway_result($1,$2,$3,$4,'SUCCEEDED') as result",[tx.paymentId,order.id,q.total,randomUUID()])).rows[0].result;
  });
  assert.equal(receipt.paymentStatus,'SUCCEEDED');
  console.log('PASS',group?'group':'retail WEBUY10',order.id,order.total);
  return {uid,id:order.id,total:order.total};
}
async function deliver({uid,id,total}){
  for(const [actor,state] of [[seller,'SHIPPING'],[admin,'DELIVERED']]){
    await call(actor,'update_order_fulfillment',{p_order_id:id,p_status:state});
    const view=await call(uid,'get_order',{p_order_id:id});
    assert.equal(view.fulfillmentStatus,state);
    assert.equal(view.total,total);
  }
  console.log('PASS seller -> admin -> buyer DELIVERED',id);
}
await deliver(await pay(buyer));
const {group}=await call(buyer,'create_buying_group',{p_product_id:draft.id,p_region_code:'hcm',p_duration_hours:24,p_request_key:randomUUID()});
const first=await pay(buyer,group.id);
async function groupViews(stage) {
  const [receipt,shop,platform]=await Promise.all([
    call(buyer,'get_order',{p_order_id:first.id}),
    call(seller,'seller_list_orders',{}),
    call(admin,'admin_search_orders',{p_q:first.id})
  ]);
  for (const order of [receipt,shop.find(o=>o.id===first.id),platform.items.find(o=>o.id===first.id)]) {
    assert.equal(order.deliveryState,stage);
    assert.equal(order.shippingVersion,receipt.shippingVersion);
    assert.ok(order.items.some(item=>item.kind==='group'));
  }
  console.log('PASS group views',stage);
  return receipt.shippingVersion;
}
const waitingVersion=await groupViews('WAITING_GROUP');
const tooSoon=await rpc(db,seller,'update_order_fulfillment',{p_order_id:first.id,p_status:'SHIPPING'});
assert.equal(tooSoon.status,409);
const second=await pay(member,group.id);
assert.notEqual(await groupViews('WAITING_PICKUP'),waitingVersion);
const skip=await rpc(db,admin,'update_order_fulfillment',{p_order_id:first.id,p_status:'DELIVERED'});
assert.equal(skip.status,409);
const unauthorized=await rpc(db,buyer,'update_order_fulfillment',{p_order_id:first.id,p_status:'SHIPPING'});
assert.equal(unauthorized.status,403);
console.log('PASS blocked early dispatch, skipping stages and buyer updates');
await deliver(first);
await deliver(second);
await db.close();
