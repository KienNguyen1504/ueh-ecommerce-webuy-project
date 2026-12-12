// WeBuy | Edge Function "payment-sandbox" (P0-07): mô phỏng cổng thanh toán SANDBOX, không thu tiền thật.
//
// Vai trò giống cổng thanh toán bên ngoài: nhận kết quả người dùng chọn trên trang sandbox
// (thành công / thất bại / hủy), ký callback bằng HMAC-SHA256 rồi gọi RPC payment_callback bằng service_role.
// Trình duyệt KHÔNG bao giờ có secret, nên không thể tự đánh dấu đơn "đã trả".
//
// Triển khai (staging):
//   supabase secrets set WEBUY_PAYMENT_SECRET=<chuỗi ngẫu nhiên ≥ 32 ký tự>
//   -- cùng secret trong DB (SQL Editor, KHÔNG commit):
//   insert into public.payment_provider_secrets values ('webuy_sandbox', '<cùng chuỗi>')
//     on conflict (provider) do update set secret = excluded.secret;
//   Chỉ bật WEBUY_ALLOW_SIMULATED_PAYMENTS=true trên môi trường thử riêng.
//   supabase functions deploy payment-sandbox
// Khi nhóm được GV duyệt một cổng thật (VNPay/MoMo sandbox), thay phần "outcome" bằng IPN của cổng đó
// và giữ nguyên RPC payment_callback (kiểm chữ ký, chống replay, khớp số tiền).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': Deno.env.get('WEBUY_ALLOWED_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}


// SH06: the transaction is committed before notifying the sandbox carrier.
// Do not report a payment failure when the carrier is unavailable.
async function afterPayment(client:Pick<ReturnType<typeof createClient>,'functions'>, orderId:string) {
  const task = (async () => {
    try {
      const {error} = await client.functions.invoke('create-shipment',{body:{orderId}});
      if (error && error.context?.status !== 409) console.warn('Shipment pending, retry from order details.');
    } catch { console.warn('Shipment pending, retry from order details.'); }
  })();
  const runtime = (globalThis as {EdgeRuntime?:{waitUntil:(p:Promise<void>)=>void}}).EdgeRuntime;
  if (runtime) runtime.waitUntil(task);
  else await task;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return json(200, { ok: true });
  if (req.method !== 'POST') return json(405, { code: 'METHOD_NOT_ALLOWED' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const secret = Deno.env.get('WEBUY_PAYMENT_SECRET');

  let body: { paymentId?: string; outcome?: string };
  try { body = await req.json(); } catch { return json(400, { code: 'INVALID_JSON' }); }
  if (!body || typeof body.paymentId !== 'string' || !body.paymentId ||
      !['success', 'fail', 'cancel'].includes(body.outcome ?? '')) {
    return json(400, { code: 'INVALID_INPUT' });
  }
  // Ngoài môi trường mô phỏng, chỉ cổng VNPAY được ghi nhận thành công.
  if (body.outcome !== 'cancel' && Deno.env.get('WEBUY_ALLOW_SIMULATED_PAYMENTS') !== 'true') {
    return json(403, { code: 'SIMULATION_DISABLED' });
  }
  const outcome = body.outcome === 'success' ? 'SUCCEEDED' : body.outcome === 'fail' ? 'FAILED' : 'CANCELLED';

  // 1) Xác thực người gọi bằng JWT của chính họ: chỉ chủ giao dịch mới mở được trang thanh toán
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: payment, error: readError } = await userClient.rpc('get_payment', { p_payment_id: body.paymentId });
  if (readError || !payment?.isOwner) return json(404, { code: 'PAYMENT_NOT_FOUND' });
  if (payment.status !== 'PENDING') return json(200, payment);

  // 2) "Cổng" ký callback với số tiền của giao dịch trên server (không lấy số tiền từ trình duyệt)
  const eventId = `sbx_${crypto.randomUUID()}`;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
  // Trên WeBuy, chỉ cho chủ giao dịch hủy. Khóa ký nội bộ do PostgreSQL quản lý.
  if (outcome === 'CANCELLED') {
    const { data, error } = await admin.rpc('record_gateway_result', {
      p_payment_id: payment.paymentId, p_order_id: payment.orderId,
      p_amount: payment.amount, p_event_id: eventId, p_status: outcome,
    });
    if (error) return json(502, { code: 'CALLBACK_FAILED' });
    return json(200, { ...data, paymentId: payment.paymentId, orderId: payment.orderId });
  }
  if (!secret || secret.length < 32) return json(500, { code: 'PAYMENT_NOT_CONFIGURED' });
  const signature = await hmacHex(secret, `${eventId}|${payment.paymentId}|${payment.amount}|${outcome}`);
  const { data, error } = await admin.rpc('payment_callback', {
    p_provider: 'webuy_sandbox', p_event_id: eventId, p_payment_id: payment.paymentId,
    p_amount: payment.amount, p_status: outcome, p_signature: signature,
  });
  if (error) {
    console.error('payment_callback failed', { code: error.code, message: error.message }); // không log secret/chữ ký
    return json(502, { code: 'CALLBACK_FAILED' });
  }
  if (data?.paymentStatus === 'SUCCEEDED') await afterPayment(admin, payment.orderId);
  return json(200, { ...data, paymentId: payment.paymentId, orderId: payment.orderId });
});
