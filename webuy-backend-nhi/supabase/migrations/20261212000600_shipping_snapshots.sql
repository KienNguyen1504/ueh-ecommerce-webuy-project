-- SH05: order-level shipping. One parcel per order, as used by create-shipment.
-- shipping_fee is the amount charged to the buyer. Keep checkout amounts even
-- when the carrier later invoices the shop a different amount.
alter table public.orders
  add column if not exists raw_shipping_fee int check (raw_shipping_fee >= 0),
  add column if not exists shipping_fee_estimated boolean not null default false,
  add column if not exists carrier_shipping_fee int check (carrier_shipping_fee >= 0),
  add column if not exists carrier text not null default 'WEBUY_FALLBACK',
  add column if not exists tracking_code text check (tracking_code = btrim(tracking_code) and length(tracking_code) between 1 and 100),
  add column if not exists ghn_status text check (length(btrim(ghn_status)) between 1 and 80),
  add column if not exists expected_delivery_at timestamptz;

-- Backfill once. A non-zero historical charge is already the original fee.
-- Infer a waiver only for an eligible free order. Never reprice a past order.
update public.orders o set raw_shipping_fee = case
  when shipping_fee = 0 and subtotal > 0 and (public.shipping_quote(region_code,subtotal)->>'fee')::int = 0
    then (public.shipping_quote(region_code,subtotal)->>'baseFee')::int
  else shipping_fee end,
  shipping_fee_estimated = (shipping_fee = 0 and subtotal > 0)
where raw_shipping_fee is null;
alter table public.orders alter column raw_shipping_fee set default 0,
  alter column raw_shipping_fee set not null,
  add column if not exists shipping_discount int generated always as (raw_shipping_fee - shipping_fee) stored
    check (shipping_discount >= 0);
create unique index if not exists orders_tracking_unique on public.orders (upper(tracking_code)) where tracking_code is not null;

-- The deployed shipment function reads package sizes. Leave unknown values
-- null so the carrier adapter can use its existing parcel defaults.
alter table public.products
  add column if not exists weight_grams int check (weight_grams > 0),
  add column if not exists length_cm int check (length_cm > 0),
  add column if not exists width_cm int check (width_cm > 0),
  add column if not exists height_cm int check (height_cm > 0);

-- Only the shipping service can issue short-lived quotes. Clients receive
-- an opaque ID, never authority to specify a discount or change the total.
create table if not exists public.shipping_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_ids uuid[] not null check (cardinality(item_ids)>0),
  region_code text not null,
  province_id int not null check (province_id>0),
  district_id int not null check (district_id>0),
  ward_code text not null check (ward_code ~ '^[A-Za-z0-9_-]{1,20}$'),
  subtotal int not null check (subtotal>0),
  carrier text not null check (carrier in ('GHN','WEBUY_FALLBACK')),
  raw_fee int not null check (raw_fee>=0),
  customer_fee int not null check (customer_fee between 0 and raw_fee),
  expected_delivery_at timestamptz,
  expires_at timestamptz not null default (now() + interval '10 minutes')
);
alter table public.shipping_quotes enable row level security;
revoke all on public.shipping_quotes from public,anon,authenticated;
grant insert,select,delete on public.shipping_quotes to service_role;
create index if not exists shipping_quotes_expiry on public.shipping_quotes(expires_at);

-- create-shipment currently sends total_fee as raw_shipping_fee when a
-- waybill is assigned. Route that cost to its own field, even for free orders.
create or replace function public.capture_carrier_fee()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.subtotal > 0 then
    if old.tracking_code is null and new.tracking_code is not null and new.carrier='GHN' then
      new.carrier_shipping_fee := new.raw_shipping_fee;
      new.raw_shipping_fee := old.raw_shipping_fee;
    elsif new.raw_shipping_fee is distinct from old.raw_shipping_fee then
      perform public.api_error(409,'SHIPPING_PRICE_LOCKED','Phí vận chuyển đã chốt khi đặt đơn.');
    end if;
    if new.shipping_fee is distinct from old.shipping_fee then
      perform public.api_error(409,'SHIPPING_PRICE_LOCKED','Phí vận chuyển đã chốt khi đặt đơn.');
    end if;
  end if;
  return new;
end $$;
revoke all on function public.capture_carrier_fee() from public,anon,authenticated;
drop trigger if exists orders_capture_carrier_fee on public.orders;
create trigger orders_capture_carrier_fee before update of raw_shipping_fee,shipping_fee on public.orders
  for each row execute function public.capture_carrier_fee();

create or replace function public.place_order(
  p_cart_item_ids uuid[], p_shipping jsonb, p_client_request_id uuid,
  p_voucher_code text default null, p_use_coins int default 0
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_cart uuid;
  v_existing public.orders;
  v_item_ids uuid[];
  v_order_id text;
  v_line record;
  v_slot public.group_reservations;
  v_unit_price int;
  v_line_total int;
  v_subtotal int := 0;
  v_name text := btrim(coalesce(p_shipping ->> 'name', ''));
  v_phone text := regexp_replace(coalesce(p_shipping ->> 'phone', ''), '[\s.-]', '', 'g');
  v_address text := btrim(coalesce(p_shipping ->> 'address', ''));
  v_region text := lower(btrim(coalesce(nullif(p_shipping ->> 'regionCode', ''), 'all')));
  v_shipping jsonb;
  v_extras jsonb := jsonb_build_object('voucher', nullif(upper(btrim(coalesce(p_voucher_code, ''))), ''),
                                       'coins', greatest(coalesce(p_use_coins, 0), 0));
  v_pricing jsonb;
  v_quote_id text := nullif(btrim(p_shipping->>'shippingQuoteId'),'');
  v_quote public.shipping_quotes;
  v_raw_fee int;
  v_customer_fee int;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if p_client_request_id is null then
    perform public.api_error(400, 'REQUEST_ID_REQUIRED', 'Thiếu mã yêu cầu đặt hàng.');
  end if;
  if v_region !~ '^[a-z]{2,4}$' then perform public.api_error(400, 'INVALID_REGION', 'Khu vực giao hàng không hợp lệ.'); end if;
  v_shipping := jsonb_build_object('name', v_name, 'phone', v_phone, 'address', v_address);
  if v_region <> 'all' then v_shipping := v_shipping || jsonb_build_object('regionCode', v_region); end if;
  if v_quote_id is not null then
    if v_quote_id !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
      perform public.api_error(400,'INVALID_SHIPPING_QUOTE','Mã báo phí không hợp lệ.');
    end if;
    v_extras := v_extras || jsonb_build_object('shippingQuoteId',v_quote_id);
  end if;
  v_item_ids := array(select distinct item from unnest(p_cart_item_ids) as items(item) order by item);
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_client_request_id::text, 0));
  select * into v_existing from public.orders where user_id = v_uid and client_request_id = p_client_request_id;
  if found then
    if (v_existing.shipping - array['provinceId','districtId','wardCode']) is distinct from v_shipping
       or (v_existing.request_cart_item_ids is not null and v_existing.request_cart_item_ids is distinct from v_item_ids)
       or coalesce(v_existing.request_extras, jsonb_build_object('voucher', null, 'coins', 0)) is distinct from v_extras then
      perform public.api_error(409, 'IDEMPOTENCY_KEY_REUSED', 'Mã yêu cầu đặt đơn đã dùng cho nội dung khác.');
    end if;
    return public.order_json(v_existing.id) || jsonb_build_object('replayed', true);
  end if;
  perform public.enforce_rate_limit('place_order', 10, 60);

  if char_length(v_name) not between 2 and 80 then perform public.api_error(400, 'INVALID_NAME', 'Vui lòng nhập họ tên người nhận.'); end if;
  if v_phone !~ '^\+?[0-9]{9,12}$' then perform public.api_error(400, 'INVALID_PHONE', 'Số điện thoại người nhận không hợp lệ.'); end if;
  if char_length(v_address) not between 5 and 200 then perform public.api_error(400, 'INVALID_ADDRESS', 'Vui lòng nhập địa chỉ nhận hàng.'); end if;
  if cardinality(v_item_ids) = 0 then
    perform public.api_error(400, 'EMPTY_ORDER', 'Hãy chọn ít nhất 1 sản phẩm.');
  end if;
  v_cart := public.my_cart_id();
  -- Kiểm tra lại sau khi lấy khóa. Hai request khác key không được tạo đơn rỗng.
  perform public.release_expired_holds();
  perform g.id from public.buying_groups g where g.id in (
    select public.buying_group_id(ci.group_ref) from public.cart_items ci
     where ci.cart_id = v_cart and ci.id = any (v_item_ids) and ci.kind = 'group'
  ) order by g.id for update;
  perform id from public.cart_items where cart_id = v_cart and id = any (v_item_ids) order by id for update;
  if (select count(*) from public.cart_items where cart_id = v_cart and id = any (v_item_ids))
     <> cardinality(v_item_ids) then
    perform public.api_error(400, 'INVALID_CART_ITEMS', 'Có sản phẩm không nằm trong giỏ hàng của bạn.');
  end if;


  v_order_id := 'WB' || to_char(now(), 'YYMMDD') || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.orders (id, user_id, status, subtotal, total, shipping, client_request_id,
                             request_cart_item_ids, request_extras, region_code, payment_expires_at)
  values (v_order_id, v_uid, 'PENDING', 0, 0, v_shipping, p_client_request_id, v_item_ids, v_extras, v_region, v_expires);

  for v_line in
    select ci.id, ci.product_id, ci.kind, ci.group_ref, ci.quantity
      from public.cart_items ci where ci.cart_id = v_cart and ci.id = any (v_item_ids)
     order by ci.product_id, ci.id for update
  loop
    if v_line.kind = 'group' then
      if v_line.quantity <> 1 then
        perform public.api_error(400, 'INVALID_GROUP_QUANTITY', 'Mỗi suất mua chung mua một sản phẩm.');
      end if;
      v_slot := public.require_group_checkout_slot(v_uid, v_line.product_id, v_line.group_ref, clock_timestamp());
    end if;
    perform public.take_stock(v_line.product_id, v_line.quantity);
    v_unit_price := case when v_line.kind = 'group' then v_slot.unit_price_snapshot
                         else public.price_for(v_line.product_id, v_line.kind) end;
    v_line_total := v_unit_price * v_line.quantity;

    insert into public.stock_holds (product_id, user_id, order_id, quantity, expires_at)
    values (v_line.product_id, v_uid, v_order_id, v_line.quantity, v_expires);
    insert into public.order_items (order_id, product_id, kind, group_ref, quantity, product_name, product_image,
                                    retail_price_snapshot, group_price_snapshot, unit_price, line_total)
    select v_order_id, p.id, v_line.kind, v_line.group_ref, v_line.quantity, p.name, p.image_path,
           p.retail_price, case when v_line.kind = 'group' then v_unit_price else p.group_price end,
           v_unit_price, v_line_total
      from public.products p where p.id = v_line.product_id;
    v_subtotal := v_subtotal + v_line_total;

    if v_line.kind = 'group' then
      update public.group_reservations set pending_order_id = v_order_id where id = v_slot.id;
      v_expires := least(v_expires, v_slot.hold_expires_at);
    end if;
  end loop;

  -- Voucher (khóa dòng, tranh lượt cuối chỉ 1 người được), Xu (khóa ví), phí ship: tính hoàn toàn ở server
  v_pricing := public.checkout_pricing(v_uid, v_subtotal, v_region, p_voucher_code, p_use_coins, true, v_order_id);
  v_raw_fee := (v_pricing #>> '{shipping,baseFee}')::int;
  v_customer_fee := (v_pricing ->> 'shippingFee')::int;
  if v_quote_id is not null then
    -- Consume atomically, after the replay check. A failed order rolls this back.
    delete from public.shipping_quotes
     where id=v_quote_id::uuid and user_id=v_uid and expires_at>clock_timestamp()
       and item_ids=v_item_ids and subtotal=v_subtotal and region_code=v_region
     returning * into v_quote;
    if not found then
      perform public.api_error(409,'SHIPPING_QUOTE_EXPIRED','Báo phí đã hết hạn hoặc giỏ hàng đã thay đổi. Hãy kiểm tra lại phí giao hàng.');
    end if;
    v_raw_fee := v_quote.raw_fee;
    v_customer_fee := v_quote.customer_fee;
    v_shipping := v_shipping || jsonb_build_object('provinceId',v_quote.province_id,
        'districtId',v_quote.district_id,'wardCode',v_quote.ward_code);
  end if;
  if v_pricing -> 'voucher' is not null and jsonb_typeof(v_pricing -> 'voucher') = 'object' then
    update public.vouchers set used_count = used_count + 1 where code = v_pricing -> 'voucher' ->> 'code';
    insert into public.voucher_redemptions (code, user_id, order_id, discount)
    values (v_pricing -> 'voucher' ->> 'code', v_uid, v_order_id, (v_pricing ->> 'voucherDiscount')::int);
  end if;
  if (v_pricing ->> 'coinUsed')::int > 0 then
    perform public.coin_apply(v_uid, 'order-debit:' || v_order_id, -((v_pricing ->> 'coinUsed')::int),
      'Dùng Xu cho đơn ' || v_order_id, v_order_id);
  end if;

  if v_expires <= clock_timestamp() then
    perform public.api_error(409, 'RESERVATION_EXPIRED', 'Suất đã hết hạn, vui lòng chọn lại nhóm.');
  end if;
  update public.stock_holds set expires_at = v_expires where order_id = v_order_id and expires_at > v_expires;
  update public.orders set
    payment_expires_at = v_expires,
    subtotal = v_subtotal,
    shipping = v_shipping,
    carrier = coalesce(v_quote.carrier,'WEBUY_FALLBACK'),
    expected_delivery_at = v_quote.expected_delivery_at,
    raw_shipping_fee = v_raw_fee,
    shipping_fee = v_customer_fee,
    voucher_code = v_pricing -> 'voucher' ->> 'code',
    voucher_discount = (v_pricing ->> 'voucherDiscount')::int,
    coin_used = (v_pricing ->> 'coinUsed')::int,
    coin_discount = (v_pricing ->> 'coinDiscount')::int,
    discount = (v_pricing ->> 'voucherDiscount')::int + (v_pricing ->> 'coinDiscount')::int,
    total = (v_pricing ->> 'total')::int - (v_pricing ->> 'shippingFee')::int + v_customer_fee
  where id = v_order_id;
  delete from public.cart_items where cart_id = v_cart and id = any (v_item_ids);
  return public.order_json(v_order_id);
end $$;

create or replace function public.order_json(p_order_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id,
    'status', o.status,
    'subtotal', o.subtotal,
    'discount', o.discount,
    'rawShippingFee', o.raw_shipping_fee,
    'shippingDiscount', o.shipping_discount,
    'shippingFeeEstimated', o.shipping_fee_estimated,
    'shippingFee', o.shipping_fee,
    'carrier', o.carrier,
    'carrierShippingFee', case when public.is_admin() then o.carrier_shipping_fee end,
    'trackingCode', o.tracking_code,
    'ghnStatus', o.ghn_status,
    'expectedDeliveryAt', o.expected_delivery_at,
    'voucherCode', o.voucher_code,
    'voucherDiscount', o.voucher_discount,
    'coinUsed', o.coin_used,
    'coinDiscount', o.coin_discount,
    'total', o.total,
    'shipping', o.shipping,
    'regionCode', o.region_code,
    'fulfillmentStatus', o.fulfillment_status,
    'shippedAt', o.shipped_at,
    'deliveredAt', o.delivered_at,
    'createdAt', o.created_at,
    'paymentExpiresAt', o.payment_expires_at,
    'paidAt', o.paid_at,
    'cancelledAt', o.cancelled_at,
    'refundedAt', o.refunded_at,
    'cancelReason', o.cancel_reason,
    'payment', (select jsonb_build_object('id', t.id, 'provider', t.provider, 'status', t.status, 'amount', t.amount)
                  from public.payment_transactions t where t.order_id = o.id order by t.created_at desc limit 1),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'productId', i.product_id, 'name', i.product_name, 'image', i.product_image,
                'kind', i.kind, 'groupId', i.group_ref, 'quantity', i.quantity,
                'unitPrice', i.unit_price, 'retailPrice', i.retail_price_snapshot,
                'groupPrice', i.group_price_snapshot, 'lineTotal', i.line_total) order by i.id)
              from public.order_items i where i.order_id = o.id), '[]'::jsonb)
  )
  from public.orders o where o.id = p_order_id
$$;

-- The internal serializer is used by owner, seller and admin RPCs only.
revoke all on function public.order_json(text) from public,anon,authenticated;
revoke all on function public.place_order(uuid[],jsonb,uuid,text,int) from public,anon;
grant execute on function public.place_order(uuid[],jsonb,uuid,text,int) to authenticated;
grant execute on function public.shipping_quote(text,int) to service_role;
