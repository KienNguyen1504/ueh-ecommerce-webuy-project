// Test runner for the actual TS handlers. Only loopback is allowed by Deno.
// Capture endpoint registration, then serve all three on a single ephemeral port.
const base = Deno.env.get('SUPABASE_URL');
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('Local tests only');
const send = globalThis.fetch;
const staging = 'https://dev-online-gateway.ghn.vn/shiip/public-api/';
globalThis.fetch = (resource, init) => {
  const url = resource instanceof Request ? resource.url : String(resource);
  if (url.startsWith(staging)) return send(base+'/ghn/'+url.slice(staging.length),init);
  if (!url.startsWith(base+'/')) throw new Error('Unexpected external request');
  return send(resource,init);
};
const serve = Deno.serve;
let handler;
Deno.serve = fn => { handler=fn; };
await import('../../functions/ghn-shipping/index.ts');
const shipping = handler;
await import('../../functions/create-shipment/index.ts');
const dispatch = handler;
await import('../../functions/vnpay-gateway/index.ts');
const gateway = handler;
Deno.serve = serve;
const handlers = new Map([['ghn-shipping',shipping],['create-shipment',dispatch],['vnpay-gateway',gateway]]);
serve({hostname:'127.0.0.1',port:0,onListen:({port})=>console.log(port)},req=>{
  const fn=handlers.get(new URL(req.url).pathname.split('/').pop());
  return fn ? fn(req) : new Response('Unknown function',{status:404});
});
