import {PGlite} from '@electric-sql/pglite'
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto'
import {unaccent} from '@electric-sql/pglite/contrib/unaccent'
import fs from 'node:fs'
const db=new PGlite({extensions:{pgcrypto,unaccent}})
const root='webuy-backend-nhi/supabase/'
for(const f of ['tests/00_local_supabase_stub.sql',...fs.readdirSync(root+'migrations').sort().map(x=>'migrations/'+x)]){
try{await db.exec(fs.readFileSync(root+f,'utf8'))}catch(e){console.log(f,e.message,e.detail,e.where);process.exit(1)}}
console.log('migrations OK')
import assert from 'node:assert/strict'
const q=async(sql,args=[])=>(await db.query(sql,args)).rows[0]?.v
const login=async id=>q("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:id})])
const bid=(action,input={})=>q('select public.webuy_bids($1,$2) v',[action,JSON.stringify(input)])
try{
const [a,b,c]=(await db.query("insert into auth.users(email) values ('a@test.io'),('b@test.io'),('c@test.io') returning id")).rows.map(x=>x.id)
await q("update public.profiles set role='seller' where id=$1",[b])
await q("insert into public.stores(owner_id,name,slug) values ($1,'Shop B','shop-b')",[b])
await db.exec('set role authenticated')
await assert.rejects(bid('list'))
await login(a)
const input={productType:'Balo',people:5,targetPrice:200000,deadline:new Date(Date.now()+86400000).toISOString()}
const {id}=await bid('create',input)
const other=await bid('create',input)
const offer={id,price:170000,leadTime:2}
await assert.rejects(bid('offer',offer))
await login(c); await assert.rejects(bid('offer',offer))
await login(b); await bid('offer',offer)
const find=async()=> (await bid('list')).find(x=>x.id===id).quotes[0].id
const old=await find()
await bid('offer',{...offer,price:150000})
const quoteId=await find()
await assert.rejects(bid('accept',{id,quoteId}))
await login(a)
await assert.rejects(bid('accept',{id,quoteId:old}))
await assert.rejects(bid('accept',{id:other.id,quoteId}))
await bid('accept',{id,quoteId})
await assert.rejects(bid('accept',{id,quoteId}))
await login(b);await assert.rejects(bid('offer',offer))
console.log('auction OK')
await login(a)
const wallet=await q('select public.claim_daily_checkin() v')
assert.equal(wallet.claimed,10)
await assert.rejects(q('select public.claim_daily_checkin()'))
for(const [kind,score] of [['memory',8],['catch',30]]){
const start=()=>q('select public.start_game_session($1) v',[kind])
const game=await start()
const finish=()=>q('select public.finish_game_session($1,$2) v',[game.sessionId,score])
await assert.rejects(finish(),/TOO_FAST/); await new Promise(resolve=>setTimeout(resolve,5100))
assert.equal((await finish()).reward,30)
assert.equal((await finish()).replayed,true)
await start();await start();await assert.rejects(start())
}
const w=await q('select public.get_my_wallet(100) v')
assert.equal(w.balance,70);assert.equal(w.ledgerTotal,70)
console.log('wallet OK',w.gamesToday)
}catch(e){console.error(e.message,e.detail,e.where,e.stack.slice(0,350)); process.exit(1)}
