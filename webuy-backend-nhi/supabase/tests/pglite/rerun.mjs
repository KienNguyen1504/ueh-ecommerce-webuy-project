import assert from 'node:assert/strict';
import { boot, rpc } from './run.mjs';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
const db = await boot();
const user = async email => (await db.query(
  'insert into auth.users(email) values ($1) returning id', [email]
)).rows[0].id;
const buyer = await user('buyer-replay@example.test');
const seller = await user('shop-replay@example.test');
assert.equal((await rpc(db, seller, 'register_seller', { p_name: 'Replay shop' })).status, 200);
async function bid(actor, action, input = {}, status = 200) {
  const result = await rpc(db, actor, 'webuy_bids', { p_action: action, p_input: input });
  assert.equal(result.status, status, action + ' ' + JSON.stringify(result.body));
  return result.body;
}

// Keep both a selected offer and an open request through a full schema + seed replay.
const demand = { people: 3, targetPrice: 250000, deadline: new Date(Date.now() + 3600000).toISOString() };
const { id: locked } = await bid(buyer, 'create', { ...demand, productType: 'Áo xanh' });
const { id: open } = await bid(buyer, 'create', { ...demand, productType: 'Áo trắng' });
const quote = { price: 235000, leadTime: 2, note: 'Giao đủ ba áo' };
for (const id of [locked, open]) await bid(seller, 'offer', { id, ...quote });
const list = async () => (await bid(buyer, 'list')).sort((a, b) => a.id.localeCompare(b.id));
const chosen = (await list()).find(row => row.id === locked).quotes[0].id;
await bid(buyer, 'accept', { id: locked, quoteId: chosen });
const before = await list();
assert.equal(before.length, 2);
assert.equal(before.find(row => row.id === locked).acceptedQuoteId, chosen);
assert.equal(before.find(row => row.id === open).status, 'open');

const dir = fileURLToPath(new URL('../../migrations/', import.meta.url));
for (const f of readdirSync(dir).sort()) { await db.exec(readFileSync(dir + f, 'utf8')); }
await db.exec(readFileSync(fileURLToPath(new URL('../../seed.sql', import.meta.url)), 'utf8'));
assert.deepEqual(await list(), before);
const [checks] = (await db.query(`
  select
    (select count(*)::int from pg_constraint where contype = 'f'
       and conrelid = 'public.buyer_demands'::regclass
       and confrelid = 'public.seller_offers'::regclass) as fk_count,
    (select count(*)::int from pg_tables where schemaname = 'public'
       and tablename in ('buyer_demands','seller_offers') and rowsecurity) as rls_count,
    has_function_privilege('anon','public.webuy_bids(text,jsonb)','execute') as guest
`)).rows;
assert.deepEqual(checks, { fk_count: 1, rls_count: 2, guest: false });
await bid(seller, 'offer', { id: locked, ...quote }, 409);
const openQuote = before.find(row => row.id === open).quotes[0].id;
await bid(buyer, 'accept', { id: open, quoteId: openQuote });
assert.equal((await list()).find(row => row.id === open).acceptedQuoteId, openQuote);
console.log('PASS replay preserves both requests, offers, selection, FK, RLS and RPC permissions');
console.log('rerun ok', (await db.query("select count(*) from pg_proc where proname in ('place_order','search_products','voucher_discount_for','checkout_pricing')")).rows);
await db.close();
