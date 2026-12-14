import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = f => fs.readFileSync(f,'utf8');
const id='11111111-1111-4111-8111-111111111111';
const token='22222222-2222-4222-8222-222222222222';
const calls=[];
const page=(name,url)=>{
  const w=new JSDOM(read(name+'.html'),{url,runScripts:'outside-only'}).window;
  w.WEBUY_API_CONFIG={mode:'supabase',supabaseUrl:'https://example.test',supabaseKey:'test'};
  w.supabase={createClient:()=>({
    auth:{getSession:async()=>({data:{session:{user:{id:'buyer'}}}}),onAuthStateChange(){}},
    rpc:async(fn,args)=>{
      calls.push({fn,args});
      return {data:fn==='webuy_invite_link'?token:{items:[]},status:200};
    }
  })};
  w.eval(read('js/api-client.js'));
  return w;
};
const wait=()=>new Promise(resolve=>setTimeout(resolve,40));
const w=page('groups','https://example.test/groups.html');
w.eval(read('js/vendor/qrcode-generator.js'));
w.eval(read('js/group-cloud.js'));
await w.WeBuyGroupCloud.share('test',id);
const url=new URL(w.document.querySelector('#group-share-link').value);
assert.equal(url.searchParams.get('invite'),token);
assert.equal(url.searchParams.get('group'),id);
assert.ok(w.document.querySelector('.cloud-qr svg'));
w.close();
const login=page('login','https://example.test/login.html?stay=1&next='+encodeURIComponent(url.pathname.slice(1)+url.search+url.hash));
login.eval(read('js/login-page.js'));
assert.equal(login.document.querySelector('#signup-referral').value,token);
await wait(); login.close();
const shop=page('product-detail',url.href);
shop.eval(read('js/supabase-commerce.js'));
await wait();
const button=shop.document.getElementById('join-group-btn');
const join=async target=>{
  button.dataset.target=target;
  button.dataset.liveAction='groupCheckout';
  button.disabled=false;
  button.click();
  await wait();
};
await join(id);
assert.ok(calls.some(c=>c.fn==='webuy_invited_checkout' && c.args.p_group_id===id && c.args.p_token===token));
await join(token);
assert.ok(calls.some(c=>c.fn==='start_group_checkout' && c.args.p_group_id===token));
shop.close();
console.log('sharing, QR, login redirect, invited checkout and unrelated group OK');
