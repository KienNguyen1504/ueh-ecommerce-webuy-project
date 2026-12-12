// P1-03 (Hưng): admin_dashboard theo khoảng thời gian, khớp số đơn thật trong DB.
// Chạy: cd webuy-backend-nhi/supabase/tests/pglite && npm install && node test-p1-03.mjs
import { boot, rpc } from './run.mjs';
const db = await boot();
let pass = 0, failN = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { failN++; console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const mk = async (email, role = 'buyer') => {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id`, [email]))[0].id;
  if (role !== 'buyer') await q('update profiles set role = $1 where id = $2', [role, id]);
  return id;
};
const ADM = await mk('kpi-admin@x.vn', 'admin'), B1 = await mk('kpi-b1@x.vn'), B2 = await mk('kpi-b2@x.vn');

// Mốc: 10/12/2026 12:00 giờ VN = 05:00Z.
const T = Date.parse('2026-12-10T05:00:00Z'), D = 86400000, at = ms => new Date(ms).toISOString();
const order = async (id, user, status, total, created, paid = null, ful = 'UNFULFILLED') => {
  await q(`insert into orders(id,user_id,status,subtotal,total,client_request_id,created_at,paid_at,fulfillment_status)
           values($1,$2,$3,$4,$4,gen_random_uuid(),$5,$6,$7)`, [id, user, status, total, created, paid, ful]);
  await q(`insert into order_items(order_id,product_id,kind,product_name,retail_price_snapshot,group_price_snapshot,unit_price,quantity,line_total)
           values($1,'1','retail','Balo canvas Everyday',$2,$2,$2,1,$2)`, [id, total]);
};
await order('KPI1', B1, 'PAID_DEMO', 100000, at(T - 2 * D), at(T - 2 * D + 60000), 'WAITING_PICKUP');
await order('KPI2', B2, 'PAID_DEMO', 200000, at(T - 1 * D), null, 'SHIPPING');            // thiếu paid_at
await order('KPI3', B1, 'PAID_DEMO', 300000, at(T), at(T), 'DELIVERED');
await order('KPI4', B2, 'CANCELLED', 999000, at(T - D));
await order('KPI5', B1, 'REFUNDED_DEMO', 150000, at(T - D), at(T - D));
await order('KPI6', B1, 'PENDING', 50000, at(T));
await order('KPI-OLD', B2, 'PAID_DEMO', 70000, at(T - 5 * D), at(T - 5 * D));              // kỳ trước
await order('KPI-OUT', B2, 'PAID_DEMO', 5000000, at(T - 40 * D), at(T - 40 * D));          // ngoài cả hai kỳ

const from = at(T - 3 * D), to = at(T + D);  // 4 ngày: 07/12 12:00 → 11/12 12:00 giờ VN
let r = await rpc(db, ADM, 'admin_dashboard', { p_from: from, p_to: to });
const d = r.body;
ok(r.status === 200, 'admin reads dashboard', r.body);
ok(d.revenue === 600000, 'revenue = paid orders in range, incl. missing paid_at', d.revenue);
ok(d.paidOrders === 3 && d.avgOrderValue === 200000, 'paid orders and AOV', [d.paidOrders, d.avgOrderValue]);
ok(d.previousRevenue === 70000, 'previous period revenue', d.previousRevenue);
ok(d.orders.total === 6 && d.orders.paid === 3 && d.orders.cancelled === 1 && d.orders.refunded === 1 && d.orders.pending === 1,
  'order counts by status', d.orders);
ok(d.orders.waitingPickup === 1 && d.orders.shipping === 1 && d.orders.delivered === 1, 'fulfillment counts', d.orders);
ok(d.customers === 2, 'distinct customers', d.customers);
ok(Array.isArray(d.series) && d.series.length === 5, '5 calendar days (VN) in series', d.series);
const day = k => d.series.find(s => s.date.startsWith(k)) || {};
ok(day('2026-12-08').revenue === 100000 && day('2026-12-09').revenue === 200000 && day('2026-12-10').revenue === 300000,
  'daily revenue by VN date', d.series);
ok(d.series.reduce((s, x) => s + Number(x.revenue), 0) === d.revenue, 'series sums to revenue');
ok(d.series.reduce((s, x) => s + Number(x.orders), 0) === d.orders.total, 'series order count sums to total');
ok(d.bestSellers[0].quantity === 3 && d.bestSellers[0].revenue === 600000, 'best sellers in range', d.bestSellers);

// Khoảng chỉ chứa 1 ngày (10/12 giờ VN)
r = await rpc(db, ADM, 'admin_dashboard', { p_from: '2026-12-09T17:00:00Z', p_to: '2026-12-10T17:00:00Z' });
ok(r.body.revenue === 300000 && r.body.orders.total === 2 && r.body.series.length === 1, 'single VN day', r.body);
ok(r.body.previousRevenue === 200000, 'previous day uses missing paid_at fallback', r.body.previousRevenue);

// Mặc định 30 ngày vẫn chạy khi không truyền tham số
r = await rpc(db, ADM, 'admin_dashboard', {});
ok(r.status === 200 && r.body.series.length >= 30, 'default 30 days', r.body.series?.length);

// Kiểm tra quyền & khoảng thời gian sai
ok((await rpc(db, B1, 'admin_dashboard', {})).status === 403, 'buyer gets 403');
ok((await rpc(db, null, 'admin_dashboard', {})).status !== 200, 'anon blocked');
ok((await rpc(db, ADM, 'admin_dashboard', { p_from: to, p_to: from })).status === 400, 'reversed range 400');
ok((await rpc(db, ADM, 'admin_dashboard', { p_from: '2025-01-01T00:00:00Z', p_to: '2026-12-01T00:00:00Z' })).status === 400, 'range > 366 days 400');

console.log(`\nP1-03: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
