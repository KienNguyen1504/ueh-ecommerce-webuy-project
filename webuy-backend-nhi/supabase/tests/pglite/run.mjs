import { PGlite } from '@electric-sql/pglite';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const SUP = fileURLToPath(new URL('../..', import.meta.url));
export async function boot({ seed = true } = {}) {
  const db = new PGlite({ extensions: { unaccent, pgcrypto } });
  await db.exec(readFileSync(join(SUP, 'tests/00_local_supabase_stub.sql'), 'utf8'));
  for (const f of readdirSync(join(SUP, 'migrations')).sort()) {
    try { await db.exec(readFileSync(join(SUP, 'migrations', f), 'utf8')); }
    catch (e) { console.error('FAIL', f, e.message); throw e; }
  }
  if (seed) await db.exec(readFileSync(join(SUP, 'seed.sql'), 'utf8'));
  return db;
}
// call RPC as user
export async function rpc(db, user, fn, args = {}) {
  const keys = Object.keys(args);
  const params = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  const vals = keys.map(k => { const v = args[k]; return (v && typeof v === 'object' && !Array.isArray(v)) ? JSON.stringify(v) : v; });
  try {
    return await db.transaction(async tx => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [user ? JSON.stringify({ sub: user }) : '{}']);
      await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`);
      const r = await tx.query(`select public.${fn}(${params}) as r`, vals);
      return { status: 200, body: r.rows[0].r };
    });
  } catch (e) {
    const code = e.code || '';
    if (code.startsWith('PT')) return { status: Number(code.slice(2)), body: { message: e.message, details: e.detail } };
    if (code === '42501') return { status: 401, body: { message: e.message } };
    console.log('SQLERR', fn, e.message, e.where); return { status: 500, body: { message: e.message } };
    throw e;
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = await boot();
  console.log((await db.query('select count(*) from products')).rows);
  console.log((await rpc(db, null, 'search_products', {})).body.total);
}
