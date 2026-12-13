// P0-06. Disposable PGlite instance only. No connection to hosted Supabase.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boot } from './run.mjs';

const db = await boot({ seed: false });
const migration = readFileSync(new URL('../../migrations/20261213000600_hung_orders_shipping_metadata.sql', import.meta.url), 'utf8');
const rows = async sql => (await db.query(sql)).rows;
const fields = 'shipping_carrier, shipping_status, shipping_updated_at';
async function checkColumns() {
  const columns = await rows(`
    select column_name, data_type, is_nullable, column_default
    from information_schema.columns
    where table_schema='public' and table_name='orders'
      and column_name in ('shipping_carrier','shipping_status','shipping_updated_at')
    order by column_name`);
  assert.deepEqual(columns.map(c => Object.values(c)), [
    ['shipping_carrier', 'text', 'YES', "'GHN'::text"],
    ['shipping_status', 'text', 'YES', "'pending_shipment'::text"],
    ['shipping_updated_at', 'timestamp with time zone', 'YES', 'now()']
  ]);
}

try {
  await checkColumns();
  // Reconstruct a pre-migration table only inside the disposable database.
  await db.exec(`
    alter table public.orders drop column shipping_carrier,
      drop column shipping_status, drop column shipping_updated_at;
    with buyer as (insert into auth.users(email) values ('p006@example.test') returning id)
    insert into public.orders(id,user_id,subtotal,total,client_request_id)
      select 'before',id,120000,120000,gen_random_uuid() from buyer;
  `);
  await db.exec(migration);
  await checkColumns();
  assert.deepEqual(await rows('select ' + fields + ' from public.orders'), [
    {shipping_carrier:null, shipping_status:null, shipping_updated_at:null}
  ]);
  await db.exec(`
    insert into public.orders(id,user_id,subtotal,total,client_request_id)
      select 'after',user_id,120000,120000,gen_random_uuid() from public.orders where id='before';
  `);
  const [order] = await rows("select " + fields + " from public.orders where id='after'");
  assert.equal(order.shipping_carrier, 'GHN');
  assert.equal(order.shipping_status, 'pending_shipment');
  assert.ok(order.shipping_updated_at);
  await db.exec("update public.orders set shipping_status='delivered', shipping_carrier='other' where id='after'");
  const before = await rows('select * from public.orders order by id');
  await db.exec(migration);
  await checkColumns();
  assert.deepEqual(await rows('select * from public.orders order by id'), before);
  console.log('PASS P0-06 fresh install, existing orders, new defaults and replay');
} finally {
  await db.close();
}
