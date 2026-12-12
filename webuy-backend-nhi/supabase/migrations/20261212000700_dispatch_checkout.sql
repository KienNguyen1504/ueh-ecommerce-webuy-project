-- SH03: pickup region for the seller. Leave unset to use the shared GHN shop.
alter table public.stores add column if not exists pickup_origin jsonb;

create or replace function public.get_my_store()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_store public.stores;
begin
  perform public.require_user();
  select * into v_store from public.stores where owner_id=auth.uid();
  if not found then return null; end if;
  return public.store_json(v_store) || jsonb_build_object('origin',v_store.pickup_origin);
end $$;

create or replace function public.seller_update_origin(p_name text,p_description text,p_phone text,p_address text,
    p_logo_path text,p_origin jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_store uuid := public.require_seller();
begin
  if p_origin is not null then
    if coalesce(p_origin->>'provinceId','') !~ '^[1-9][0-9]{0,8}$' or
       coalesce(p_origin->>'districtId','') !~ '^[1-9][0-9]{0,8}$' or
       coalesce(p_origin->>'wardCode','') !~ '^[A-Za-z0-9_-]{1,20}$' or
       nullif(btrim(p_phone),'') is null or length(btrim(coalesce(p_address,'')))<5 then
      perform public.api_error(400,'INVALID_PICKUP','Chọn đủ khu vực và nhập số điện thoại và địa chỉ kho gửi hàng.');
    end if;
    p_origin := jsonb_build_object('provinceId',(p_origin->>'provinceId')::int,
      'districtId',(p_origin->>'districtId')::int,'wardCode',p_origin->>'wardCode');
  end if;
  perform public.update_my_store(p_name,p_description,p_phone,p_address,p_logo_path);
  update public.stores set pickup_origin=p_origin where id=v_store;
  return public.get_my_store();
end $$;

create or replace function public.seller_list_products()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_store uuid := public.require_seller();
begin
  return coalesce((select jsonb_agg(public.product_json(p.*) || jsonb_build_object(
    'weight',p.weight_grams,'length',p.length_cm,'width',p.width_cm,'height',p.height_cm)
    order by p.updated_at desc) from public.products p where p.store_id=v_store),'[]'::jsonb);
end $$;

create or replace function public.seller_save_parcel(p_id text,p_name text,p_category text,p_description text,
    p_retail_price int,p_group_price int,p_min_members int,p_stock int,p_image_path text,p_status public.product_status,p_parcel jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_store uuid := public.require_seller();
  v_result jsonb;
  w int := (p_parcel->>'weight')::int;
  l int := (p_parcel->>'length')::int;
  b int := (p_parcel->>'width')::int;
  h int := (p_parcel->>'height')::int;
begin
  if not coalesce(w between 1 and 50000 and l between 1 and 200 and b between 1 and 200 and h between 1 and 200,false) then
    perform public.api_error(400,'INVALID_PARCEL','Kiểm tra khối lượng và kích thước đóng gói.');
  end if;
  v_result := public.seller_save_product(p_id,p_name,p_category,p_description,p_retail_price,p_group_price,
    p_min_members,p_stock,p_image_path,p_status);
  update public.products set weight_grams=w,length_cm=l,width_cm=b,height_cm=h
   where store_id=v_store and id=v_result->>'id';
  if not found then perform public.api_error(409,'PARCEL_NOT_SAVED','Không lưu được thông tin kiện hàng.'); end if;
  return v_result || jsonb_build_object('weight',w,'length',l,'width',b,'height',h);
exception when invalid_text_representation or numeric_value_out_of_range then
  perform public.api_error(400,'INVALID_PARCEL','Khối lượng và kích thước phải là số nguyên.');
end $$;

-- One shared packing rule for cart quotes and shipment creation. Any multi-shop
-- order leaves from WeBuy's central pickup point, with a single shipping charge.
create or replace function public.dispatch_parcel(p_user uuid default null,p_items uuid[] default null,p_order text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with lines as (
    select ci.product_id,ci.quantity, null::text as product_name from public.cart_items ci join public.carts c on ci.cart_id=c.id
      where p_order is null and c.user_id=p_user and ci.id=any(p_items)
    union all
    select product_id,quantity,product_name from public.order_items where p_order is not null and order_id=p_order
  ), parts as (
    select p.id,coalesce(i.product_name,p.name) as name,i.quantity,p.store_id,coalesce(p.weight_grams,500) as weight,
      coalesce(p.length_cm,20) as length,coalesce(p.width_cm,15) as width,coalesce(p.height_cm,10) as height
    from lines i join public.products p on p.id=i.product_id
  ), packed as (
    select count(*) as n,count(distinct store_id) as shops,min(store_id::text)::uuid as shop,sum(weight*quantity) as weight,
      max(length) as length,max(width) as width,sum(height*quantity) as height,
      jsonb_agg(to_jsonb(parts)-'store_id' order by id,quantity,name) as items from parts
  )
  select jsonb_build_object('lines',n,'shops',shops,'weight',weight,'length',length,'width',width,'height',height,'items',items,
    'origin',case when shops=1 and s.pickup_origin is not null then s.pickup_origin ||
      jsonb_build_object('address',s.address,'phone',s.phone,'name',s.name) end)
    from packed left join public.stores s on s.id=packed.shop
$$;

revoke all on function public.dispatch_parcel(uuid,uuid[],text) from public,anon,authenticated;
grant execute on function public.dispatch_parcel(uuid,uuid[],text) to service_role;
revoke all on function public.seller_save_parcel(text,text,text,text,int,int,int,int,text,public.product_status,jsonb),
  public.seller_update_origin(text,text,text,text,text,jsonb) from public,anon;
grant execute on function public.seller_save_parcel(text,text,text,text,int,int,int,int,text,public.product_status,jsonb),
  public.seller_update_origin(text,text,text,text,text,jsonb) to authenticated;

-- SH05: keep seller pickup and dimensions out of public order data. Quotes
-- are consumed by place_order, so copy the chosen parcel in the same transaction.
alter table public.shipping_quotes add column if not exists parcel jsonb;
create table if not exists public.shipments (
  order_id text primary key references public.orders(id) on delete cascade,
  parcel jsonb not null,
  claim uuid, claim_until timestamptz,
  attempts int not null default 0,
  last_error text
);
alter table public.shipments enable row level security;
revoke all on public.shipments from public,anon,authenticated;

create or replace function public.checkout_pricing(p_user uuid, p_subtotal int, p_region text, p_voucher text, p_coins int, p_lock boolean,
                                                   p_order_id text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ship jsonb;
  v_net int;
  v_quote text;
  v_parcel jsonb;
  v_saved jsonb;
  v_voucher jsonb;
  v_voucher_discount int := 0;
  v_balance bigint := 0;
  v_coin_cap int;
  v_coins int := greatest(coalesce(p_coins, 0), 0);
begin
  if nullif(btrim(coalesce(p_voucher, '')), '') is not null then
    v_voucher := public.voucher_discount_for(p_voucher, p_user, p_subtotal, p_lock, p_order_id);
    v_voucher_discount := (v_voucher ->> 'discount')::int;
  end if;
  select balance into v_balance from public.coin_wallets where user_id = p_user;
  v_balance := coalesce(v_balance, 0);
  -- 10% tiền hàng trước voucher, đổi ra Xu (1 Xu = 100đ), không vượt phần còn phải trả sau voucher
  v_coin_cap := least(floor(p_subtotal * 0.10 / 100)::int, floor((p_subtotal - v_voucher_discount) / 100.0)::int, v_balance::int);
  if v_coins > 0 then
    if v_coins < 10 then perform public.api_error(400, 'COINS_BELOW_MIN', 'Cần dùng tối thiểu 10 Xu.'); end if;
    v_coins := least(v_coins, v_coin_cap);
    if v_coins < 10 then perform public.api_error(409, 'COINS_NOT_APPLICABLE', 'Đơn này chưa đủ điều kiện dùng tối thiểu 10 Xu.'); end if;
  end if;
  -- SH04: the threshold applies to merchandise after vouchers and coins.
  v_net := p_subtotal - v_voucher_discount - v_coins * 100;
  v_ship := public.shipping_quote(p_region,case when p_subtotal>0 then greatest(1,v_net) else 0 end);
  if p_lock and p_order_id is not null then
    select request_extras->>'shippingQuoteId' into v_quote from public.orders where id=p_order_id;
    v_parcel := public.dispatch_parcel(p_order=>p_order_id);
    if v_quote is not null then
      select parcel into v_saved from public.shipping_quotes where id=v_quote::uuid and user_id=p_user;
      if v_saved is not null and (v_saved-'destination') is distinct from v_parcel then
        perform public.api_error(409,'SHIPPING_QUOTE_EXPIRED','Kiện hàng đã thay đổi. Vui lòng kiểm tra lại phí.');
      end if;
    end if;
    if v_quote is not null and exists (
      select 1 from public.shipping_quotes q where q.id=v_quote::uuid and q.user_id=p_user and q.raw_fee>0
        and ((q.customer_fee=0) is distinct from ((v_ship->>'fee')::int=0))
    ) then
      perform public.api_error(409,'SHIPPING_QUOTE_EXPIRED','Ưu đãi đã thay đổi. Vui lòng kiểm tra lại phí giao hàng.');
    end if;
    insert into public.shipments(order_id,parcel) values (p_order_id,coalesce(v_saved,v_parcel));
  end if;
  return jsonb_build_object(
    'subtotal', p_subtotal,
    'shipping', v_ship,
    'shippingFee', (v_ship ->> 'fee')::int,
    'voucher', v_voucher,
    'voucherDiscount', v_voucher_discount,
    'coinBalance', v_balance,
    'coinCap', greatest(v_coin_cap, 0),
    'coinUsed', v_coins,
    'coinDiscount', v_coins * 100,
    'total', p_subtotal - v_voucher_discount - v_coins * 100 + (v_ship ->> 'fee')::int
  );
end $$;
-- SH06: once the last member pays, also consider the orders of the earlier
-- members. Orders containing multiple groups must pass every group check.
create or replace function public.dispatch_candidates(p_order text)
returns jsonb language sql stable security definer set search_path='' as $$
  with paid as (select id from public.orders where id=p_order and status='PAID_DEMO'),
  candidates as (
    select id from paid union
    select b.order_id from paid join public.order_items a on a.order_id=paid.id
      join public.order_items b on a.kind='group' and b.kind='group' and b.group_ref=a.group_ref
  )
  select coalesce(jsonb_agg(o.id order by o.id),'[]'::jsonb)
    from candidates c join public.orders o on o.id=c.id
   where o.status='PAID_DEMO' and o.fulfillment_status='WAITING_PICKUP' and o.tracking_code is null
     and not exists (select 1 from public.order_items i left join public.buying_groups g on g.id=public.buying_group_id(i.group_ref)
      where i.order_id=o.id and i.kind='group' and g.status is distinct from 'COMPLETED')
$$;

-- SH06: serialize calls from a callback, a retry and the last group member.
-- If a worker disconnects, another invocation can resume with the same GHN key.
create or replace function public.claim_waybill(p_order text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  v public.shipments;
begin
  select * into o from public.orders where id=p_order for update;
  if not found or o.status<>'PAID_DEMO' then return null; end if;
  if o.tracking_code is not null then return jsonb_build_object('trackingCode',o.tracking_code); end if;
  if not (public.dispatch_candidates(p_order) ? p_order) then return null; end if;
  insert into public.shipments(order_id,parcel) values(p_order,public.dispatch_parcel(p_order=>p_order))
    on conflict(order_id) do nothing;
  update public.shipments set claim=gen_random_uuid(),claim_until=clock_timestamp()+interval '60 seconds',
    attempts=attempts+1,last_error=null where order_id=p_order and (claim_until is null or claim_until<clock_timestamp())
    returning * into v;
  if not found then return null; end if;
  return jsonb_build_object('claim',v.claim,'parcel',v.parcel,'shipping',o.shipping,'subtotal',o.subtotal);
end $$;

create or replace function public.finish_waybill(p_order text,p_claim uuid,p_tracking text default null,
    p_fee int default null,p_expected timestamptz default null,p_error text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare o public.orders;
begin
  select * into o from public.orders where id=p_order for update;
  if not found or p_claim is null then return false; end if;
  update public.shipments set claim=null,claim_until=null,last_error=left(p_error,64)
    where order_id=p_order and claim=p_claim;
  if not found or p_error is not null or nullif(btrim(p_tracking),'') is null then return false; end if;
  if o.tracking_code is not null then return o.tracking_code=p_tracking; end if;
  if not (public.dispatch_candidates(p_order) ? p_order) then return false; end if;
  update public.orders set tracking_code=btrim(p_tracking),carrier='GHN',ghn_status='ready_to_pick',
    carrier_shipping_fee=p_fee,expected_delivery_at=coalesce(p_expected,expected_delivery_at)
    where id=p_order and tracking_code is null;
  return found;
end $$;
revoke all on function public.dispatch_candidates(text),public.claim_waybill(text),
  public.finish_waybill(text,uuid,text,int,timestamptz,text) from public,anon,authenticated;
grant execute on function public.dispatch_candidates(text),public.claim_waybill(text),
  public.finish_waybill(text,uuid,text,int,timestamptz,text) to service_role;
