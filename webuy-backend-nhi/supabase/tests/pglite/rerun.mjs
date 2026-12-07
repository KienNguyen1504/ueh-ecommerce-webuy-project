import { boot } from './run.mjs';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
const db = await boot();
const dir = fileURLToPath(new URL('../../migrations/', import.meta.url));
for (const f of readdirSync(dir).sort()) { await db.exec(readFileSync(dir + f, 'utf8')); }
await db.exec(readFileSync(fileURLToPath(new URL('../../seed.sql', import.meta.url)), 'utf8'));
console.log('rerun ok', (await db.query("select count(*) from pg_proc where proname in ('place_order','search_products','voucher_discount_for','checkout_pricing')")).rows);
