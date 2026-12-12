// WeBuy VNPAY Sandbox. POST requires the buyer's JWT. GET is a public,
// signed VNPAY return/IPN. No amount or successful outcome comes from POST.
import { createClient } from 'npm:@supabase/supabase-js@2';

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'OPTIONS, POST, GET',
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}
function canonical(params: Record<string, string>) {
  return Object.keys(params).sort()
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]).replace(/%20/g, '+')).join('&');
}
const enc = new TextEncoder();
function stamp(milliseconds: number) {
  return new Date(milliseconds + 7 * 3600000).toISOString().replace(/\D/g, '').slice(0, 14);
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
  if (req.method === 'OPTIONS') return json({ ok: true });
  const url = Deno.env.get('SUPABASE_URL')!;
  const merchant = Deno.env.get('VNP_TMN_CODE')?.trim();
  const secret = Deno.env.get('VNP_HASH_SECRET')?.trim();
  const returnUrl = Deno.env.get('VNP_RETURN_URL')?.trim();
  if (!merchant || !secret || !returnUrl) return json({ error: 'GATEWAY_NOT_CONFIGURED' }, 503);
  const key = await crypto.subtle.importKey('raw', enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-512' }, false, ['sign', 'verify']);

  if (req.method === 'POST') {
    const auth = req.headers.get('Authorization');
    if (!auth) return json({ error: 'LOGIN_REQUIRED' }, 401);
    const body = await req.json().catch(() => null);
    const id = typeof body?.orderId === 'string' ? body.orderId.trim() : '';
    if (!id) return json({ error: 'ORDER_REQUIRED' }, 400);
    const user = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!,
      { global: { headers: { Authorization: auth } } });
    const { data: tx, error } = await user.rpc('create_payment', { p_order_id: id });
    if (error || !tx || tx.status !== 'PENDING' || tx.orderId !== id ||
        !(Date.parse(tx.expiresAt) > Date.now()) || !Number.isSafeInteger(tx.amount) || tx.amount <= 0) {
      return json({ error: 'ORDER_NOT_PAYABLE' }, 409);
    }
    const txnRef = id + '_' + tx.paymentId.replaceAll('-', '');
    const query = canonical({
      vnp_Version: '2.1.0', vnp_Command: 'pay', vnp_TmnCode: merchant, vnp_Locale: 'vn',
      vnp_CurrCode: 'VND', vnp_TxnRef: txnRef, vnp_OrderInfo: 'Thanh toan don hang ' + id,
      vnp_OrderType: 'other', vnp_Amount: String(tx.amount * 100), vnp_ReturnUrl: returnUrl,
      vnp_IpAddr: '127.0.0.1', vnp_CreateDate: stamp(Date.now()), vnp_ExpireDate: stamp(Date.parse(tx.expiresAt)),
    });
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(query)));
    const hash = [...bytes].map(v => v.toString(16).padStart(2, '0')).join('');
    return json({ txnRef, paymentUrl: 'https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html?' +
      query + '&vnp_SecureHash=' + hash });
  }

  if (req.method !== 'GET') return json({ error: 'METHOD_NOT_ALLOWED' }, 405);
  const params = new URL(req.url).searchParams;
  const invalid = { RspCode: '97', Message: 'Invalid signature' };
  const hash = params.get('vnp_SecureHash') ?? '';
  if (!/^[0-9a-f]{128}$/i.test(hash) || new Set(params.keys()).size !== params.size) return json(invalid);
  params.delete('vnp_SecureHash');
  params.delete('vnp_SecureHashType');
  const p = Object.fromEntries(params);
  const signature = Uint8Array.from(hash.match(/../g)!, byte => parseInt(byte, 16));
  if (p.vnp_TmnCode !== merchant || !await crypto.subtle.verify('HMAC', key, signature, enc.encode(canonical(p)))) {
    return json(invalid);
  }

  const ref = /^([A-Za-z0-9-]+)_([a-f0-9]{32})$/i.exec(p.vnp_TxnRef || '');
  const amount = Number(p.vnp_Amount) / 100;
  if (!ref || !/^\d{2}$/.test(p.vnp_ResponseCode || '') ||
      !Number.isSafeInteger(amount) || amount <= 0) return json({ RspCode: '01', Message: 'Invalid payment' });
  const success = p.vnp_ResponseCode === '00';
  if (success && p.vnp_TransactionStatus !== undefined && p.vnp_TransactionStatus !== '00') {
    return json({ RspCode: '99', Message: 'Transaction not confirmed' });
  }
  const status = success ? 'SUCCEEDED' : p.vnp_ResponseCode === '24' ? 'CANCELLED' : 'FAILED';
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data, error } = await admin.rpc('record_gateway_result', {
    p_order_id: ref[1], p_payment_id: ref[2], p_amount: amount, p_status: status,
    p_event_id: 'vnp_' + ref[2] + '_' + (p.vnp_TransactionNo || '0') + '_' + p.vnp_ResponseCode,
  });
  if (error || data?.paymentStatus !== status) return json({ RspCode: '99', Message: 'Payment not applied' });
  if (status === 'SUCCEEDED') await afterPayment(admin, ref[1]);
  return json({ RspCode: '00', Message: 'Confirm Success' });
});
