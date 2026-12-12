// P2-08 (Hưng): chat nhóm mua trên Supabase — chỉ thành viên đọc/gửi, chống gửi trùng, chặn khi nhóm đóng.
// Chạy: cd webuy-backend-nhi/supabase/tests/pglite && npm install && node test-p2-08.mjs
import { boot, rpc } from './run.mjs';
import { randomUUID } from 'node:crypto';
const db = await boot();
let pass = 0, failN = 0;
const ok = (cond, name, extra) => { if (cond) pass++; else { failN++; console.log('FAIL:', name, extra !== undefined ? JSON.stringify(extra).slice(0, 600) : ''); } };
const q = async (s, p) => (await db.query(s, p)).rows;
const mk = async (email, name) => (await q(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, JSON.stringify({ full_name: name })]))[0].id;
const A = await mk('chat-a@x.vn', 'Nguyễn An'), B = await mk('chat-b@x.vn', 'Trần Bình'), C = await mk('chat-c@x.vn', 'Lê Chi');

let r = await rpc(db, A, 'create_buying_group', { p_product_id: '5', p_region_code: 'hcm', p_duration_hours: 24, p_request_key: randomUUID() });
const G = r.body.group.id;
ok(r.status === 200, 'group created', r.body);
r = await rpc(db, B, 'join_buying_group', { p_group_id: G, p_request_key: randomUUID() });
ok(r.status === 200, 'B joins', r.body);

// Người tạo (A) và thành viên (B) chat được; người ngoài (C) và khách thì không.
r = await rpc(db, A, 'list_group_messages', { p_group_id: G });
ok(r.status === 200 && r.body.items.length === 0 && r.body.canSend === true, 'creator opens empty chat', r.body);
const k1 = randomUUID();
r = await rpc(db, A, 'send_group_message', { p_group_id: G, p_body: '  Chào cả nhóm <b>!</b>  ', p_request_id: k1 });
ok(r.status === 200 && r.body.duplicate === false, 'creator sends', r.body);
r = await rpc(db, A, 'send_group_message', { p_group_id: G, p_body: 'Chào cả nhóm <b>!</b>', p_request_id: k1 });
ok(r.body.duplicate === true, 'retry with same request id does not duplicate', r.body);
r = await rpc(db, B, 'send_group_message', { p_group_id: G, p_body: 'Mình vào rồi', p_request_id: randomUUID() });
ok(r.status === 200, 'member sends', r.body);
r = await rpc(db, B, 'list_group_messages', { p_group_id: G });
ok(r.body.items.length === 2 && r.body.items[0].name === 'N***n' && r.body.items[1].name === 'Bạn' && r.body.items[1].mine === true
  && r.body.items[0].text === 'Chào cả nhóm <b>!</b>' && r.body.items[0].creator === true, 'member reads masked history', r.body.items);
ok(!JSON.stringify(r.body).includes('@x.vn'), 'no email leaked');
const first = r.body.items[0].id;
r = await rpc(db, B, 'list_group_messages', { p_group_id: G, p_after_id: first });
ok(r.body.items.length === 1, 'incremental fetch after id');
ok((await rpc(db, C, 'list_group_messages', { p_group_id: G })).status === 403, 'outsider cannot read');
ok((await rpc(db, C, 'send_group_message', { p_group_id: G, p_body: 'spam', p_request_id: randomUUID() })).status === 403, 'outsider cannot send');
ok((await rpc(db, null, 'list_group_messages', { p_group_id: G })).status !== 200, 'anon cannot read');
ok((await rpc(db, A, 'send_group_message', { p_group_id: G, p_body: '   ', p_request_id: randomUUID() })).status === 400, 'empty rejected');
ok((await rpc(db, A, 'send_group_message', { p_group_id: G, p_body: 'x'.repeat(1001), p_request_id: randomUUID() })).status === 400, 'too long rejected');
ok((await rpc(db, A, 'list_group_messages', { p_group_id: randomUUID() })).status === 404, 'unknown group 404');

// Bảng không đọc trực tiếp được bằng quyền authenticated.
let direct;
try { await db.transaction(async tx => { await tx.exec(`set local role authenticated`); await tx.query('select * from public.group_messages'); }); direct = 'allowed'; }
catch (e) { direct = e.code; }
ok(direct === '42501', 'no direct table access', direct);

// Nhóm bị hủy: vẫn đọc lịch sử, không gửi thêm.
await q(`update buying_groups set status='CANCELLED', closed_at=now(), locked_at=null where id=$1`, [G]);
r = await rpc(db, A, 'list_group_messages', { p_group_id: G });
ok(r.status === 200 && r.body.canSend === false, 'closed group read-only', r.body.canSend);
ok((await rpc(db, A, 'send_group_message', { p_group_id: G, p_body: 'còn ai không', p_request_id: randomUUID() })).status === 409, 'closed group blocks send');

console.log(`\nP2-08: ${pass} passed, ${failN} failed`);
process.exit(failN ? 1 : 0);
