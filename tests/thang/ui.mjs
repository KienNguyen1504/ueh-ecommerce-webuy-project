import {JSDOM} from 'jsdom'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const read=f=>fs.readFileSync(f,'utf8')
const tick=()=>new Promise(resolve=>setTimeout(resolve,30))
const page=name=>new JSDOM(read(name+'.html'),{runScripts:'outside-only',url:'https://example.test/'+name+'.html',pretendToBeVisual:true}).window
let w=page('reverse-bidding')
const load=name=>w.eval(read('js/'+name+'.js'))
const auth={getSession:async()=>({user:{id:'a'}}),onChange:()=>{}}
let rows=[],calls=[]
w.WeBuyAPI={mode:'supabase',auth,bids:async(a,x)=>{
if(a==='list')return rows
calls.push(a)
if(a==='create') rows=[{...x,id:'1',mine:true,status:'open',quotes:[]}]
if(a==='offer') rows[0].quotes=[{...x,id:'2',seller:'Shop'}]
if(a==='accept') rows[0].acceptedQuoteId=x.quoteId
}}
load('reverse-bidding')
await tick()
const $=s=>w.document.querySelector(s)
const submit=(s,values)=>{
const f=$(s);for(const [name,val] of Object.entries(values))f.elements[name].value=val
f.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}))
}
submit('#bid-form',{productType:'Balo',people:5,targetPrice:200000,deadline:'2035-04-05T01:00'})
await tick()
assert.equal(rows.length,1)
rows[0].mine=false
$('#bid-tab-seller').click();await tick()
submit('[data-bid-seller-form]',{price:150000,leadTime:2})
await tick();rows[0].mine=true
$('#bid-tab-compare').click();await tick()
$('[data-bid-accept]').click();await tick()
assert.deepEqual(calls,['create','offer','accept'])
assert.ok($('.quote-selected'))
assert.equal(w.localStorage.length,0)
console.log('auction UI OK');w.close()
w=page('groups')
const g={state:'open',endsAt:Date.now()+500000,missing:1,regionCode:'hcm',need:3,product:{group:100,retail:130,category:'A'}}
w.WeBuyAPI={mode:'supabase',auth,imageUrl:()=>'',ui:{errorMessage:e=>e.message},groups:{listOpen:async({page})=>({items:page===2?[{group:{id:'1',status:'OPEN',endsAt:new Date(g.endsAt).toISOString(),capacity:3,occupied:2,regionCode:'all'},product:{id:'1',name:'Balo ABC',group:100,retail:130}}]:[],totalPages:2})}}
load('groups-hub')
const matches=w.WeBuySmartMatch.score([g,{...g,missing:0},{...g,regionCode:'hn'},{...g,endsAt:0},{...g,product:{group:101}},{...g,regionCode:'all'}],{region:'hcm',budget:100})
assert.equal(matches.length,2)
submit('#smart-match-form',{budget:'-10'});await tick()
assert.match($('#smart-match-result').textContent,/số nguyên/)
submit('#smart-match-form',{budget:'100.000'});await tick()
assert.match($('#smart-match-result').textContent,/Balo ABC/)
console.log('match UI OK');w.close()
w=page('profile')
let data={checkin:{today:'2026-12-13',claimedToday:false,streakDay:0,nextDay:1,rewards:[10,10,15,20,20,25,40]},balance:0,ledger:[],gamesToday:{}}
w.localStorage.setItem('webuy_demo_v2_rewards','{"balance":999}')
w.WeBuyAPI={mode:'supabase',auth,wallet:{get:async()=>data,checkin:async()=>{data.checkin.claimedToday=true;data.checkin.streakDay=1;data.balance=10;return {...data,claimed:10,streakDay:1}}}}
load('rewards-art');load('rewards');await tick()
const r=w.WeBuyRewards
assert.equal(r.getState().balance,0)
r.open();await tick();$('[data-wbr="checkin"]').click();await tick()
assert.equal(r.getState().balance,10);assert.equal(r.playInfo().left,3)
r.addXu(1000);assert.equal(r.getState().balance,10)
assert.equal(w.localStorage.getItem('webuy_demo_v2_rewards'),'{"balance":999}')
console.log('wallet UI OK')
w.requestAnimationFrame=()=>1
w.HTMLCanvasElement.prototype.getContext=()=>({scale(){}})
w.WeBuyAPI.wallet.startGame=async kind=>{data.gamesToday[kind]=1;return {sessionId:kind}}
w.WeBuyAPI.wallet.finishGame=async (id,score)=>{assert.equal(score,0);calls.push(id);data.balance+=5;return {reward:5}}
for(const action of ['play','fly']){
 r.close();r.open();await tick()
 $('[data-wbr="'+action+'"]').click()
 await new Promise(resolve=>setTimeout(resolve,2400))
 r.close()
 await new Promise(resolve=>setTimeout(resolve,5100))
}
assert.deepEqual(calls.slice(-2),['memory','catch'])
assert.equal(r.getState().balance,20)
console.log('games UI OK');w.close()
w=page('profile');load('rewards-art');load('rewards')
assert.ok(w.WeBuyRewards.claimCheckin().ok)
assert.equal(w.WeBuyRewards.getState().balance,10)
assert.ok(!w.WeBuyRewards.claimCheckin().ok)
w.close();console.log('mock OK')
