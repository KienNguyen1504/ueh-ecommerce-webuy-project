import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function isPaidOrder(order: Record<string, unknown>): boolean {
  const payStatus = String(order.payment_status ?? "").toLowerCase();
  const status = String(order.status ?? "").toUpperCase();
  return (
    ["paid", "paid_demo", "completed", "success"].includes(payStatus) ||
    ["PAID", "PAID_DEMO", "CONFIRMED", "COMPLETED"].includes(status)
  );
}

function parseShippingInfo(order: Record<string, unknown>) {
  const ship =
    typeof order.shipping === "object" && order.shipping !== null
      ? (order.shipping as Record<string, unknown>)
      : {};

  const recipientName = String(
    ship.name ??
      ship.recipient_name ??
      ship.fullName ??
      order.recipient_name ??
      "Khách hàng WeBuy"
  ).trim();

  const recipientPhone = String(
    ship.phone ??
      ship.recipient_phone ??
      order.recipient_phone ??
      "0900000000"
  ).trim();

  const address = String(
    ship.address ??
      ship.shipping_address ??
      ship.fullAddress ??
      order.shipping_address ??
      "TP. Hồ Chí Minh"
  ).trim();

  const rawDistrict =
    ship.district_id ?? ship.districtId ?? order.to_district_id ?? null;
  const districtId =
    rawDistrict !== null && rawDistrict !== "" && !Number.isNaN(Number(rawDistrict))
      ? Number(rawDistrict)
      : null;

  const rawWard =
    ship.ward_code ?? ship.wardCode ?? order.to_ward_code ?? null;
  const wardCode =
    rawWard !== null && String(rawWard).trim() !== ""
      ? String(rawWard).trim()
      : null;

  return {
    recipientName,
    recipientPhone,
    address,
    districtId,
    wardCode,
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", message: "Chỉ hỗ trợ POST." }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseServiceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return jsonResponse(
        { ok: false, code: "SERVER_MISCONFIGURED", message: "Thiếu cấu hình Supabase trên Edge Function." },
        500
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.toLowerCase().startsWith("bearer ")) {
      return jsonResponse(
        { ok: false, code: "UNAUTHORIZED", message: "Thiếu token đăng nhập." },
        401
      );
    }

    // Xác thực user hiện tại
    const userClient = createClient(supabaseUrl, supabaseAnonKey || supabaseServiceRoleKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();

    if (userErr || !userData?.user) {
      return jsonResponse(
        { ok: false, code: "UNAUTHORIZED", message: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." },
        401
      );
    }

    const currentUser = userData.user;
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey);

    // Đọc body
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      return jsonResponse(
        { ok: false, code: "INVALID_JSON", message: "Dữ liệu gửi lên không phải JSON hợp lệ." },
        400
      );
    }

    const orderId = String(body.orderId ?? body.order_id ?? body.id ?? "").trim();
    if (!orderId) {
      return jsonResponse(
        { ok: false, code: "MISSING_ORDER_ID", message: "Thiếu mã đơn hàng (orderId)." },
        400
      );
    }

    // Lấy đơn hàng từ DB
    const { data: order, error: orderErr } = await supabaseAdmin
      .from("orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();

    if (orderErr || !order) {
      return jsonResponse(
        { ok: false, code: "ORDER_NOT_FOUND", message: "Không tìm thấy đơn." },
        404
      );
    }

    // Kiểm tra quyền: chủ đơn hoặc admin/seller
    const roleFromMeta = String(
      currentUser.app_metadata?.role ?? currentUser.user_metadata?.role ?? ""
    ).toLowerCase();

    let roleFromProfile = "";
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("role")
      .eq("id", currentUser.id)
      .maybeSingle();
    if (profile?.role) {
      roleFromProfile = String(profile.role).toLowerCase();
    }

    const isOwner = String(order.user_id ?? "") === currentUser.id;
    const isStaff =
      ["admin", "seller"].includes(roleFromMeta) ||
      ["admin", "seller"].includes(roleFromProfile) ||
      String(currentUser.email ?? "").toLowerCase() === "admin.demo@webuy.vn";

    if (!isOwner && !isStaff) {
      return jsonResponse(
        { ok: false, code: "FORBIDDEN", message: "Bạn không có quyền với đơn này." },
        403
      );
    }

    // Kiểm tra trạng thái thanh toán
    if (!isPaidOrder(order)) {
      return jsonResponse(
        {
          ok: false,
          code: "ORDER_NOT_PAID",
          message: "Chỉ tạo vận đơn cho đơn đã thanh toán.",
        },
        409
      );
    }

    // Cơ chế chống tạo trùng (idempotency) nếu đã có tracking_code
    if (order.tracking_code) {
      return jsonResponse(
        {
          ok: true,
          reused: true,
          orderId: order.id,
          tracking_code: order.tracking_code,
          trackingCode: order.tracking_code,
          shippingStatus: order.shipping_status || "ready_to_ship",
          message: "Vận đơn đã tồn tại, trả về mã cũ.",
        },
        200
      );
    }

    const ghnToken = (Deno.env.get("GHN_TOKEN") ?? "").trim();
    const ghnShopId = (Deno.env.get("GHN_SHOP_ID") ?? "").trim();
    const ghnApiUrl = (
      Deno.env.get("GHN_API_URL") ?? "https://dev-online-gateway.ghn.vn/shiip/public-api"
    ).replace(/\/+$/, "");

    // Chỉ lấy địa chỉ gửi nếu được cấu hình rõ ràng và hợp lệ; nếu thiếu thì để GHN dùng cấu hình của ShopId
    const envFromDistrict = (Deno.env.get("GHN_FROM_DISTRICT_ID") ?? "").trim();
    const envFromWard = (Deno.env.get("GHN_FROM_WARD_CODE") ?? "").trim();
    const envFromAddress = (Deno.env.get("GHN_FROM_ADDRESS") ?? "").trim();

    const shipInfo = parseShippingInfo(order);
    let trackingCode = "";
    let carrier = "GHN";

    if (ghnToken && ghnShopId) {
      try {
        const payload: Record<string, unknown> = {
          payment_type_id: 1,
          note: `WeBuy Order #${order.id}`,
          required_note: "CHOXEMHANGKHONGTHU",
          to_name: shipInfo.recipientName,
          to_phone: shipInfo.recipientPhone,
          to_address: shipInfo.address,
          weight: Number(body.weight ?? 500),
          length: 20,
          width: 15,
          height: 10,
          service_type_id: 2,
          items: [
            {
              name: `Don hang WeBuy ${order.id}`,
              quantity: 1,
              weight: Number(body.weight ?? 500),
            },
          ],
        };

        if (shipInfo.districtId) {
          payload.to_district_id = shipInfo.districtId;
        }
        if (shipInfo.wardCode) {
          payload.to_ward_code = shipInfo.wardCode;
        }

        // Chỉ gắn from_district_id / from_ward_code khi có đủ cả hai và là số/mã hợp lệ
        const parsedFromDistrict = Number(envFromDistrict);
        if (
          envFromDistrict !== "" &&
          !Number.isNaN(parsedFromDistrict) &&
          parsedFromDistrict > 0 &&
          envFromWard !== ""
        ) {
          payload.from_district_id = parsedFromDistrict;
          payload.from_ward_code = envFromWard;
          if (envFromAddress) {
            payload.from_address = envFromAddress;
          }
        }

        const ghnRes = await fetch(`${ghnApiUrl}/v2/shipping-order/create`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Token: ghnToken,
            ShopId: String(ghnShopId),
          },
          body: JSON.stringify(payload),
        });

        const ghnJson = await ghnRes.json().catch(() => null);
        if (ghnRes.ok && ghnJson?.data?.order_code) {
          trackingCode = String(ghnJson.data.order_code);
        } else {
          console.warn("GHN trả về lỗi tạo vận đơn, dùng mã dự phòng:", ghnJson);
        }
      } catch (ghnErr) {
        console.warn("Lỗi gọi GHN, dùng mã dự phòng:", ghnErr);
      }
    }

    if (!trackingCode) {
      carrier = "WEBUY_SANDBOX";
      trackingCode = `WB-GHN-${String(order.id).replace(/[^A-Za-z0-9]/g, "").slice(-10).toUpperCase()}`;
    }

    // Cập nhật có điều kiện .is("tracking_code", null) để chống race condition khi gọi đồng thời
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from("orders")
      .update({
        tracking_code: trackingCode,
        shipping_carrier: carrier,
        shipping_status: "ready_to_ship",
        shipping_updated_at: new Date().toISOString(),
      })
      .eq("id", order.id)
      .is("tracking_code", null)
      .select("tracking_code, shipping_status")
      .maybeSingle();

    if (updateErr) {
      return jsonResponse(
        {
          ok: false,
          code: "DB_UPDATE_FAILED",
          message: "Không lưu được mã vận đơn vào đơn hàng.",
          detail: updateErr.message,
        },
        500
      );
    }

    let finalTracking = updated?.tracking_code ?? "";
    if (!finalTracking) {
      const { data: latest } = await supabaseAdmin
        .from("orders")
        .select("tracking_code, shipping_status")
        .eq("id", order.id)
        .single();
      finalTracking = latest?.tracking_code ?? trackingCode;
    }

    return jsonResponse(
      {
        ok: true,
        reused: !updated,
        orderId: order.id,
        tracking_code: finalTracking,
        trackingCode: finalTracking,
        shippingStatus: "ready_to_ship",
      },
      200
    );
  } catch (err) {
    console.error("create-shipment unexpected error:", err);
    return jsonResponse(
      {
        ok: false,
        code: "INTERNAL_ERROR",
        message: "Lỗi xử lý khi tạo vận đơn.",
        detail: err instanceof Error ? err.message : String(err),
      },
      500
    );
  }
});