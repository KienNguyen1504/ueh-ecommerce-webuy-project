// WeBuy | Edge Function "ghn-shipping" (SH02 + SH04 + SH05 + SH07)
// Actions: provinces | districts | wards | calculate_fee | quote_shipping | sync_status
import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const REGION_BY_PROVINCE_ID: Record<number, string> = {
  202: 'hcm', // TP.HCM
  2002: 'hn', // GHN staging: Hà Nội 02
  201: 'hn',  // Hà Nội
  203: 'dn',  // Đà Nẵng
  204: 'dna', // Đồng Nai
  224: 'hp',  // Hải Phòng
  220: 'ct',  // Cần Thơ
  223: 'hue', // Thừa Thiên Huế
};

function regionFor(province: string) {
  const name = province.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d');
  return Object.entries({'ho chi minh':'hcm','hcm':'hcm','ha noi':'hn','da nang':'dn','dong nai':'dna',
    'hai phong':'hp','can tho':'ct','hue':'hue'}).find(([k])=>name.includes(k))?.[1] || 'all';
}

const GHN_TO_FULFILLMENT: Record<string, string> = {
  ready_to_pick: 'WAITING_PICKUP',
  picking: 'WAITING_PICKUP',
  money_collect_picking: 'WAITING_PICKUP',
  picked: 'SHIPPING',
  storing: 'SHIPPING',
  transporting: 'SHIPPING',
  sorting: 'SHIPPING',
  delivering: 'SHIPPING',
  money_collect_delivering: 'SHIPPING',
  delivered: 'DELIVERED',
  delivery_fail: 'RETURNED',
  waiting_to_return: 'RETURNED',
  return: 'RETURNED',
  return_transporting: 'RETURNED',
  return_sorting: 'RETURNED',
  returning: 'RETURNED',
  returned: 'RETURNED',
  cancel: 'RETURNED',
};

async function ghnFetch(
  url: string,
  token: string,
  options: { method?: 'GET' | 'POST'; shopId?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Token: token,
  };
  if (options.shopId) headers.ShopId = options.shopId;

  const res = await fetch(url, {
    method: options.method ?? 'POST',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(5000),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || (payload?.code && payload.code !== 200)) {
    throw new Error(payload?.message || `GHN HTTP ${res.status}`);
  }
  return payload.data;
}

async function calcGhnFeeAndLead(
  base: string,
  token: string,
  shopId: string,
  params: {
    fromDistrictId: number;
    fromWardCode: string;
    toDistrictId: number;
    toWardCode: string;
    weight: number;
    length: number;
    width: number;
    height: number;
    insuranceValue: number;
  },
) {
  const serviceType = params.weight >= 20000 ? 5 : 2;
  let serviceId: number | null = null;
  try {
    const services = await ghnFetch(`${base}/v2/shipping-order/available-services`, token, {
      method: 'POST',
      body: {
        shop_id: Number(shopId),
        from_district: params.fromDistrictId,
        to_district: params.toDistrictId,
      },
    });
    if (Array.isArray(services) && services.length > 0) {
      const light = services.find((s: Record<string, unknown>) => s.service_type_id === serviceType);
      serviceId = Number(light?.service_id) || null;
    }
  } catch {
    serviceId = null;
  }

  const feeBody: Record<string, unknown> = {
    from_district_id: params.fromDistrictId,
    from_ward_code: params.fromWardCode,
    to_district_id: params.toDistrictId,
    to_ward_code: params.toWardCode,
    weight: params.weight,
    length: params.length,
    width: params.width,
    height: params.height,
    insurance_value: params.insuranceValue,
    service_type_id: serviceType,
  };
  if (serviceId) feeBody.service_id = serviceId;

  const feePromise = ghnFetch(`${base}/v2/shipping-order/fee`, token, {
    method: 'POST',
    shopId,
    body: feeBody,
  });

  const leadPromise = serviceId
    ? ghnFetch(`${base}/v2/shipping-order/leadtime`, token, {
        method: 'POST',
        shopId,
        body: {
          from_district_id: params.fromDistrictId,
          from_ward_code: params.fromWardCode,
          to_district_id: params.toDistrictId,
          to_ward_code: params.toWardCode,
          service_id: serviceId,
        },
      }).catch(() => null)
    : Promise.resolve(null);

  const [feeData, leadData] = await Promise.all([feePromise, leadPromise]);
  const leadtime = leadData?.leadtime ? Number(leadData.leadtime) : null;
  const expectedDeliveryAt = leadtime ? new Date(leadtime * 1000).toISOString() : null;
  const etaDays = leadtime ? Math.max(1, Math.ceil((leadtime * 1000 - Date.now()) / 86400000)) : 3;

  return {
    rawFee: Number(feeData?.total ?? 0),
    serviceFee: Number(feeData?.service_fee ?? 0),
    insuranceFee: Number(feeData?.insurance_fee ?? 0),
    serviceId,
    leadtime,
    expectedDeliveryAt,
    etaDays,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json(200, { ok: true });
  if (req.method !== 'POST') return json(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const base = (Deno.env.get('GHN_API_BASE') || 'https://dev-online-gateway.ghn.vn/shiip/public-api').replace(/\/+$/, '');
  const token = Deno.env.get('GHN_TOKEN') || '';
  const shopId = Deno.env.get('GHN_SHOP_ID') || '';

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, code: 'INVALID_JSON', message: 'Body phải là JSON hợp lệ.' });
  }

  const action = String(body.action || '').trim();
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  try {
    // 1) Provinces
    if (action === 'provinces') {
      if (!token) return json(500, { ok: false, code: 'GHN_NOT_CONFIGURED' });
      const data = await ghnFetch(`${base}/master-data/province`, token, { method: 'GET' });
      const items = (Array.isArray(data) ? data : []).map((p: Record<string, unknown>) => ({
        provinceId: p.ProvinceID,
        provinceName: p.ProvinceName,
        code: p.Code,
      }));
      return json(200, { ok: true, action, data: items });
    }

    // 2) Districts
    if (action === 'districts') {
      const provinceId = Number(body.province_id);
      if (!Number.isInteger(provinceId) || provinceId <= 0) {
        return json(400, { ok: false, code: 'INVALID_PROVINCE_ID' });
      }
      const data = await ghnFetch(`${base}/master-data/district`, token, {
        method: 'POST',
        body: { province_id: provinceId },
      });
      const items = (Array.isArray(data) ? data : []).map((d: Record<string, unknown>) => ({
        districtId: d.DistrictID,
        districtName: d.DistrictName,
        provinceId: d.ProvinceID,
      }));
      return json(200, { ok: true, action, data: items });
    }

    // 3) Wards
    if (action === 'wards') {
      const districtId = Number(body.district_id);
      if (!Number.isInteger(districtId) || districtId <= 0) {
        return json(400, { ok: false, code: 'INVALID_DISTRICT_ID' });
      }
      const data = await ghnFetch(`${base}/master-data/ward`, token, {
        method: 'POST',
        body: { district_id: districtId },
      });
      const items = (Array.isArray(data) ? data : []).map((w: Record<string, unknown>) => ({
        wardCode: w.WardCode,
        wardName: w.WardName,
        districtId: w.DistrictID,
      }));
      return json(200, { ok: true, action, data: items });
    }

    // 4) Calculate Fee gốc (SH02)
    if (action === 'calculate_fee') {
      if (!token || !shopId) return json(500, { ok: false, code: 'GHN_NOT_CONFIGURED' });
      const toDistrictId = Number(body.to_district_id);
      const toWardCode = String(body.to_ward_code || '').trim();
      if (!Number.isInteger(toDistrictId) || toDistrictId <= 0 || !toWardCode) {
        return json(400, { ok: false, code: 'INVALID_DESTINATION' });
      }
      const res = await calcGhnFeeAndLead(base, token, shopId, {
        fromDistrictId: Number(body.from_district_id || Deno.env.get('GHN_FROM_DISTRICT_ID') || 1452),
        fromWardCode: String(body.from_ward_code || Deno.env.get('GHN_FROM_WARD_CODE') || '21012'),
        toDistrictId,
        toWardCode,
        weight: Math.min(30000, Math.max(100, Number(body.weight) || 500)),
        length: Math.max(1, Number(body.length) || 20),
        width: Math.max(1, Number(body.width) || 15),
        height: Math.max(1, Number(body.height) || 10),
        insuranceValue: Math.max(0, Number(body.insurance_value) || 0),
      });
      return json(200, { ok: true, action, carrier: 'GHN', ...res });
    }

    // SH04: infer the price band from the actual destination. SH05: Báo giá vận chuyển chuẩn WeBuy (GHN ưu tiên + Fallback bảng khu vực + Freeship)
    if (action === 'quote_shipping') {
      const provinceId = Number(body.province_id) || 0;
      const toDistrictId = Number(body.to_district_id) || 0;
      const toWardCode = String(body.to_ward_code || '').trim();
      // Only a verified cart can receive a redeemable quote. The legacy
      // estimator may accept a subtotal, but never returns a checkout ID.
      const checkout = body.cart_item_ids !== undefined;
      let regionCode = checkout ? (REGION_BY_PROVINCE_ID[provinceId] || 'all')
        : String(body.region_code || REGION_BY_PROVINCE_ID[provinceId] || 'all').toLowerCase();
      let userId: string | null = null;
      let itemIds: string[] = [];
      let netGoods = Math.max(0, Number(body.net_goods ?? body.subtotal) || 0);
      let discount = 0;
      let parcel: { lines:number; weight:number; length:number; width:number; height:number;
        origin?:{districtId:number;wardCode:string}; destination?: Record<string,string> } | null = null;
      let noMasterData = false;
      if (checkout) {
        if (!Number.isSafeInteger(provinceId) || provinceId <= 0 || !Number.isSafeInteger(toDistrictId) ||
            toDistrictId <= 0 || !/^[a-z0-9_-]{1,20}$/i.test(toWardCode) ||
            !Array.isArray(body.cart_item_ids) || body.cart_item_ids.length === 0) {
          return json(400, { ok: false, code: 'INVALID_DESTINATION_OR_CART' });
        }
        const Authorization = req.headers.get('Authorization') || '';
        const client = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization } } });
        const { data: auth } = await client.auth.getUser();
        if (!auth?.user) return json(401, { ok: false, code: 'UNAUTHORIZED' });
        userId = auth.user.id;
        itemIds = [...new Set(body.cart_item_ids.map(id => String(id).toLowerCase()))].sort();
        const [{ data: cart, error }, { data: box, error: boxError }] = await Promise.all([
          client.rpc('quote_checkout', { p_cart_item_ids: itemIds, p_region_code: regionCode,
            p_voucher_code: body.voucher_code || null, p_use_coins: Number(body.use_coins) || 0 }),
          admin.rpc('dispatch_parcel', { p_user:userId, p_items:itemIds })
        ]);
        if (boxError || !box || box.lines !== itemIds.length) return json(409, { ok:false, code:'CART_CHANGED' });
        if (box.weight>50000 || box.height>200 || box.length>200 || box.width>200) {
          return json(400, {ok:false,code:'PARCEL_TOO_LARGE',message:'Kiện hàng vượt giới hạn GHN. Vui lòng tách giỏ hàng.'});
        }
        parcel = box;
        if (token && shopId && parcel) {
          try {
            const [provinces,districts,wards] = await Promise.all([
              ghnFetch(base+'/master-data/province',token,{method:'GET'}),
              ghnFetch(base+'/master-data/district',token,{body:{province_id:provinceId}}),
              ghnFetch(base+'/master-data/ward',token,{body:{district_id:toDistrictId}})
            ]);
            const province = provinces.find((r:Record<string,unknown>)=>Number(r.ProvinceID)===provinceId);
            const district = districts.find((r:Record<string,unknown>)=>Number(r.DistrictID)===toDistrictId);
            const ward = wards.find((r:Record<string,unknown>)=>String(r.WardCode)===toWardCode);
            if (!province || !district || !ward) return json(400,{ok:false,code:'INVALID_DESTINATION',
              message:'Khu vực GHN không khớp. Vui lòng chọn lại địa chỉ nhận hàng.'});
            parcel.destination = { province:province.ProvinceName, district:district.DistrictName, ward:ward.WardName };
            regionCode = regionFor(province.ProvinceName);
          } catch { noMasterData = true; }
        }
        if (error || !cart?.subtotal) return json(409, { ok: false, code: 'CART_CHANGED' });
        netGoods = cart.subtotal;
        discount = Number(cart.voucherDiscount || 0) + Number(cart.coinDiscount || 0);
      }

      const afterDiscount = Math.max(0, netGoods - discount);
      const { data: zoneQuote, error: zoneError } = await admin.rpc('shipping_quote', {
        p_region: regionCode, p_subtotal: afterDiscount,
      });
      if (checkout && (zoneError || !zoneQuote)) {
        return json(503, { ok: false, code: 'ZONE_UNAVAILABLE' });
      }
      const freeThreshold = zoneQuote ? zoneQuote.freeThreshold : 499000;
      const fallbackRawFee = Number(zoneQuote?.baseFee ?? 32000);
      const fallbackEtaDays = Number(zoneQuote?.etaDays ?? 5);

      let carrier = 'GHN';
      let fallbackUsed = false;
      let fallbackReason: string | null = null;
      let rawShippingFee = fallbackRawFee;
      let etaDays = fallbackEtaDays;
      let expectedDeliveryAt: string | null = null;
      let leadtime: number | null = null;

      if (!noMasterData && token && shopId && toDistrictId > 0 && toWardCode) {
        try {
          const ghn = await calcGhnFeeAndLead(base, token, shopId, {
            fromDistrictId: Number(parcel?.origin?.districtId || (!checkout && body.from_district_id) || Deno.env.get('GHN_FROM_DISTRICT_ID') || 1452),
            fromWardCode: String(parcel?.origin?.wardCode || (!checkout && body.from_ward_code) || Deno.env.get('GHN_FROM_WARD_CODE') || '21012'),
            toDistrictId,
            toWardCode,
            weight: parcel?.weight ?? Math.min(50000, Math.max(1, Number(body.weight) || 500)),
            length: parcel?.length ?? Math.max(1, Number(body.length) || 20),
            width: parcel?.width ?? Math.max(1, Number(body.width) || 15),
            height: parcel?.height ?? Math.max(1, Number(body.height) || 10),
            insuranceValue: Math.min(5000000, netGoods),
          });
          if (Number.isSafeInteger(ghn.rawFee) && ghn.rawFee > 0) {
            rawShippingFee = ghn.rawFee;
            etaDays = ghn.etaDays;
            expectedDeliveryAt = ghn.expectedDeliveryAt;
            leadtime = ghn.leadtime;
          } else {
            throw new Error('GHN returned 0 fee');
          }
        } catch (err) {
          carrier = 'WEBUY_FALLBACK';
          fallbackUsed = true;
          fallbackReason = err instanceof Error ? err.message : 'GHN unavailable';
        }
      } else {
        carrier = 'WEBUY_FALLBACK';
        fallbackUsed = true;
        fallbackReason = 'Thiếu district_id/ward_code hoặc chưa cấu hình GHN';
      }

      const qualifiesFree = afterDiscount > 0 && freeThreshold != null && afterDiscount >= freeThreshold;
      const shippingDiscount = qualifiesFree ? rawShippingFee : 0;
      const shippingFee = Math.max(0, rawShippingFee - shippingDiscount);

      let shippingQuoteId: string | null = null;
      if (userId) {
        await admin.from('shipping_quotes').delete().lt('expires_at', new Date().toISOString());
        const { data: saved, error } = await admin.from('shipping_quotes').insert({
          parcel, user_id: userId, item_ids: itemIds, region_code: regionCode, province_id: provinceId,
          district_id: toDistrictId, ward_code: toWardCode, subtotal: netGoods,
          carrier, raw_fee: rawShippingFee, customer_fee: shippingFee, expected_delivery_at: expectedDeliveryAt,
        }).select('id').single();
        if (error || !saved?.id) return json(503, { ok: false, code: 'QUOTE_SAVE_FAILED' });
        shippingQuoteId = saved.id;
      }
      return json(200, {
        shippingQuoteId,
        ok: true,
        action,
        carrier,
        fallbackUsed,
        fallbackReason,
        regionCode: zoneQuote?.regionCode || regionCode,
        zone: zoneQuote?.zone || 'Toàn quốc',
        subtotal: netGoods, discount, netGoods: afterDiscount,
        freeThreshold,
        rawShippingFee,
        shippingDiscount,
        shippingFee,
        etaDays,
        leadtime,
        expectedDeliveryAt,
        total: afterDiscount + shippingFee,
      });
    }

    // 6) SH07: Đồng bộ trạng thái vận đơn từ GHN về DB
    if (action === 'sync_status') {
      const authHeader = req.headers.get('Authorization') || '';
      const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
      const { data: authData } = await userClient.auth.getUser();
      if (!authData?.user) return json(401, { ok: false, code: 'UNAUTHORIZED', message: 'Cần đăng nhập.' });

      const orderId = String(body.orderId || '').trim();
      if (!orderId) return json(400, { ok: false, code: 'ORDER_ID_REQUIRED' });

      const { data: order, error: orderErr } = await admin
        .from('orders')
        .select('id, user_id, status, tracking_code, fulfillment_status, ghn_status, shipped_at, delivered_at')
        .eq('id', orderId)
        .single();
      if (orderErr || !order) return json(404, { ok: false, code: 'ORDER_NOT_FOUND' });
      if (order.user_id !== authData.user.id) {
        const { data: profile } = await admin.from('profiles').select('role').eq('id', authData.user.id).single();
        if (profile?.role !== 'admin') return json(403, { ok: false, code: 'FORBIDDEN' });
      }
      if (order.status !== 'PAID_DEMO') return json(409, { ok: false, code: 'ORDER_NOT_PAID' });
      if (!order.tracking_code) {
        return json(409, { ok: false, code: 'NO_TRACKING_CODE', message: 'Đơn chưa có mã vận đơn GHN.' });
      }

      const detail = await ghnFetch(`${base}/v2/shipping-order/detail`, token, {
        method: 'POST',
        body: { order_code: order.tracking_code },
      });
      const ghnStatus = String(detail?.status || '').trim().toLowerCase();
      if (!ghnStatus || (detail?.order_code && detail.order_code !== order.tracking_code)) {
        return json(502, { ok: false, code: 'INVALID_SHIPMENT' });
      }
      const mapped = Object.hasOwn(GHN_TO_FULFILLMENT, ghnStatus)
        ? GHN_TO_FULFILLMENT[ghnStatus] : order.fulfillment_status;
      const stages = ['WAITING_PICKUP', 'SHIPPING', 'DELIVERED', 'RETURNED'];
      if (stages.indexOf(mapped) < stages.indexOf(order.fulfillment_status)) {
        return json(409, { ok: false, code: 'STALE_SHIPMENT' });
      }
      const patch: Record<string, unknown> = { ghn_status: ghnStatus, fulfillment_status: mapped };
      if (mapped === 'SHIPPING' && !order.shipped_at) patch.shipped_at = new Date().toISOString();
      if (mapped === 'DELIVERED' && !order.delivered_at) patch.delivered_at = new Date().toISOString();
      const { data: saved, error } = await admin.from('orders').update(patch)
        .eq('id', order.id).eq('tracking_code', order.tracking_code).eq('status', 'PAID_DEMO')
        .eq('fulfillment_status', order.fulfillment_status).select('id').maybeSingle();
      if (error || !saved) return json(409, { ok: false, code: 'SHIPMENT_NOT_UPDATED' });

      if (mapped !== order.fulfillment_status && ['SHIPPING', 'DELIVERED'].includes(mapped)) {
        await admin.rpc('notify', {
          p_user_id: order.user_id,
          p_event_id: `order:${order.id}:ghn:${mapped}`,
          p_type: 'order',
          p_title: mapped === 'SHIPPING' ? `Đơn ${order.id} đang được GHN giao` : `Đơn ${order.id} đã giao thành công`,
          p_body: `Mã vận đơn GHN: ${order.tracking_code}`,
          p_link: 'profile.html',
        });
      }

      return json(200, {
        ok: true,
        action,
        orderId: order.id,
        trackingCode: order.tracking_code,
        ghnStatus,
        fulfillmentStatus: mapped,
      });
    }

    return json(400, { ok: false, code: 'INVALID_ACTION' });
  } catch (err) {
    return json(502, {
      ok: false,
      code: 'GHN_UPSTREAM_ERROR',
      message: err instanceof Error ? err.message : 'Lỗi kết nối GHN.',
    });
  }
});
