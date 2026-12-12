-- VNPAY verifies its HMAC-SHA512 in the Edge Function. Only the trusted
-- server may forward a verified result. Keep the internal signing key in
-- PostgreSQL, never in a browser or in source control.
create or replace function public.record_gateway_result(
  p_payment_id uuid, p_order_id text, p_amount int, p_event_id text, p_status text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_secret text;
  v_signature text;
begin
  if p_event_id is null or length(p_event_id) not between 1 and 150
     or p_status is null or p_status not in ('SUCCEEDED','FAILED','CANCELLED')
     or not exists (
       select 1 from public.payment_transactions t join public.orders o on o.id=t.order_id
       where t.id=p_payment_id and t.order_id=p_order_id and t.user_id=o.user_id
         and t.provider='webuy_sandbox' and t.amount=p_amount and o.total=p_amount
     ) then
    perform public.api_error(400,'INVALID_GATEWAY_RESULT','Thông tin giao dịch không khớp.');
  end if;

  select secret into v_secret from public.payment_provider_secrets where provider='webuy_sandbox';
  if v_secret is null then
    insert into public.payment_provider_secrets(provider, secret)
      values ('webuy_sandbox',encode(extensions.gen_random_bytes(32),'hex'))
      on conflict (provider) do nothing;
    select secret into v_secret from public.payment_provider_secrets where provider='webuy_sandbox';
  end if;
  v_signature := encode(extensions.hmac(p_event_id || '|' || p_payment_id || '|' || p_amount || '|' || p_status,
                                         v_secret, 'sha256'), 'hex');
  return public.payment_callback('webuy_sandbox', p_event_id, p_payment_id, p_amount, p_status, v_signature);
end $$;
revoke all on function public.record_gateway_result(uuid,text,int,text,text) from public, anon, authenticated;
grant execute on function public.record_gateway_result(uuid,text,int,text,text) to service_role;
