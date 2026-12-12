// SH04: compatibility for clients of the earlier fee preview. Only the authenticated
// quote_shipping checkout can produce a redeemable shipping quote.
import { createClient } from 'npm:@supabase/supabase-js@2';
const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json'
};
const reply = (body:unknown,status=200) => new Response(JSON.stringify(body),{headers,status});
Deno.serve(async req => {
  if (req.method==='OPTIONS') return reply({ok:true});
  if (req.method!=='POST') return reply({ok:false,code:'METHOD_NOT_ALLOWED'},405);
  const b = await req.json().catch(()=>null);
  if (!b || !Number.isSafeInteger(b.subtotal) || b.subtotal<0 || !Number.isSafeInteger(b.discount ?? 0)
    || (b.discount ?? 0)<0 || (b.discount ?? 0)>b.subtotal) return reply({ok:false,code:'INVALID_SUBTOTAL'},400);
  const r = b.receiver || {};
  const province = String(r.provinceName || b.provinceName || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d');
  const region = Object.entries({'ho chi minh':'hcm','hcm':'hcm','ha noi':'hn','da nang':'dn','dong nai':'dna',
    'hai phong':'hp','can tho':'ct','hue':'hue'}).find(([n])=>province.includes(n))?.[1];
  const client = createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,
    {global:{headers:{Authorization:req.headers.get('Authorization') || ''}}});
  const {data:q,error} = await client.functions.invoke('ghn-shipping',{body:{
    action:'quote_shipping',province_id:r.provinceId || b.provinceId,region_code:region,
    to_district_id:r.districtId || b.toDistrictId,to_ward_code:r.wardCode || b.toWardCode,
    net_goods:b.subtotal-(b.discount||0),weight:b.weight || b.parcel?.weight
  }});
  if(error || !q?.ok) return reply({ok:false,code:'QUOTE_UNAVAILABLE'},503);
  return reply({...q,subtotal:b.subtotal,discount:b.discount||0,source:q.fallbackUsed?'fallback':'ghn',
    isFreeShip:q.shippingFee===0,freeShipThreshold:q.freeThreshold,estimatedDays:q.etaDays,
    note:q.fallbackUsed?'Dùng bảng giá theo khu vực':'Phí GHN'});
});
