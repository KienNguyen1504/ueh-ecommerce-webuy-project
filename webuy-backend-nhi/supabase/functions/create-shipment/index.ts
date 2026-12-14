// SH06. The payment provider calls this function only after payment is recorded.
// Manual retries are restricted to the buyer and administrators by get_order.
import { createClient } from 'npm:@supabase/supabase-js@2';

const headers = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json'
};
const json = (status:number, data:unknown) => new Response(JSON.stringify(data), {status,headers});
const fail = (status:number,code:string,message:string) => json(status,{ok:false,code,message});
const staging = 'https://dev-online-gateway.ghn.vn/shiip/public-api';
const url = Deno.env.get('SUPABASE_URL')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
const token = Deno.env.get('GHN_TOKEN') || '';
const shopId = Deno.env.get('GHN_SHOP_ID') || '';
const base = (Deno.env.get('GHN_API_BASE') || Deno.env.get('GHN_API_URL') || staging).replace(/\/+$/,'');
type Area = {provinceId:number;districtId:number;wardCode:string};
type Result = {trackingCode?:string;code?:string;reused?:boolean};

async function ghn(path:string, body?:unknown) {
  const res = await fetch(base+path, {
    method:body?'POST':'GET', headers:{'Content-Type':'application/json',Token:token,ShopId:shopId},
    body:body?JSON.stringify(body):undefined, signal:AbortSignal.timeout(8000),redirect:'error'
  });
  const payload = await res.json();
  if ([401,403].includes(res.status) || [401,403].includes(payload?.code)) throw new Error('GHN_AUTH');
  if (res.status===400 || payload?.code===400) throw new Error('GHN_REJECTED');
  if (!res.ok || payload?.code!==200 || !payload.data) throw new Error('GHN_UNAVAILABLE');
  return payload.data;
}

// A request may have reached GHN even if the response never reached WeBuy.
// Look up the same shop and immutable order reference before reporting failure.
async function createOrRecover(id:string, body:Record<string,unknown>) {
  try {
    const data = await ghn('/v2/shipping-order/create',body);
    if (typeof data.order_code==='string' && data.order_code.trim()) return data;
    throw new Error('GHN_UNAVAILABLE');
  } catch (error) {
    if (error instanceof Error && error.message==='GHN_AUTH') throw error;
    const found = await ghn('/v2/shipping-order/detail-by-client-code?client_order_code='+encodeURIComponent(id))
      .catch(()=>null);
    if (!found) throw error;
    if (found.client_order_code!==id || String(found.shop_id)!==shopId ||
        ['cancel','lost','damage','scrap','exception','returned'].includes(found.status) ||
        typeof found.order_code!=='string' || !found.order_code.trim()) throw new Error('INVALID_SHIPMENT');
    return found;
  }
}

async function names(area:Area) {
  const [ps,ds,ws] = await Promise.all([
    ghn('/master-data/province'),ghn('/master-data/district',{province_id:area.provinceId}),
    ghn('/master-data/ward',{district_id:area.districtId})
  ]);
  const province = ps.find((p:Record<string,unknown>)=>Number(p.ProvinceID)===area.provinceId)?.ProvinceName;
  const district = ds.find((d:Record<string,unknown>)=>Number(d.DistrictID)===area.districtId)?.DistrictName;
  const ward = ws.find((w:Record<string,unknown>)=>String(w.WardCode)===area.wardCode)?.WardName;
  if (!province || !district || !ward) throw new Error('INVALID_ADDRESS');
  return {province,district,ward};
}

async function dispatch(id:string):Promise<Result> {
  const {data:job,error} = await admin.rpc('claim_waybill',{p_order:id});
  if (error) return {code:'CLAIM_FAILED'};
  if (!job) return {code:'WAYBILL_BUSY'};
  if (job.trackingCode) return {trackingCode:job.trackingCode,reused:true};
  const finish = (args:Record<string,unknown>) => admin.rpc('finish_waybill',{p_order:id,p_claim:job.claim,...args});
  try {
    const {parcel:p,shipping:r} = job;
    if (!r?.name || !r.phone || !r.address || !r.provinceId || !r.districtId || !r.wardCode) throw new Error('INVALID_ADDRESS');
    if (!p?.items?.length || p.weight>50000 || p.height>200 || p.width>200 || p.length>200) throw new Error('INVALID_PARCEL');
    const dest = p.destination || await names(r);
    const origin = p.origin;
    const sender = origin ? await names(origin) : null;
    const data = await createOrRecover(id,{
      client_order_code:id, payment_type_id:1, cod_amount:0, required_note:'CHOXEMHANGKHONGTHU',
      to_name:r.name,to_phone:r.phone.replace(/^\+84/,'0'),to_address:r.address,
      to_district_id:r.districtId,to_ward_code:r.wardCode,to_province_name:dest.province,
      to_district_name:dest.district,to_ward_name:dest.ward,
      ...(sender ? {from_name:origin.name,from_phone:origin.phone?.replace(/^\+84/,'0'),from_address:origin.address,
        from_district_id:origin.districtId,from_ward_code:origin.wardCode,from_province_name:sender.province,
        from_district_name:sender.district,from_ward_name:sender.ward} : {}),
      weight:p.weight,length:p.length,width:p.width,height:p.height,service_type_id:p.weight>=20000?5:2,
      insurance_value:Math.min(5000000,job.subtotal),items:p.items.map((i:Record<string,unknown>)=>({
        name:i.name,code:i.id,quantity:i.quantity,weight:i.weight,length:i.length,width:i.width,height:i.height
      }))
    });
    const trackingCode = String(data.order_code||'').trim();
    if (!trackingCode) throw new Error('GHN_UNAVAILABLE');
    const fee = data.total_fee == null ? NaN : Number(data.total_fee);
    const eta = Date.parse(data.expected_delivery_time);
    const saved = await finish({p_tracking:trackingCode,p_fee:Number.isSafeInteger(fee)&&fee>=0?fee:null,
      p_expected:Number.isFinite(eta)?new Date(eta).toISOString():null});
    if (saved.error || !saved.data) throw new Error('SAVE_FAILED');
    return {trackingCode,reused:false};
  } catch (err) {
    const code = err instanceof Error && ['INVALID_ADDRESS','INVALID_PARCEL','SAVE_FAILED','GHN_AUTH','GHN_REJECTED','INVALID_SHIPMENT'].includes(err.message)
      ? err.message : 'GHN_UNAVAILABLE';
    await finish({p_error:code});
    return {code};
  }
}

Deno.serve(async req=>{
  if (req.method==='OPTIONS') return json(200,{ok:true});
  if (req.method!=='POST') return fail(405,'METHOD_NOT_ALLOWED','Chỉ hỗ trợ POST.');
  const auth = req.headers.get('Authorization');
  if (!auth) return fail(401,'UNAUTHORIZED','Cần đăng nhập.');
  const body = await req.json().catch(()=>null);
  const id = String(body?.orderId ?? body?.order_id ?? '').trim();
  if (!/^WB[A-Z0-9]{6,45}$/.test(id) || (body.action && body.action!=='create')) return fail(400,'INVALID_REQUEST','Kiểm tra mã đơn hàng.');
  const internal = auth === 'Bearer '+serviceKey;
  const client = internal ? admin : createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,
    {global:{headers:{Authorization:auth}},auth:{persistSession:false}});
  const {data:order,error} = internal
    ? await admin.from('orders').select('id,status,tracking_code').eq('id',id).maybeSingle()
    : await client.rpc('get_order',{p_order_id:id});
  if (error || !order) return fail(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng.');
  if (order.status!=='PAID_DEMO') return fail(409,'ORDER_NOT_PAID','Đơn chưa thanh toán hoặc đã hoàn tiền.');
  const existing = order.trackingCode || order.tracking_code;
  if (existing && !internal) return json(200,{ok:true,orderId:id,trackingCode:existing,tracking_code:existing,reused:true});
  const {data:ids,error:readError} = await admin.rpc('dispatch_candidates',{p_order:id});
  if (readError || !Array.isArray(ids)) return fail(503,'DISPATCH_UNAVAILABLE','Chưa kiểm tra được các đơn đủ điều kiện.');
  if (existing && !ids.length) return json(200,{ok:true,orderId:id,trackingCode:existing,tracking_code:existing,reused:true});
  // A multi-group checkout may close group A while group B is still waiting.
  // Its eligible peers in A must still be dispatched by the trusted callback.
  if (!existing && !ids.includes(id) && !(internal && ids.length)) return fail(409,'NOT_READY','Chưa đủ điều kiện gửi hàng. Nhóm cần đủ thành viên đã thanh toán.');
  if (!token || !shopId || base!==staging) return fail(503,'STAGING_REQUIRED','Chưa cấu hình GHN thử nghiệm.');
  // Never dispatch another buyer's order from a browser request.
  const todo:string[] = internal ? ids : [id];
  const results = new Map<string,Result>();
  for (let i=0;i<todo.length;i+=4) {
    await Promise.all(todo.slice(i,i+4).map(async item=>results.set(item,await dispatch(item))));
  }
  if (internal && !existing && !results.has(id)) return fail(409,'NOT_READY','Đơn còn nhóm chưa đủ người thanh toán.');
  const result:Result = results.get(id) || {trackingCode:existing,reused:true};
  if (!result.trackingCode) {
    if (result.code==='INVALID_ADDRESS') return fail(409,result.code,'Thiếu địa chỉ GHN hợp lệ. Vui lòng liên hệ shop.');
    if (result.code==='INVALID_SHIPMENT') return fail(409,result.code,'Thông tin vận đơn GHN không khớp. Vui lòng liên hệ quản trị viên.');
    if (result.code==='WAYBILL_BUSY') return fail(409,result.code,'Đơn đang được xử lý. Hãy kiểm tra lại sau một phút.');
    return fail(503,result.code || 'NOT_READY','Chưa có mã GHN. Hãy kiểm tra lại sau, không cần thanh toán lại.');
  }
  return json(200,{ok:true,orderId:id,carrier:'GHN',tracking_code:result.trackingCode,...result});
});
