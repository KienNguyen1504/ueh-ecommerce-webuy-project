// P2-10 (Hưng): analytics tự lưu — ghi sự kiện có kiểm tra, chống spam, chỉ admin xem báo cáo.
// Chạy: cd webuy-backend-nhi/supabase/tests/pglite && npm install && node test-p2-10.mjs
import { boot, rpc } from './run.mjs';
import { randomUUID } from 'node:crypto';
const db = await boot();
let pass = 0, failN = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { failN++; console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const mk = async (email, role = 'buyer') => {
  const id = (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id`, [email]))[0].id;
  if (role !== 'buyer') await q('update profiles set role = $1 where id = $2', [role, id]);
  return id;
};
const ADM = await mk('an-admin@x.vn', 'admin'), U = await mk('an-user@x.vn');
const S1 = randomUUID(), S2 = randomUUID();
const t = (user, args) => rpc(db, user, 'track_event', args);

ok((await t(null, { p_event: 'page_view', p_session_id: S1, p_path: 'index.html' })).body === true, 'guest page view');
ok((await t(null, { p_event: 'product_view', p_session_id: S1, p_product_id: '3' })).body === true, 'guest product view');
ok((await t(U, { p_event: 'product_view', p_session_id: S2, p_product_id: '3' })).body === true, 'user product view');
ok((await t(U, { p_event: 'product_view', p_session_id: S2, p_product_id: '5' })).body === true, 'user product view 2');
ok((await t(U, { p_event: 'search', p_session_id: S2, p_term: '  Balo <script>' })).body === true, 'search term');
ok((await t(null, { p_event: 'page_view', p_session_id: S2, p_path: 'products.html?q=<x>' })).body === true, 'path sanitized');
ok((await t(null, { p_event: 'hack', p_session_id: S1 })).body === false, 'unknown event rejected');
ok((await t(null, { p_event: 'product_view', p_session_id: S1, p_product_id: '999' })).body === false, 'unknown product rejected');
ok((await t(null, { p_event: 'search', p_session_id: S1, p_term: '   ' })).body === false, 'empty search rejected');
ok((await t(null, { p_event: 'page_view', p_session_id: null })).body === false, 'missing session rejected');

const rows = await q(`select * from analytics_events order by id`);
ok(rows.find(r => r.event === 'search').term === 'balo script', 'term lowercased & stripped', rows.find(r => r.event === 'search'));
ok(rows.find(r => r.path && r.path.startsWith('products')).path === 'products.htmlqx', 'path stripped of query chars', rows.map(r => r.path));
ok(rows.filter(r => r.user_id).length === 3 && rows.find(r => r.session_id === S1).user_id === null, 'user id only when signed in');

// Chống spam: 60 sự kiện/phút/phiên
const S3 = randomUUID();
let accepted = 0;
for (let i = 0; i < 65; i++) if ((await t(null, { p_event: 'page_view', p_session_id: S3, p_path: 'index.html' })).body === true) accepted++;
ok(accepted === 60, 'rate limit 60/min/session', accepted);

// Bảng không đọc/ghi trực tiếp
for (const role of ['anon', 'authenticated']) {
  let code = 'allowed';
  try { await db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query('select * from public.analytics_events'); }); }
  catch (e) { code = e.code; }
  ok(code === '42501', `${role} cannot read table directly`, code);
}

// Báo cáo admin
await q(`insert into orders(id,user_id,status,subtotal,total,client_request_id,paid_at) values('AN1',$1,'PAID_DEMO',100000,100000,gen_random_uuid(),now()),('AN2',$1,'CANCELLED',50000,50000,gen_random_uuid(),null)`, [U]);
let r = await rpc(db, ADM, 'admin_analytics', {});
const a = r.body;
ok(r.status === 200, 'admin report', a);
ok(a.pageViews === 62 && a.productViews === 3 && a.searches === 1 && a.sessions === 3 && a.signedInSessions === 1, 'totals', a);
ok(a.funnel.viewSessions === 2 && a.funnel.ordered >= 2 && a.funnel.paid >= 1, 'funnel', a.funnel);
ok(a.topProducts[0].productId === '3' && a.topProducts[0].views === 2 && a.topProducts[0].sessions === 2, 'top products', a.topProducts);
ok(a.topSearches[0].term === 'balo script', 'top searches', a.topSearches);
ok(a.topPages[0].path === 'index.html' && a.topPages[0].views === 61, 'top pages', a.topPages);
ok(a.series.length >= 30 && a.series.reduce((s, x) => s + Number(x.pageViews), 0) === 62, 'daily series sums', a.series.length);
ok((await rpc(db, U, 'admin_analytics', {})).status === 403, 'buyer 403');
ok((await rpc(db, null, 'admin_analytics', {})).status !== 200, 'anon blocked');
ok((await rpc(db, ADM, 'admin_analytics', { p_from: '2026-12-10T00:00:00Z', p_to: '2026-12-01T00:00:00Z' })).status === 400, 'bad range 400');

console.log(`\nP2-10: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
