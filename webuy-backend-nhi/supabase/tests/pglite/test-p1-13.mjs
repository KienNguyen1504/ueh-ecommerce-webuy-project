// Offline checks of documented access controls on a fresh migration replay only.
import assert from 'node:assert/strict';
import { boot, rpc } from './run.mjs';
import { readFileSync } from 'node:fs';
const db = await boot();
const query = async sql => (await db.query(sql)).rows;
const tables = await query("select tablename,rowsecurity from pg_tables where schemaname='public'");
assert.ok(tables.length && tables.every(t=>t.rowsecurity));
console.log('PASS RLS',tables.length);
for (const role of ['anon','authenticated']) {
  const rights = await query("select has_table_privilege('"+role+"','public.payment_provider_secrets','SELECT') as can_read");
  assert.equal(rights[0].can_read,false);
  const granted = await query("select proname from pg_proc where pronamespace='public'::regnamespace and proname in ('record_gateway_result','payment_callback') and has_function_privilege('"+role+"',oid,'execute')");
  assert.equal(granted.length,0);
}
console.log('PASS provider keys and callbacks restricted');
const users = await query("insert into auth.users(email) values('user1@example.test'),('user2@example.test') returning id");
const [a,b]=users.map(u=>u.id);
const added=await rpc(db,a,'add_to_cart',{p_product_id:'7'});
assert.equal(added.status,200);
assert.equal(added.body.items.length,1);
assert.equal((await rpc(db,b,'get_cart')).body.items.length,0);
assert.equal((await rpc(db,a,'admin_search_users')).status,403);
assert.equal((await rpc(db,null,'search_products',{p_q:'a'.repeat(101)})).status,400);
console.log('PASS cart isolation, admin role, length cap');
const item=async()=> (await query("select category_id from products where id='7'"))[0].category_id;
assert.equal(await item(),'thiet-bi-dien-tu');
const fix=readFileSync(new URL('../../migrations/20261213000500_hung_headphones_category.sql',import.meta.url),'utf8');
await db.exec("update products set category_id='thiet-bi-gia-dung' where id='7'");
assert.equal((await db.query(fix)).affectedRows,1);
assert.equal(await item(),'thiet-bi-dien-tu');
assert.equal((await db.query(fix)).affectedRows,0);
console.log('PASS category correction once, replay changes zero');
await db.close();
