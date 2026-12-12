import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Chính sách WeBuy: miễn phí ship cho đơn từ 500.000đ trở lên (bạn có thể đổi mốc này)
const FREE_SHIP_THRESHOLD = 500000;

// Bảng giá khu vực dự phòng (fallback) khi GHN lỗi hoặc chưa đủ mã quận/phường
function getFallbackFee(provinceName = ""): { fee: number; zone: string } {
  const p = provinceName.toLowerCase();
  if (p.includes("hồ chí minh") || p.includes("hcm")) {
    return { fee: 22000, zone: "Nội thành TP.HCM" };
  }
  if (p.includes("hà nội") || p.includes("đà nẵng")) {
    return { fee: 32000, zone: "Thành phố lớn" };
  }
  return { fee: 38000, zone: "Tỉnh/Thành khác" };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const {
      toDistrictId,
      toWardCode,
      provinceName = "",
      subtotal = 0,
      discount = 0,
      weight = 500, // gram mặc định
      serviceTypeId = 2, // 2 = Hàng nhẹ (chuẩn GHN)
    } = body;

    const ghnToken = Deno.env.get("GHN_TOKEN");
    const ghnShopId = Deno.env.get("GHN_SHOP_ID");
    const fromDistrictId = Number(Deno.env.get("GHN_FROM_DISTRICT_ID") || 1454); // Quận kho gửi (VD: Quận 12 / Bình Chánh)
    const ghnBaseUrl =
      Deno.env.get("GHN_API_BASE") ||
      "https://dev-online-gateway.ghn.vn/shiip/public-api";

    let rawFee = 0;
    let source: "ghn" | "fallback" = "fallback";
    let note = "";

    // 1. Gọi API GHN nếu có đủ thông tin
    if (ghnToken && ghnShopId && toDistrictId && toWardCode) {
      try {
        const ghnRes = await fetch(`${ghnBaseUrl}/v2/shipping-order/fee`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Token: ghnToken,
            ShopId: String(ghnShopId),
          },
          body: JSON.stringify({
            service_type_id: Number(serviceTypeId),
            from_district_id: fromDistrictId,
            to_district_id: Number(toDistrictId),
            to_ward_code: String(toWardCode),
            weight: Math.max(100, Number(weight) || 500),
            insurance_value: Math.min(Number(subtotal) || 0, 5000000),
          }),
        });

        const ghnJson = await ghnRes.json();
        if (ghnRes.ok && ghnJson?.code === 200 && ghnJson?.data?.total != null) {
          rawFee = Number(ghnJson.data.total);
          source = "ghn";
          note = "Phí tính trực tiếp từ GHN";
        } else {
          note = `GHN trả lỗi (${ghnJson?.message || ghnRes.status}), dùng bảng giá khu vực`;
        }
      } catch (e) {
        note = `Không gọi được GHN (${e.message}), dùng bảng giá khu vực`;
      }
    } else {
      note = "Thiếu cấu hình GHN hoặc mã quận/phường, dùng bảng giá khu vực";
    }

    // 2. Fallback về bảng giá khu vực nếu GHN không trả về phí
    if (source === "fallback") {
      const fb = getFallbackFee(provinceName);
      rawFee = fb.fee;
      note = `${fb.zone} · ${note}`;
    }

    // 3. Áp dụng chính sách vận chuyển của WeBuy
    const safeSubtotal = Math.max(0, Number(subtotal) || 0);
    const safeDiscount = Math.max(0, Number(discount) || 0);
    const isFreeShip = safeSubtotal >= FREE_SHIP_THRESHOLD;
    const finalShippingFee = isFreeShip ? 0 : rawFee;
    const total = Math.max(0, safeSubtotal - safeDiscount + finalShippingFee);

    return new Response(
      JSON.stringify({
        carrier: "GHN",
        source, // 'ghn' hoặc 'fallback'
        rawShippingFee: rawFee,
        shippingFee: finalShippingFee,
        isFreeShip,
        freeShipThreshold: FREE_SHIP_THRESHOLD,
        subtotal: safeSubtotal,
        discount: safeDiscount,
        total,
        note,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        code: "CALCULATE_SHIPPING_ERROR",
        message: err?.message || "Không tính được phí vận chuyển.",
      }),
      {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});