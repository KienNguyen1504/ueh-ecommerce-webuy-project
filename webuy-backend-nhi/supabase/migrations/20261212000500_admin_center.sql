-- P1-02. Keep existing admin RPCs compatible. The browser never receives
-- service credentials or writes to the underlying tables.
create or replace function public.admin_search_users(
  p_q text default null, p_role text default null, p_limit int default 20, p_offset int default 0
) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := nullif(public.f_unaccent(btrim(p_q)),'');
  v_result jsonb;
begin
  perform public.require_admin();
  with matches as (
    select p.id, p.created_at as "createdAt", p.full_name as name, p.phone, u.email, p.role
      from public.profiles p join auth.users u on u.id=p.id
     where (p_role is null or p.role::text=p_role)
       and (v_q is null or strpos(public.f_unaccent(concat_ws(' ',u.email,p.full_name,p.phone)),v_q)>0)
  ), page as (
    select * from matches order by "createdAt" desc, id
     limit least(100,greatest(1,coalesce(p_limit,20))) offset greatest(0,p_offset)
  )
  select jsonb_build_object('total',(select count(*) from matches),'items',coalesce(
    jsonb_agg(to_jsonb(p) || jsonb_build_object(
      'storeName',(select name from public.stores where owner_id=p.id),
      'orderCount',(select count(*) from public.orders where user_id=p.id),
      'coins',coalesce((select balance from public.coin_wallets where user_id=p.id),0))
      order by p."createdAt" desc,p.id), '[]'::jsonb)) into v_result from page p;
  return v_result;
end $$;

create or replace function public.admin_search_orders(
  p_q text default null, p_status text default null, p_fulfillment text default null,
  p_limit int default 20, p_offset int default 0
) returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := nullif(public.f_unaccent(btrim(p_q)),'');
  v_result jsonb;
begin
  perform public.require_admin();
  with matches as (
    select o.id, o.user_id, o.created_at from public.orders o
     where (p_status is null or o.status::text=p_status)
       and (p_fulfillment is null or o.fulfillment_status=p_fulfillment)
       and (v_q is null or strpos(public.f_unaccent(concat_ws(' ',o.id,o.shipping->>'name',o.shipping->>'phone')),v_q)>0)
  ), page as (
    select * from matches order by created_at desc, id
      limit least(100,greatest(1,coalesce(p_limit,20))) offset greatest(0,p_offset)
  )
  select jsonb_build_object('total',(select count(*) from matches),'items',coalesce(
    jsonb_agg(public.order_json(o.id) || jsonb_build_object('userId',o.user_id)
      order by o.created_at desc, o.id),'[]'::jsonb)) into v_result from page o;
  return v_result;
end $$;

-- A click to cancel an unpaid order must never turn into a refund if
-- a payment callback arrived after the admin loaded the list.
create or replace function public.admin_resolve_order(
  p_order_id text, p_expected_status text, p_reason text default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_status text;
begin
  perform public.require_admin();
  select o.status::text into v_status from public.orders o where o.id=p_order_id for update;
  if not found then perform public.api_error(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng.'); end if;
  if v_status is distinct from p_expected_status or v_status not in ('PENDING','PAID_DEMO') then
    perform public.api_error(409,'ORDER_CHANGED','Trạng thái đơn đã thay đổi. Hãy tải lại trước khi thao tác.');
  end if;
  return public.admin_cancel_order(p_order_id,p_reason);
end $$;

-- Lock each voucher before checking its version. A toggle never changes
-- terms, dates or counters, even for expired vouchers.
create or replace function public.admin_manage_voucher(
  p_action text, p_voucher jsonb, p_expected jsonb default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_voucher->>'code','')));
  v_row public.vouchers;
begin
  perform public.require_admin();
  if p_action is null or p_action not in ('create','edit','toggle') or v_code !~ '^[A-Z0-9_-]{3,30}$' then
    perform public.api_error(400,'INVALID_VOUCHER','Kiểm tra thao tác và mã voucher.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('voucher:'||v_code,0));
  select * into v_row from public.vouchers where code=v_code for update;
  if p_action='create' then
    if found then perform public.api_error(409,'VOUCHER_EXISTS','Mã đã tồn tại. Hãy dùng nút Sửa.'); end if;
  else
    if not found then perform public.api_error(404,'VOUCHER_NOT_FOUND','Không tìm thấy voucher.'); end if;
    if public.voucher_json(v_row) is distinct from p_expected then
      perform public.api_error(409,'VOUCHER_CHANGED','Voucher đã thay đổi. Hãy tải lại trước khi sửa.');
    end if;
    if p_action='toggle' then
      update public.vouchers set active=not active where code=v_code returning * into v_row;
      return public.voucher_json(v_row);
    end if;
  end if;
  if nullif(p_voucher->>'endsAt','')::timestamptz <= now() then
    perform public.api_error(400,'INVALID_VOUCHER_END','Ngày kết thúc phải ở tương lai.');
  end if;
  return public.admin_save_voucher(p_voucher);
exception when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  perform public.api_error(400,'INVALID_VOUCHER','Kiểm tra thời hạn, giá trị giảm và giới hạn lượt.');
end $$;

revoke all on function public.admin_search_users(text,text,int,int),
  public.admin_search_orders(text,text,text,int,int), public.admin_resolve_order(text,text,text),
  public.admin_manage_voucher(text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.admin_search_users(text,text,int,int),
  public.admin_search_orders(text,text,text,int,int), public.admin_resolve_order(text,text,text),
  public.admin_manage_voucher(text,jsonb,jsonb) to authenticated;
