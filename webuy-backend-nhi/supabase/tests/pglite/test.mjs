import { boot, rpc } from './run.mjs';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
const db = await boot();
let pass = 0, failN = 0;
const ok = (cond, name, extra) => { if (cond) { pass++; } else { failN++; console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const q = async (s, p) => (await db.query(s, p)).rows;

// seed rerun
await db.exec(readFileSync(fileURLToPath(new URL('../../seed.sql', import.meta.url)), 'utf8'));
ok((await q('select count(*)::int n from products'))[0].n === 24, 'seed 24 after rerun');
ok((await q('select count(*)::int n from categories'))[0].n === 6, 'seed 6 categories');
ok((await q('select count(*)::int n from vouchers'))[0].n === 3, 'seed vouchers');

// users
const mk = async (email, name, role = 'buyer') => {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, JSON.stringify({ full_name: name })]))[0].id;
  if (role !== 'buyer') await q(`update profiles set role = $1 where id = $2`, [role, id]);
  return id;
};
const A = await mk('a@x.vn', 'Nguyễn An'), B = await mk('b@x.vn', 'Trần Bình'), C = await mk('c@x.vn', 'Lê Chi'), ADM = await mk('ad@x.vn', 'Admin', 'admin');

// search filters
let r = await rpc(db, null, 'search_products', { p_group_max: 200000, p_sort: 'group_asc', p_page_size: 48 });
ok(r.status === 200 && r.body.items.every(p => p.group <= 200000), 'filter group max', r.body);
const gs = r.body.items.map(p => p.group); ok(gs.every((v, i) => i === 0 || gs[i - 1] <= v), 'sort group asc', gs);
r = await rpc(db, null, 'search_products', { p_min_savings: 20, p_page_size: 48 });
ok(r.body.items.length > 0 && r.body.items.every(p => p.savingsPercent >= 20), 'filter savings', r.body.items.map(p => p.savingsPercent));
r = await rpc(db, null, 'search_products', { p_max_min_members: 2, p_page_size: 48 });
ok(r.body.items.length > 0 && r.body.items.every(p => p.minMembers <= 2), 'filter minMembers');
r = await rpc(db, null, 'search_products', { p_category: 'Sắc đẹp', p_page_size: 48 });
ok(r.body.total === 4 || r.body.total > 0, 'filter category name', r.body.total);
r = await rpc(db, null, 'search_products', { p_group_status: 'open' });
ok(r.body.total === 0, 'no open groups yet');
r = await rpc(db, null, 'search_products', { p_group_status: 'bad' });
ok(r.status === 400, 'bad group status 400');
r = await rpc(db, null, 'search_products', { p_page: 2, p_page_size: 10 });
ok(r.body.items.length === 10 && r.body.total === 24 && r.body.totalPages === 3, 'pagination', [r.body.items.length, r.body.total]);
r = await rpc(db, null, 'get_product', { p_id: '999' });
ok(r.status === 404, 'id 999 -> 404');

// groups: A creates group for product 2 (min 2) in hcm
r = await rpc(db, A, 'create_buying_group', { p_product_id: '2', p_region_code: 'hcm', p_duration_hours: 24, p_request_key: randomUUID() });
ok(r.status === 200, 'create group', r.body);
const G = r.body.group.id;
ok(!r.body.myReservation && r.body.group.occupied === 0 && r.body.group.confirmedCount === 0, "create without slot");
r = await rpc(db, A, "list_open_groups", { p_scope: "mine" });
ok(r.body.items.some(s => s.group.id === G), "creator sees group before holding");
r = await rpc(db, A, "start_group_checkout", { p_group_id: G });
ok(r.status === 200 && r.body.itemId, "creator starts checkout while group is empty", r);
await rpc(db, A, "remove_cart_item", { p_item_id: r.body.itemId });
r = await rpc(db, null, 'list_open_groups', { p_region: 'hcm' });
ok(r.body.total === 1 && r.body.items[0].missing === 1 && r.body.items[0].product.id === '2', 'open group listed', r.body);
r = await rpc(db, null, 'list_open_groups', { p_region: 'hn' });
ok(r.body.total === 0, 'region filter excludes hcm');
r = await rpc(db, null, 'search_products', { p_group_status: 'needs_one', p_region: 'hcm' });
ok(r.body.total === 1 && r.body.items[0].id === '2' && r.body.items[0].openGroupMissing === 1, 'search needs_one', r.body.total);
r = await rpc(db, B, 'join_buying_group', { p_group_id: G, p_request_key: randomUUID() });
ok(r.status === 200, 'B joins');
r = await rpc(db, null, 'list_open_groups', {});
ok(r.body.total === 0, 'full group hidden from hub', r.body.total);
r = await rpc(db, B, 'list_open_groups', { p_scope: 'mine' });
ok(r.body.total === 1, 'mine scope shows history');
r = await rpc(db, null, 'list_open_groups', { p_scope: 'mine' });
ok(r.status === 401, 'mine needs auth');

// wishlist
r = await rpc(db, A, 'set_wishlist', { p_product_id: '3', p_saved: true });
ok(r.status === 200 && r.body.ids.includes('3'), 'wishlist add');
r = await rpc(db, A, 'set_wishlist', { p_product_id: '3', p_saved: true });
ok(r.body.ids.length === 1, 'wishlist idempotent');
r = await rpc(db, B, 'get_my_wishlist', {});
ok(r.body.length === 0, 'B cannot see A wishlist');
r = await rpc(db, B, 'set_wishlist', { p_product_id: '3', p_saved: false });
r = await rpc(db, A, 'get_my_wishlist', {});
ok(r.body.length === 1, 'B removing does not affect A');
r = await rpc(db, A, 'merge_wishlist', { p_product_ids: ['1', '999', '3'] });
ok(r.body.length === 2, 'merge wishlist skips invalid', r.body.length);
r = await rpc(db, null, 'set_wishlist', { p_product_id: '3' });
ok(r.status === 401, 'anon wishlist 401');

// review without purchase
r = await rpc(db, A, 'save_my_review', { p_product_id: '1', p_rating: 5, p_content: 'Tốt' });
ok(r.status === 403, 'review requires purchase', r);

// coins: give A 500 Xu
await q(`select public.coin_apply($1, 'seed:gift', 500, 'Quà test')`, [A]);
// cart & quote
r = await rpc(db, A, 'add_to_cart', { p_product_id: '1', p_kind: 'retail', p_quantity: 1 }); // 299000
ok(r.status === 200, 'add cart', r.body);
const items = r.body.items.map(i => i.id);
r = await rpc(db, A, 'quote_checkout', { p_cart_item_ids: items, p_region_code: 'hcm', p_voucher_code: 'webuy10', p_use_coins: 500 });
ok(r.status === 200, 'quote', r.body);
// subtotal 299000; voucher 10% = 29900 (max 30000); coin cap = 10% of 299000 /100 = 299 Xu; net 239200 below HCM threshold => 18000
ok(r.body.subtotal === 299000 && r.body.voucherDiscount === 29900 && r.body.coinUsed === 299 && r.body.shippingFee === 18000 && r.body.total === 299000 - 29900 - 29900 + 18000, 'quote math', r.body);
r = await rpc(db, A, 'quote_checkout', { p_cart_item_ids: items, p_region_code: 'ag', p_voucher_code: 'NOPE' });
ok(r.body.voucherError?.code === 'VOUCHER_NOT_FOUND' && r.body.shippingFee === 32000, 'quote voucher error + ship other region', r.body);
r = await rpc(db, A, 'quote_checkout', { p_cart_item_ids: items, p_use_coins: 5 });
ok(r.body.coinError?.code === 'COINS_BELOW_MIN', 'min 10 coins', r.body);

const ship = { name: 'Nguyễn An', phone: '0912345678', address: '59C Nguyễn Đình Chiểu, Q3', regionCode: 'hcm', total: 1 };
const key = randomUUID();
r = await rpc(db, A, 'place_order', { p_cart_item_ids: items, p_shipping: ship, p_client_request_id: key, p_voucher_code: 'WEBUY10', p_use_coins: 500 });
ok(r.status === 200 && r.body.total === 257200 && r.body.coinUsed === 299 && r.body.voucherDiscount === 29900 && r.body.shippingFee === 18000, 'place order totals (client total ignored)', r.body);
const O1 = r.body.id;
let w = await rpc(db, A, 'get_my_wallet', {});
ok(w.body.balance === 201 && w.body.ledgerTotal === 201, 'wallet debited', w.body);
r = await rpc(db, A, 'place_order', { p_cart_item_ids: items, p_shipping: ship, p_client_request_id: key, p_voucher_code: 'WEBUY10', p_use_coins: 500 });
ok(r.body.replayed === true && r.body.id === O1, 'idempotent replay');
r = await rpc(db, A, 'place_order', { p_cart_item_ids: items, p_shipping: ship, p_client_request_id: key, p_voucher_code: null, p_use_coins: 500 });
ok(r.status === 409, 'same key different voucher 409');
w = await rpc(db, A, 'get_my_wallet', {});
ok(w.body.balance === 201, 'replay did not debit twice');
ok((await q(`select used_count from vouchers where code='WEBUY10'`))[0].used_count === 1, 'voucher used_count 1');
// second order with WEBUY10 by A -> already used (per user 1)
r = await rpc(db, A, 'add_to_cart', { p_product_id: '3', p_kind: 'retail', p_quantity: 1 });
const items2 = r.body.items.map(i => i.id);
r = await rpc(db, A, 'place_order', { p_cart_item_ids: items2, p_shipping: ship, p_client_request_id: randomUUID(), p_voucher_code: 'WEBUY10' });
ok(r.status === 409 && r.body.message === 'VOUCHER_ALREADY_USED', 'voucher per-user limit', r.body);
ok((await q(`select count(*)::int n from orders where user_id=$1`, [A]))[0].n === 1, 'failed order rolled back');
// cancel O1 -> coins refunded, voucher released
r = await rpc(db, A, 'cancel_order', { p_order_id: O1 });
ok(r.body.status === 'CANCELLED', 'cancel');
w = await rpc(db, A, 'get_my_wallet', {});
ok(w.body.balance === 500 && w.body.ledgerTotal === 500, 'coins refunded once', w.body.balance);
r = await rpc(db, A, 'cancel_order', { p_order_id: O1 });
w = await rpc(db, A, 'get_my_wallet', {});
ok(w.body.balance === 500, 'cancel twice no double refund');
ok((await q(`select used_count from vouchers where code='WEBUY10'`))[0].used_count === 0, 'voucher released');
// new customer voucher
r = await rpc(db, A, 'place_order', { p_cart_item_ids: items2, p_shipping: ship, p_client_request_id: randomUUID(), p_voucher_code: 'BANMOI50K' });
ok(r.status === 200 && r.body.voucherDiscount === 50000, 'new customer voucher (no active orders)', r.body);
ok(r.body.rawShippingFee===18000 && r.body.shippingDiscount===18000 && !r.body.shippingFeeEstimated, 'SH05 free delivery keeps the full subsidy');
const O2 = r.body.id;
ok(!(await q("select public.claim_waybill($1) as job",[O2]))[0].job,'SH06 unpaid order rejected'); // 429000 - 50000, ship hcm free -> 379000
ok(r.body.total === 379000, 'O2 total', r.body.total);

// voucher last slot race (sequential): limit 1
await q(`insert into vouchers (code, kind, value, ends_at, usage_limit) values ('LAST1','fixed',10000, now()+interval '1 day', 1)`);
await rpc(db, B, 'add_to_cart', { p_product_id: '6', p_kind: 'retail' });
await rpc(db, C, 'add_to_cart', { p_product_id: '6', p_kind: 'retail' });
const bi = (await rpc(db, B, 'get_cart', {})).body.items.filter(i => i.kind === 'retail').map(i => i.id);
const ci = (await rpc(db, C, 'get_cart', {})).body.items.map(i => i.id);
let rb = await rpc(db, B, 'place_order', { p_cart_item_ids: bi, p_shipping: { ...ship, name: 'Trần Bình' }, p_client_request_id: randomUUID(), p_voucher_code: 'LAST1' });
let rc = await rpc(db, C, 'place_order', { p_cart_item_ids: ci, p_shipping: { ...ship, name: 'Lê Chi', regionCode: 'ag' }, p_client_request_id: randomUUID(), p_voucher_code: 'LAST1' });
ok(rb.status === 200 && rc.status === 409 && rc.body.message === 'VOUCHER_SOLD_OUT', 'last voucher only once', [rb.status, rc.body]);
rc = await rpc(db, C, 'place_order', { p_cart_item_ids: ci, p_shipping: { ...ship, name: 'Lê Chi', regionCode: 'ag' }, p_client_request_id: randomUUID() });
ok(rc.status === 200 && rc.body.shippingFee === 32000 && rc.body.total === 259000 + 32000, 'shipping fee snapshot ag', rc.body);
const OC = rc.body.id;
await q(`update shipping_zones set base_fee = 99000 where region_code='all'`);
r = await rpc(db, C, 'get_order', { p_order_id: OC });
ok(r.body.shippingFee === 32000, 'old order keeps ship fee');
ok(r.body.rawShippingFee===32000 && r.body.shippingDiscount===0 && !r.body.trackingCode && !r.body.ghnStatus, 'SH05 no repricing or invented waybill');

// payment sandbox
r = await rpc(db, A, 'create_payment', { p_order_id: O2 });
ok(r.status === 200 && r.body.amount === 379000, 'create payment', r.body);
const P = r.body.paymentId;
r = await rpc(db, A, 'create_payment', { p_order_id: O2 });
ok(r.body.paymentId === P, 'reuse pending payment');
r = await rpc(db, B, 'create_payment', { p_order_id: O2 });
ok(r.status === 404, 'other user cannot pay');
const SECRET = 'test-secret-'.padEnd(40, 'x');
await q(`insert into payment_provider_secrets values ('webuy_sandbox', $1)`, [SECRET]);
const sign = (ev, pid, amt, st) => createHmac('sha256', SECRET).update(`${ev}|${pid}|${amt}|${st}`).digest('hex');
const cb = async (ev, pid, amt, st, sig) => {
  try { const x = await q(`select public.payment_callback('webuy_sandbox', $1, $2, $3, $4, $5) r`, [ev, pid, amt, st, sig ?? sign(ev, pid, amt, st)]); return { status: 200, body: x[0].r }; }
  catch (e) { return { status: Number((e.code || 'PT500').slice(2)), body: { message: e.message } }; }
};
r = await rpc(db, A, 'payment_callback', { p_provider: 'webuy_sandbox', p_event_id: 'evt-000001', p_payment_id: P, p_amount: 379000, p_status: 'SUCCEEDED', p_signature: 'x' });
ok(r.status !== 200, 'browser cannot call payment_callback', r.status);
r = await cb('evt-000001', P, 379000, 'SUCCEEDED', 'deadbeef');
ok(r.status === 401, 'bad signature rejected');
r = await cb('evt-000002', P, 1000, 'SUCCEEDED');
ok(r.body.error === 'AMOUNT_MISMATCH', 'amount mismatch', r.body);
ok((await rpc(db, A, 'get_order', { p_order_id: O2 })).body.status === 'PENDING', 'order still pending after mismatch');
r = await rpc(db, A, 'create_payment', { p_order_id: O2 });
const P2 = r.body.paymentId; ok(P2 !== P, 'new payment after failed');
const stockBefore = (await q(`select stock_sold from products where id='3'`))[0].stock_sold;
r = await cb('evt-000003', P2, 379000, 'SUCCEEDED');
ok(r.body.paymentStatus === 'SUCCEEDED' && r.body.orderStatus === 'PAID_DEMO', 'payment success', r.body);
r = await cb('evt-000003', P2, 379000, 'SUCCEEDED');
ok(r.body.replayed === true, 'webhook replay detected');
r = await cb('evt-000004', P2, 379000, 'SUCCEEDED');
ok(r.body.ignored === true, 'second event ignored');
ok((await q(`select stock_sold from products where id='3'`))[0].stock_sold === stockBefore + 1, 'stock consumed once', stockBefore);
r = await rpc(db, A, 'get_order', { p_order_id: O2 });
ok(r.body.fulfillmentStatus === 'WAITING_PICKUP' && r.body.payment.status === 'SUCCEEDED', 'fulfillment waiting', r.body);

// review after purchase
r = await rpc(db, A, 'save_my_review', { p_product_id: '3', p_rating: 4, p_content: '<script>alert(1)</script> Đèn đẹp' });
ok(r.status === 200 && r.body.count === 1 && r.body.average == 4 && !r.body.items[0].content.includes('<'), 'review ok sanitized', r.body);
r = await rpc(db, B, 'save_my_review', { p_product_id: '3', p_rating: 1 });
ok(r.status === 403, 'B no purchase');
r = await rpc(db, null, 'search_products', { p_q: 'Minimal' });
ok(r.body.items[0].rating.count === 1, 'rating in product_json');
r = await rpc(db, A, 'save_my_review', { p_product_id: '3', p_rating: 9 });
ok(r.status === 400, 'rating range');

// SH06. A callback and a manual retry cannot both acquire the same waybill.
const claim = async () => (await q('select public.claim_waybill($1) as job',[O2]))[0].job;
const job = await claim();
ok(job.claim && job.parcel.weight>0 && !(await claim()), 'SH06 single worker, stored parcel');
await q("select public.finish_waybill($1,$2,p_error=>'GHN_UNAVAILABLE')",[O2,job.claim]);
const retry = await claim();
ok(retry.claim !== job.claim && !(await q("select public.finish_waybill($1,$2,'OLD') as done",[O2,job.claim]))[0].done,
  'SH06 stale attempt cannot overwrite retry');
ok((await q("select public.finish_waybill($1,$2,'GHN-TEST',51500,'2030-02-02') as done",[O2,retry.claim]))[0].done,
  'SH06 records carrier response');
ok((await claim()).trackingCode==='GHN-TEST', 'SH06 duplicate reuses tracking code');
ok(!(await q("select has_function_privilege('authenticated','public.claim_waybill(text)','execute') as allowed"))[0].allowed,
  'SH06 claim restricted to service');
const stored=(await q('select * from orders where id=$1',[O2]))[0];
ok(stored.carrier_shipping_fee===51500 && stored.raw_shipping_fee===18000 && stored.shipping_fee===0 &&
  stored.shipping_discount===18000 && stored.total===379000,'SH05 waybill cost cannot overwrite buyer price',stored.id);

// fulfillment & admin
r = await rpc(db, A, 'update_order_fulfillment', { p_order_id: O2, p_status: 'SHIPPING' });
ok(r.status === 403, 'buyer cannot ship');
r = await rpc(db, A, 'admin_dashboard', {});
ok(r.status === 403, 'buyer no admin');
r = await rpc(db, ADM, 'update_order_fulfillment', { p_order_id: O2, p_status: 'DELIVERED' });
ok(r.status === 409, 'skip state blocked');
r = await rpc(db, ADM, 'update_order_fulfillment', { p_order_id: O2, p_status: 'SHIPPING' });
ok(r.body.fulfillmentStatus === 'SHIPPING', 'ship');
r = await rpc(db, ADM, 'update_order_fulfillment', { p_order_id: O2, p_status: 'DELIVERED' });
ok(r.body.fulfillmentStatus === 'DELIVERED', 'delivered');
await q("update orders set ghn_status='delivered' where id=$1",[O2]);
const tracking=await rpc(db,A,'get_order',{p_order_id:O2});
ok(tracking.body.trackingCode==='GHN-TEST' && tracking.body.ghnStatus==='delivered' && tracking.body.expectedDeliveryAt &&
  tracking.body.carrier==='GHN' && tracking.body.carrierShippingFee==null,'SH05 buyer gets stored waybill state');

r = await rpc(db, ADM, 'admin_dashboard', {});
ok(r.status === 200 && r.body.revenue === 379000 && r.body.orders.paid === 1 && r.body.bestSellers[0].productId === '3', 'admin kpi', r.body);
r = await rpc(db, ADM, 'admin_save_voucher', { p_voucher: { code: 'tet2027', kind: 'percent', value: 15, maxDiscount: 50000, endsAt: '2027-02-28T00:00:00Z' } });
ok(r.status === 200 && r.body.code === 'TET2027', 'admin save voucher', r.body);
r = await rpc(db, ADM, 'admin_save_voucher', { p_voucher: { code: 'BAD1', kind: 'percent', value: 150, endsAt: '2027-02-28T00:00:00Z' } });
ok(r.status === 400, 'invalid voucher 400', r);
r = await rpc(db, ADM, 'admin_set_user_role', { p_user_id: ADM, p_role: 'buyer' });
ok(r.status === 409, 'cannot demote self');
r = await rpc(db, ADM, 'admin_update_product', { p_id: '1', p_retail_price: 310000 });
ok(r.body.retail === 310000, 'admin update price');
r = await rpc(db, ADM, 'admin_save_category', { p_id: 'the-thao', p_name: 'Thể thao' });
ok(r.body.length === 7, 'admin category');
r = await rpc(db, ADM, 'admin_delete_category', { p_id: 'sac-dep' });
ok(r.status === 409, 'category in use');
for (const fn of ['admin_list_orders', 'admin_list_users', 'admin_list_products', 'admin_list_vouchers', 'admin_list_groups', 'admin_list_reviews']) {
  r = await rpc(db, ADM, fn, {}); ok(r.status === 200, fn, r.body);
}
r = await rpc(db, ADM, 'admin_set_review_status', { p_review_id: 1, p_status: 'hidden' });
r = await rpc(db, null, 'list_product_reviews', { p_product_id: '3' });
ok(r.body.count === 0, 'hidden review not public');
// P1-02. Test the admin endpoints using the same roles and RLS as the UI.
for (const [fn, args] of [
  ['admin_search_users', {}], ['admin_search_orders', {}],
  ['admin_manage_voucher', { p_action: 'toggle', p_voucher: { code: 'WEBUY10' } }],
  ['admin_resolve_order', { p_order_id: O2, p_expected_status: 'PAID_DEMO' }],
  ['admin_set_user_role', { p_user_id: A, p_role: 'admin' }]
]) {
  for (const actor of [null, A]) {
    const denied = await rpc(db, actor, fn, args);
    ok([401,403].includes(denied.status), fn + ' denied to ' + (actor ? 'buyer' : 'guest'), denied);
  }
}
r = await rpc(db, ADM, 'admin_search_users', { p_q: 'NGUYEN AN', p_role: 'buyer', p_limit: 1 });
ok(r.status === 200 && r.body.items[0]?.id === A && r.body.total === 1, 'admin user filters',r.body);
const first = await rpc(db, ADM, 'admin_search_users', { p_limit: 1 });
const second = await rpc(db, ADM, 'admin_search_users', { p_limit: 1, p_offset: 1 });
ok(first.body.total >= 4 && first.body.items[0].id !== second.body.items[0].id, 'admin user paging');
r = await rpc(db, ADM, 'admin_search_orders', {p_q: O2.toLowerCase(),p_status:'PAID_DEMO',p_fulfillment:'DELIVERED'});
ok(r.status===200 && r.body.total===1 && r.body.items[0].id===O2, 'admin order filters',r.body);
ok(r.body.items[0].carrierShippingFee===51500 && r.body.items[0].trackingCode==='GHN-TEST','SH05 admin can reconcile carrier invoice');
r = await rpc(db, ADM, 'admin_resolve_order', { p_order_id: O2, p_expected_status:'PENDING' });
ok(r.status===409 && (await q('select status from orders where id=$1',[O2]))[0].status==='PAID_DEMO','stale cancel cannot refund',r.body);
const testVoucher = {code:'ADMINQA',kind:'percent',value:10,endsAt:new Date(Date.now()+86400000).toISOString()};
const manage = (a,v,expected) => rpc(db,ADM,'admin_manage_voucher',{p_action:a,p_voucher:v,...(expected?{p_expected:expected}:{})});
const fresh=await manage('create',testVoucher);
ok(fresh.status===200 && fresh.body.active,'admin voucher creation',fresh.body);
ok((await manage('create',testVoucher)).status===409,'duplicate code rejected');
const changed=await manage('edit',{...fresh.body,value:12},fresh.body);
ok(changed.status===200 && changed.body.value===12,'edit voucher',changed.body);
ok((await manage('toggle',testVoucher,fresh.body)).status===409,'concurrent edit detected');
const disabled=await manage('toggle',testVoucher,changed.body);
ok(disabled.status===200 && !disabled.body.active && disabled.body.value===12,'toggle retains terms',disabled.body);
ok((await manage('toggle',testVoucher,disabled.body)).body.active,'reactivate voucher');
ok((await manage('create',{...testVoucher,code:'PERCENT101',value:101})).status===400,'invalid voucher rejected');
r=await rpc(db,ADM,'admin_set_user_role',{p_user_id:C,p_role:'admin'});
ok(r.status===200 && (await rpc(db,C,'admin_search_users',{})).status===200,'grant role effective');
await rpc(db,ADM,'admin_set_user_role',{p_user_id:C,p_role:'seller'});
ok((await rpc(db,C,'admin_search_users',{})).status===403,'revoked role effective, seller denied');
await rpc(db,ADM,'admin_set_user_role',{p_user_id:C,p_role:'buyer'});

// refund paid order -> coins none, ok; admin cancel paid -> refund
ok((await rpc(db, ADM, 'admin_cancel_order', { p_order_id: O2 })).status === 409, 'cannot cancel after delivery');
r = await rpc(db, ADM, 'refund_order_demo', { p_order_id: O2 });
ok(r.body.status === 'REFUNDED_DEMO' && r.body.fulfillmentStatus === 'RETURNED', 'admin refund', r.body);
ok((await q(`select used_count from vouchers where code='BANMOI50K'`))[0].used_count === 0, 'voucher released on refund');

// checkin
r = await rpc(db, B, 'claim_daily_checkin', {});
ok(r.status === 200 && r.body.claimed === 10 && r.body.balance === 10, 'checkin', r.body);
r = await rpc(db, B, 'claim_daily_checkin', {});
ok(r.status === 409, 'checkin twice blocked');
// streak: fake yesterday day 6 for C
await q(`insert into coin_checkins values ($1, public.vn_today() - 1, 6, 25)`, [C]);
r = await rpc(db, C, 'claim_daily_checkin', {});
ok(r.body.streakDay === 7 && r.body.claimed === 40, 'streak day 7 = 40', r.body);
// game
r = await rpc(db, B, 'start_game_session', { p_game: 'memory' });
const S = r.body.sessionId;
r = await rpc(db, B, 'finish_game_session', { p_session_id: S, p_score: 8 });
ok(r.status === 400 && r.body.message === 'TOO_FAST', 'game too fast');
await q(`update game_sessions set started_at = now() - interval '30 seconds' where id = $1`, [S]);
r = await rpc(db, B, 'finish_game_session', { p_session_id: S, p_score: 99 });
ok(r.status === 400, 'score over max');
r = await rpc(db, B, 'finish_game_session', { p_session_id: S, p_score: 8 });
ok(r.body.reward === 30, 'max reward 30', r.body);
r = await rpc(db, B, 'finish_game_session', { p_session_id: S, p_score: 8 });
ok(r.body.replayed === true, 'finish replay no double');
await rpc(db, B, 'start_game_session', { p_game: 'memory' }); await rpc(db, B, 'start_game_session', { p_game: 'memory' });
r = await rpc(db, B, 'start_game_session', { p_game: 'memory' });
ok(r.status === 409, '3 plays per day');
w = await rpc(db, B, 'get_my_wallet', {});
ok(w.body.balance === 40 && w.body.ledgerTotal === 40, 'B wallet = ledger', w.body.balance);
// RLS direct table read
const rls = await db.transaction(async tx => {
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: B })]);
  await tx.exec('set local role authenticated');
  return { w: (await tx.query('select count(*)::int n from wishlist_items')).rows[0].n, l: (await tx.query('select count(*)::int n from coin_ledger')).rows[0].n,
    v: (await tx.query('select count(*)::int n from vouchers')).rows[0].n };
});
ok(rls.w === 0 && rls.l === 2 && rls.v === 0, 'RLS own rows only', rls);
let secretRead = 'blocked';
try { await db.transaction(async tx => { await tx.exec('set local role authenticated'); await tx.query('select * from payment_provider_secrets'); secretRead = 'READ'; }); } catch {}
ok(secretRead === 'blocked', 'secrets not readable');

// SH05. Simulate the trusted writes of ghn-shipping and create-shipment locally.
const shipBuyer = await mk('shipper@example.test','Người nhận');
const shipLine = (await rpc(db,shipBuyer,'add_to_cart',{p_product_id:'2',p_kind:'retail',p_quantity:1})).body.items[0];
const shipment = {p_cart_item_ids:[shipLine.id],p_client_request_id:randomUUID(),
  p_shipping:{...ship,regionCode:'all',rawShippingFee:1,shippingFee:1,shippingDiscount:99999,
    trackingCode:'FAKE',ghnStatus:'delivered',fulfillmentStatus:'DELIVERED'}};
const trustedQuote = async (user,expiry='10 minutes') => (await q(`
  insert into shipping_quotes(user_id,item_ids,region_code,province_id,district_id,ward_code,subtotal,
    carrier,raw_fee,customer_fee,expected_delivery_at,expires_at)
  values ($1,$2,'all',204,1442,'00123',$3,'GHN',44500,34500,'2030-02-01',now()+$4::interval) returning id`,
  [user,[shipLine.id],shipLine.lineTotal,expiry]))[0].id;
for (const badId of [await trustedQuote(B),await trustedQuote(shipBuyer,'-1 minute'),randomUUID()]) {
  shipment.p_shipping.shippingQuoteId = badId;
  const bad = await rpc(db,shipBuyer,'place_order',shipment);
  ok(bad.status===409 && bad.body.message==='SHIPPING_QUOTE_EXPIRED','SH05 unknown, expired or wrong owner rejected',bad);
}
const qid = await trustedQuote(shipBuyer);
shipment.p_shipping.shippingQuoteId = qid;
const delivered = await rpc(db,shipBuyer,'place_order',shipment);
const so=delivered.body;
ok(delivered.status===200 && so.shippingFee===34500 && so.rawShippingFee===44500 && so.shippingDiscount===10000 &&
  so.total===shipLine.lineTotal+34500 && so.carrier==='GHN' && so.expectedDeliveryAt &&
  so.shipping.wardCode==='00123' && so.shipping.districtId===1442 && !so.trackingCode && !so.ghnStatus &&
  so.fulfillmentStatus==='UNFULFILLED','SH05 only trusted quote determines prices, address and status',delivered);
ok(!(await q('select id from shipping_quotes where id=$1',[qid])).length, 'SH05 quote consumed');
const replay=await rpc(db,shipBuyer,'place_order',shipment);
ok(replay.body.replayed && replay.body.id===so.id && replay.body.shippingDiscount===10000,'SH05 retry after quote consumed');
ok((await rpc(db,shipBuyer,'place_order',{...shipment,p_shipping:{...shipment.p_shipping,shippingQuoteId:randomUUID()}})).status===409,'SH05 cannot swap quote on replay');
ok((await q(`select not has_table_privilege('authenticated','shipping_quotes','insert') and
  not has_table_privilege('authenticated','shipping_quotes','select') and
  not has_column_privilege('authenticated','orders','tracking_code','update') and
  not has_column_privilege('authenticated','orders','raw_shipping_fee','update') as secure`))[0].secure,'SH05 buyer has no direct shipping writes');
let collision;
try { await q("update orders set tracking_code='ghn-test' where id=$1",[so.id]); } catch(e) { collision=e.code; }
ok(collision==='23505','SH05 waybill unique across orders');
ok((await rpc(db,shipBuyer,'get_order',{p_order_id:O2})).status!==200,'SH05 other buyers cannot read waybill');

// SH07 + SH09. Exercise the very same paid order through all three roles.
const shipShop = await mk('shipping-store@example.test','Kho thử nghiệm','seller');
const shippingArgs = {p_order_id:so.id};
const syncTarget = user => rpc(db,user,'shipping_sync_target',shippingArgs);
const advance = (user,status) => rpc(db,user,'update_order_fulfillment',{...shippingArgs,p_status:status});
const queue = (role,filter=null) => rpc(db,role,'admin_search_orders',{
  p_q:'qa-sh79',p_status:'PAID_DEMO',p_fulfillment:filter,p_limit:5,p_offset:0
});
const shopOrders = async () => (await rpc(db,shipShop,'seller_list_orders')).body.find(o=>o.id===so.id);
ok((await advance(ADM,'SHIPPING')).status===409,'SH07 unpaid cannot ship');
ok((await queue(shipBuyer)).status===403,'SH09 buyer cannot read queue');
await q("update orders set status='PAID_DEMO',paid_at=now() where id=$1",[so.id]);
ok((await syncTarget(shipBuyer)).status===409,'SH07 no GHN call without a waybill');
await q("update orders set tracking_code='QA-SH79',ghn_status='ready_to_pick' where id=$1",[so.id]);
ok((await syncTarget(B)).status===403 && (await advance(B,'SHIPPING')).status===403,'SH07 unrelated account blocked');
ok((await syncTarget(shipShop)).status===403,'SH07 unrelated shop blocked');
await q(`update stores set owner_id=$1 where id=(select store_id from products where id=$2)`,[shipShop,so.items[0].productId]);
ok((await syncTarget(shipShop)).status===200 && (await shopOrders()).canManageShipment,'SH07 seller access');
ok((await queue(shipShop)).status===403,'SH09 seller cannot read queue');
const queued=(await queue(ADM,'WAITING_PICKUP')).body;
ok(queued.total===1 && queued.items[0].shippingFee===34500 && queued.items[0].trackingCode==='QA-SH79','SH09 waybill search and paid filter',queued);
const versionOf=async user=>(await syncTarget(user)).body.version;
const carrierEvent=async (status,day,version=null)=> (await q(
  "select apply_ghn_status($1,'QA-SH79',$2,$3,$4) as event",
  [so.id,version||await versionOf(shipBuyer),status,'2030-04-'+String(day).padStart(2,'0')+'T00:00:00Z']))[0].event;
ok((await q(`select not has_function_privilege('authenticated','public.apply_ghn_status(text,text,text,text,timestamptz)','execute')
  and has_function_privilege('service_role','public.apply_ghn_status(text,text,text,text,timestamptz)','execute')
  and not has_function_privilege('anon','public.shipping_watch(text[])','execute') as allowed`))[0].allowed,
  'SH07 GHN updates are service only');
const beforeMove=await versionOf(ADM);
ok((await advance(shipShop,'SHIPPING')).body.shipmentSource==='SELLER','SH07 seller advances own order');
ok(!(await carrierEvent('delivered',3,beforeMove)).ok,'SH07 stale carrier response cannot overwrite concurrent change');
ok(!(await carrierEvent('unexpected',1)).ok,'SH07 reject unknown status');
ok((await carrierEvent('delivery_fail',2)).deliveryState==='DELIVERY_FAILED','SH07 failed delivery not returned');
ok(!(await carrierEvent('delivering',1)).ok,'SH07 reject older observation within shipping stage');
ok((await carrierEvent('delivering',3)).deliveryState==='SHIPPING','SH07 redelivery');
ok((await queue(ADM,'WAITING_PICKUP')).body.total===0,'SH09 completed pickup leaves waiting queue');
ok((await carrierEvent('returning',4)).deliveryState==='RETURNING','SH07 return in progress');
ok((await advance(ADM,'DELIVERED')).status===409,'SH07 no false delivery during return');
ok((await carrierEvent('returned',5)).deliveryState==='RETURNED','SH07 returned');
ok((await carrierEvent('returned',5)).ok && !(await carrierEvent('delivered',6)).ok,'SH07 replay and terminal protections');
const shippedViews=[(await rpc(db,shipBuyer,'get_order',shippingArgs)).body,await shopOrders(),(await queue(ADM,'RETURNED')).body.items[0]];
ok(shippedViews.every(o=>o.deliveryState==='RETURNED' && o.trackingCode==='QA-SH79' && o.shippingFee===34500 &&
  o.total===so.total && o.status==='PAID_DEMO' && o.shippingVersion===shippedViews[0].shippingVersion),'SH07 views agree, no repricing or automatic refund');
ok((await q("select count(*)::int as n from notifications where event_id=$1",['order:'+so.id+':ship:RETURNED']))[0].n===1,
  'SH07 duplicate carrier response sends one notification');
// The seed ships all products from the same official store. Give one item a second store.
await q("insert into stores(name,slug) values ('Shop phụ','sh79-other-store')");
await q("update products set store_id=(select id from stores where slug='sh79-other-store') where id='1'");
await q(`insert into order_items(order_id,product_id,kind,quantity,product_name,retail_price_snapshot,group_price_snapshot,unit_price,line_total)
  select $1,id,'retail',1,name,retail_price,group_price,retail_price,retail_price from products
  where store_id<>(select store_id from products where id=$2) limit 1`,[so.id,so.items[0].productId]);
const shared=await shopOrders();
ok(shared.items.length===1 && shared.canManageShipment===false && !shared.shipping && !shared.payment &&
  (await advance(shipShop,'RETURNED')).status===403 && (await syncTarget(shipShop)).status===403,
  'SH07 shared order restricted to own products, managed by Admin',shared);

// GHN terminal exceptions stop dispatch, without changing the payment status.
for (const [code,state] of [['cancel','CARRIER_CANCELLED'],['lost','EXCEPTION'],['damage','EXCEPTION'],['scrap','EXCEPTION'],['exception','EXCEPTION']]) {
  const tid='WBQA79'+code.toUpperCase();
  await q(`insert into orders(id,user_id,status,subtotal,total,client_request_id,carrier,tracking_code,fulfillment_status,ghn_status)
    values($1,$2,'PAID_DEMO',100000,100000,gen_random_uuid(),'GHN',$1,'WAITING_PICKUP','ready_to_pick')`,[tid,shipBuyer]);
  const applyEvent = async status => (await q(`select apply_ghn_status(id,tracking_code,shipping_version(o),$2,clock_timestamp()) as e
    from orders o where id=$1`,[tid,status]))[0].e;
  ok((await applyEvent(code)).deliveryState===state && !(await applyEvent('delivered')).ok &&
     (await rpc(db,ADM,'update_order_fulfillment',{p_order_id:tid,p_status:'SHIPPING'})).status===409 &&
     (await rpc(db,shipBuyer,'get_order',{p_order_id:tid})).body.status==='PAID_DEMO','SH07 terminal '+code);
}

console.log(`\n${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
