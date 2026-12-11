-- =====================================================================
-- WeBuy | Hưng | Trợ lý AI (Edge Function "weby-chat")
-- 1) list_public_vouchers(): danh sách voucher còn hiệu lực (thông tin công khai,
--    giống trang FAQ), để chatbot trả lời đúng mã đang dùng được.
-- 2) weby_chat_hit(): đếm số câu hỏi gửi chatbot theo người/IP trong mỗi khung giờ,
--    chống spam làm hết hạn mức API Gemini. Chỉ Edge Function (service_role) gọi được.
-- Chạy được nhiều lần (create or replace).
-- =====================================================================

create or replace function public.list_public_vouchers()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', v.code, 'description', v.description, 'kind', v.kind, 'value', v.value,
           'maxDiscount', v.max_discount, 'minOrder', v.min_order, 'audience', v.audience,
           'perUserLimit', v.per_user_limit, 'endsAt', v.ends_at) order by v.code), '[]'::jsonb)
    from public.vouchers v
   where v.active and v.starts_at <= now() and v.ends_at > now()
     and (v.usage_limit is null or v.used_count < v.usage_limit)
$$;

revoke all on function public.list_public_vouchers() from public;
grant execute on function public.list_public_vouchers() to anon, authenticated, service_role;

create or replace function public.weby_chat_hit(p_key uuid, p_max int, p_window_seconds int)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / greatest(p_window_seconds, 1)) * greatest(p_window_seconds, 1));
  v_hits int;
begin
  insert into public.rate_limits as r (user_id, action, window_start, hits)
  values (p_key, 'weby_chat', v_window, 1)
  on conflict (user_id, action, window_start) do update set hits = r.hits + 1
  returning hits into v_hits;

  delete from public.rate_limits where action = 'weby_chat' and window_start < now() - interval '1 day';
  return v_hits <= p_max;
end $$;

revoke all on function public.weby_chat_hit(uuid, int, int) from public, anon, authenticated;
grant execute on function public.weby_chat_hit(uuid, int, int) to service_role;
