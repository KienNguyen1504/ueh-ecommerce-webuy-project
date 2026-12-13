// P1-05 (Hưng): Wishlist theo tài khoản (2 thiết bị dùng chung DB) và đánh giá có điều kiện mua.
// Chạy: cd webuy-backend-nhi/supabase/tests/pglite && npm install && node test-p1-05.mjs
import { boot, rpc } from './run.mjs';
const db = await boot();
let pass = 0, failN = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { failN++; console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const mk = async (email, role = 'buyer') => {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"full_name":"Người Thử"}') returning id`, [email]))[0].id;
  if (role !== 'buyer') await q('update profiles set role = $1 where id = $2', [role, id]);
  return id;
};
const ADM = await mk('rv-admin@x.vn', 'admin'), BUY = await mk('rv-buyer@x.vn'), NOB = await mk('rv-nobuy@x.vn');
const order = async (id, user, status, product) => {
  await q(`insert into orders(id,user_id,status,subtotal,total,client_request_id,paid_at) values($1,$2,$3,100000,100000,gen_random_uuid(),now())`, [id, user, status]);
  await q(`insert into order_items(order_id,product_id,kind,product_name,retail_price_snapshot,group_price_snapshot,unit_price,quantity,line_total)
           values($1,$2,'retail','SP thử',100000,100000,100000,1,100000)`, [id, product]);
};

// Wishlist: thêm ở "thiết bị 1", đọc ở "thiết bị 2" cùng tài khoản; người khác không thấy.
ok((await rpc(db, BUY, 'set_wishlist', { p_product_id: '5', p_saved: true })).status === 200, 'wishlist add');
ok((await rpc(db, BUY, 'get_my_wishlist', {})).body.some(x => String(x.productId ?? x.id ?? x) === '5' || JSON.stringify(x).includes('"5"')), 'second device reads same wishlist');
ok((await rpc(db, NOB, 'get_my_wishlist', {})).body.length === 0, 'other account sees nothing');
await rpc(db, BUY, 'set_wishlist', { p_product_id: '5', p_saved: false });
ok((await rpc(db, BUY, 'get_my_wishlist', {})).body.length === 0, 'remove syncs');

// Đánh giá
let r = await rpc(db, NOB, 'list_product_reviews', { p_product_id: '2' });
ok(r.status === 200 && r.body.canReview === false, 'no purchase: cannot review');
ok((await rpc(db, NOB, 'save_my_review', { p_product_id: '2', p_rating: 5 })).status === 403, 'no purchase: save 403');
await order('RV-PEND', NOB, 'PENDING', '2');
ok((await rpc(db, NOB, 'save_my_review', { p_product_id: '2', p_rating: 5 })).status === 403, 'unpaid order: save 403');
await order('RV-CXL', NOB, 'CANCELLED', '2');
ok((await rpc(db, NOB, 'list_product_reviews', { p_product_id: '2' })).body.canReview === false, 'cancelled order: cannot review');

await order('RV-PAID', BUY, 'PAID_DEMO', '2');
r = await rpc(db, BUY, 'list_product_reviews', { p_product_id: '2' });
ok(r.body.canReview === true && r.body.myReview === null, 'paid buyer can review');
ok((await rpc(db, BUY, 'save_my_review', { p_product_id: '2', p_rating: 0 })).status === 400, 'rating 0 rejected');
ok((await rpc(db, BUY, 'save_my_review', { p_product_id: '2', p_rating: 3, p_content: 'x'.repeat(1001) })).status === 400, 'too long rejected');
r = await rpc(db, BUY, 'save_my_review', { p_product_id: '2', p_rating: 3, p_content: 'Tạm ổn' });
ok(r.status === 200 && r.body.count === 1 && r.body.average == 3 && r.body.items[0].mine === true, 'review saved', r.body);
r = await rpc(db, BUY, 'save_my_review', { p_product_id: '2', p_rating: 5, p_content: 'Sửa lại: rất tốt' });
ok(r.body.count === 1 && r.body.average == 5 && r.body.myReview.content === 'Sửa lại: rất tốt', 'edit keeps one review', r.body);
r = await rpc(db, NOB, 'list_product_reviews', { p_product_id: '2' });
ok(r.body.items.length === 1 && r.body.items[0].mine === false && !JSON.stringify(r.body.items[0]).includes('rv-buyer'), 'others see masked review', r.body.items);
ok((await rpc(db, NOB, 'delete_my_review', { p_product_id: '2' })).body.count === 1, 'cannot delete others review');

const rid = (await q(`select id from product_reviews where user_id=$1`, [BUY]))[0].id;
ok((await rpc(db, BUY, 'admin_set_review_status', { p_review_id: rid, p_status: 'hidden' })).status === 403, 'buyer cannot hide');
ok((await rpc(db, ADM, 'admin_set_review_status', { p_review_id: rid, p_status: 'hidden' })).status === 200, 'admin hides');
r = await rpc(db, BUY, 'save_my_review', { p_product_id: '2', p_rating: 4, p_content: 'Sửa khi bị ẩn' });
ok(r.body.count === 0 && r.body.myReview.status === 'hidden', 'editing does not unhide', r.body);
r = await rpc(db, BUY, 'delete_my_review', { p_product_id: '2' });
ok(r.status === 200 && r.body.myReview === null, 'owner deletes own review');

await q(`update orders set fulfillment_status='DELIVERED' where id='RV-PAID'`);
await q(`update orders set status='REFUNDED_DEMO' where id='RV-PAID'`);
ok((await rpc(db, BUY, 'list_product_reviews', { p_product_id: '2' })).body.canReview === false, 'refunded order: cannot review');
ok((await rpc(db, null, 'save_my_review', { p_product_id: '2', p_rating: 5 })).status !== 200, 'anon cannot review');

console.log(`\nP1-05: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
