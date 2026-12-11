// WeBuy | Edge Function "ghn-shipping" (SH02): trung gian gọi API GHN Staging an toàn.
// Hỗ trợ 4 action: provinces | districts | wards | calculate_fee
// GHN_TOKEN và GHN_SHOP_ID chỉ đọc từ Supabase Secrets, tuyệt đối không trả về trình duyệt.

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
    signal: AbortSignal.timeout(6000),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || (payload?.code && payload.code !== 200)) {
    throw new Error(payload?.message || `GHN HTTP ${res.status}`);
  }
  return payload.data;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json(200, { ok: true });
  if (req.method !== 'POST') return json(405, { ok: false, code: 'METHOD_NOT_ALLOWED' });

  const base = (Deno.env.get('GHN_API_BASE') || 'https://dev-online-gateway.ghn.vn/shiip/public-api').replace(/\/+$/, '');
  const token = Deno.env.get('GHN_TOKEN') || '';
  const shopId = Deno.env.get('GHN_SHOP_ID') || '';

  if (!token || !shopId) {
    return json(500, { ok: false, code: 'GHN_NOT_CONFIGURED', message: 'Thiếu GHN_TOKEN hoặc GHN_SHOP_ID trên server.' });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { ok: false, code: 'INVALID_JSON', message: 'Body phải là JSON hợp lệ.' });
  }

  const action = String(body.action || '').trim();

  try {
    // 1) Lấy danh sách Tỉnh / Thành phố
    if (action === 'provinces') {
      const data = await ghnFetch(`${base}/master-data/province`, token, { method: 'GET' });
      const items = (Array.isArray(data) ? data : []).map((p: Record<string, unknown>) => ({
        provinceId: p.ProvinceID,
        provinceName: p.ProvinceName,
        code: p.Code,
      }));
      return json(200, { ok: true, action, data: items });
    }

    // 2) Lấy danh sách Quận / Huyện theo province_id
    if (action === 'districts') {
      const provinceId = Number(body.province_id);
      if (!Number.isInteger(provinceId) || provinceId <= 0) {
        return json(400, { ok: false, code: 'INVALID_PROVINCE_ID', message: 'Cần truyền province_id hợp lệ.' });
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

    // 3) Lấy danh sách Phường / Xã theo district_id
    if (action === 'wards') {
      const districtId = Number(body.district_id);
      if (!Number.isInteger(districtId) || districtId <= 0) {
        return json(400, { ok: false, code: 'INVALID_DISTRICT_ID', message: 'Cần truyền district_id hợp lệ.' });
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

    // 4) Tính phí vận chuyển gốc + thời gian giao dự kiến (leadtime)
    if (action === 'calculate_fee') {
      const toDistrictId = Number(body.to_district_id);
      const toWardCode = String(body.to_ward_code || '').trim();
      if (!Number.isInteger(toDistrictId) || toDistrictId <= 0 || !toWardCode) {
        return json(400, {
          ok: false,
          code: 'INVALID_DESTINATION',
          message: 'Cần truyền to_district_id (số) và to_ward_code (chuỗi).',
        });
      }

      // Kho gửi mặc định: Quận 10, TP.HCM (có thể đổi bằng tham số hoặc Secret)
      const fromDistrictId = Number(body.from_district_id || Deno.env.get('GHN_FROM_DISTRICT_ID') || 1452);
      const fromWardCode = String(body.from_ward_code || Deno.env.get('GHN_FROM_WARD_CODE') || '21012');
      const weight = Math.min(30000, Math.max(100, Number(body.weight) || 500));
      const length = Math.max(1, Number(body.length) || 20);
      const width = Math.max(1, Number(body.width) || 15);
      const height = Math.max(1, Number(body.height) || 10);
      const insuranceValue = Math.max(0, Number(body.insurance_value) || 0);

      // Tra gói dịch vụ khả dụng trên tuyến (ưu tiên service_type_id = 2: Hàng nhẹ < 20kg)
      let serviceId: number | null = null;
      try {
        const services = await ghnFetch(`${base}/v2/shipping-order/available-services`, token, {
          method: 'POST',
          body: { shop_id: Number(shopId), from_district: fromDistrictId, to_district: toDistrictId },
        });
        if (Array.isArray(services) && services.length > 0) {
          const light = services.find((s: Record<string, unknown>) => s.service_type_id === 2) || services[0];
          serviceId = Number(light.service_id) || null;
        }
      } catch {
        serviceId = null;
      }

      // Gọi song song API tính cước (/fee) và API thời gian dự kiến (/leadtime)
      const feeBody: Record<string, unknown> = {
        from_district_id: fromDistrictId,
        from_ward_code: fromWardCode,
        to_district_id: toDistrictId,
        to_ward_code: toWardCode,
        weight,
        length,
        width,
        height,
        insurance_value: insuranceValue,
        service_type_id: 2,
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
              from_district_id: fromDistrictId,
              from_ward_code: fromWardCode,
              to_district_id: toDistrictId,
              to_ward_code: toWardCode,
              service_id: serviceId,
            },
          }).catch(() => null)
        : Promise.resolve(null);

      const [feeData, leadData] = await Promise.all([feePromise, leadPromise]);
      const leadtime = leadData?.leadtime ? Number(leadData.leadtime) : null;
      const expectedDeliveryAt = leadtime ? new Date(leadtime * 1000).toISOString() : null;
      const etaDays = leadtime
        ? Math.max(1, Math.ceil((leadtime * 1000 - Date.now()) / 86400000))
        : 3;

      return json(200, {
        ok: true,
        action,
        carrier: 'GHN',
        rawFee: Number(feeData?.total ?? 0),
        serviceFee: Number(feeData?.service_fee ?? 0),
        insuranceFee: Number(feeData?.insurance_fee ?? 0),
        serviceId,
        leadtime,
        expectedDeliveryAt,
        etaDays,
      });
    }

    return json(400, {
      ok: false,
      code: 'INVALID_ACTION',
      message: 'action phải là 1 trong: provinces, districts, wards, calculate_fee.',
    });
  } catch (err) {
    return json(502, {
      ok: false,
      code: 'GHN_UPSTREAM_ERROR',
      message: err instanceof Error ? err.message : 'Lỗi kết nối GHN.',
    });
  }
});