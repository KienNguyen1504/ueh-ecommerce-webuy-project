-- SH07. Keep payment, carrier facts and the operator's delivery stage separate.
alter table public.orders add column if not exists shipment_source text;
alter table public.orders add column if not exists shipment_updated_at timestamptz;
alter table public.orders add column if not exists ghn_event_at timestamptz;

-- The shipping queue is paid-only. A paid seat alone does not release a group.
create or replace function public.delivery_state(o public.orders)
returns text language sql stable security definer set search_path='' as $$
  select case
    when o.status in ('CANCELLED','REFUNDED_DEMO') then 'STOPPED'
    when o.status <> 'PAID_DEMO' then 'UNFULFILLED'
    when o.fulfillment_status='WAITING_PICKUP' and exists (
      select 1 from public.order_items i left join public.buying_groups g on g.id=public.buying_group_id(i.group_ref)
      where i.order_id=o.id and i.kind='group' and g.status is distinct from 'COMPLETED'
    ) then 'WAITING_GROUP'
    when o.shipment_source in ('ADMIN','SELLER') then o.fulfillment_status
    when o.ghn_status='cancel' then 'CARRIER_CANCELLED'
    when o.ghn_status in ('lost','damage','scrap','exception') then 'EXCEPTION'
    when o.ghn_status='delivery_fail' then 'DELIVERY_FAILED'
    when o.ghn_status in ('waiting_to_return','return','return_transporting','return_sorting','returning','return_fail') then 'RETURNING'
    else o.fulfillment_status end
$$;

create or replace function public.shipping_version(o public.orders)
returns text language sql stable security definer set search_path='' as $$
  select md5(concat_ws('|',o.status,public.delivery_state(o),o.fulfillment_status,o.tracking_code,
    o.ghn_status,o.shipment_source,extract(epoch from o.shipment_updated_at),extract(epoch from o.ghn_event_at)))
$$;

-- A store may see its own lines, but only a single-shop seller can advance a parcel.
create or replace function public.order_in_store(p_id text,p_store uuid,p_exclusive boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select p_store is not null and coalesce(
    case when p_exclusive then bool_and(p.store_id is not distinct from p_store)
         else bool_or(p.store_id=p_store) end,false)
  from public.order_items i left join public.products p on p.id=i.product_id where i.order_id=p_id
$$;
revoke all on function public.delivery_state(public.orders),public.shipping_version(public.orders),
  public.order_in_store(text,uuid,boolean) from public,anon,authenticated;

-- Keep order_json's existing signature, pricing snapshots and access restrictions.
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
    'deliveryState', public.delivery_state(o),
    'shippingVersion', public.shipping_version(o),
    'shipmentSource', coalesce(o.shipment_source,case when o.ghn_status is not null then 'GHN' end),
    'shipmentUpdatedAt', o.shipment_updated_at,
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

create or replace function public.shipping_watch(p_ids text[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.require_user(); shop uuid:=public.my_store_id();
begin
  if cardinality(p_ids)>100 then perform public.api_error(400,'INVALID_LIMIT','Tối đa 100 đơn mỗi lần.'); end if;
  return coalesce((select jsonb_object_agg(o.id,public.shipping_version(o))
    from public.orders o where o.id=any(p_ids) and (o.user_id=u or public.is_admin()
      or (public.my_role()='seller' and public.order_in_store(o.id,shop,false)))),'{}'::jsonb);
end $$;

create or replace function public.seller_list_orders(p_limit int default 30)
returns jsonb language plpgsql security definer set search_path='' as $$
declare shop uuid:=public.require_seller();
begin
  return coalesce((select jsonb_agg(
    (case when s.exclusive_shop then s.payload - 'payment' else
      (s.payload-array['payment','shipping','subtotal','discount','voucherCode','coinUsed','coinDiscount',
        'voucherDiscount','total','cancelReason']) || jsonb_build_object('items',(
         select jsonb_agg(line) from jsonb_array_elements(s.payload->'items') line
         join public.products p on p.id=line->>'productId' where p.store_id=shop))
     end) || jsonb_build_object('canManageShipment',s.exclusive_shop,
       'buyer',case when s.exclusive_shop then s.payload#>>'{shipping,name}' end)
    order by s.created_at desc,s.id)
    from (select o.id,o.created_at,public.order_json(o.id) as payload,
           public.order_in_store(o.id,shop,true) as exclusive_shop
           from public.orders o where exists (select 1 from public.order_items i join public.products p on p.id=i.product_id
             where i.order_id=o.id and p.store_id=shop)
           order by o.created_at desc,o.id limit least(greatest(coalesce(p_limit,30),1),100)) s),'[]'::jsonb);
end $$;

-- Re-check permissions and stage under the same lock used by GHN and SH06.
create or replace function public.update_order_fulfillment(p_order_id text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid:=public.require_user();
  o public.orders;
  state text;
  actor text:='ADMIN';
begin
  select * into o from public.orders where id=p_order_id for update;
  if not found then perform public.api_error(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng.'); end if;
  if not public.is_admin() then
    if public.my_role() is distinct from 'seller' or not public.order_in_store(o.id,public.my_store_id(),true) then
      perform public.api_error(403,'NOT_ORDER_SELLER','Bạn không quản lý đơn hàng này.');
    end if;
    actor:='SELLER';
  end if;
  if o.status<>'PAID_DEMO' then perform public.api_error(409,'ORDER_NOT_PAID','Đơn chưa thanh toán hoặc đã dừng.'); end if;
  state:=public.delivery_state(o);
  if state='WAITING_GROUP' then perform public.api_error(409,'WAITING_GROUP','Chờ đủ thành viên thanh toán.'); end if;
  if exists(select 1 from public.shipments where order_id=o.id and claim_until>clock_timestamp()) then
    perform public.api_error(409,'WAYBILL_BUSY','GHN đang tạo vận đơn. Hãy tải lại sau.');
  end if;
  if state=p_status and state in ('SHIPPING','DELIVERED','RETURNED') then return public.order_json(o.id); end if;
  if p_status is null or not ((state='WAITING_PICKUP' and p_status='SHIPPING')
      or (state in ('SHIPPING','DELIVERY_FAILED') and p_status in ('DELIVERED','RETURNED'))
      or (state='RETURNING' and p_status='RETURNED')) then
    perform public.api_error(409,'INVALID_FULFILLMENT_CHANGE','Trạng thái đã thay đổi hoặc bước giao hàng không hợp lệ. Hãy tải lại đơn.');
  end if;
  update public.orders set fulfillment_status=p_status,shipment_source=actor,shipment_updated_at=clock_timestamp(),
    shipped_at=coalesce(shipped_at,now()),delivered_at=case when p_status='DELIVERED' then now() else delivered_at end
    where id=o.id;
  perform public.notify(o.user_id,'order:'||o.id||':ship:'||p_status,'order','Đơn '||o.id||
    case p_status when 'SHIPPING' then ' đang được giao' when 'DELIVERED' then ' đã giao thành công'
      else ' đã hoàn về nơi gửi' end,'','order-payment.html?id='||o.id);
  return public.order_json(o.id);
end $$;

-- Edge reads only the code on an authorized order, never a code supplied by the caller.
create or replace function public.shipping_sync_target(p_order_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u uuid:=public.require_user(); o public.orders;
begin
  select * into o from public.orders where id=p_order_id;
  if not found then perform public.api_error(404,'ORDER_NOT_FOUND','Không tìm thấy đơn.'); end if;
  if o.user_id<>u and not public.is_admin() and
    not (public.my_role()='seller' and public.order_in_store(o.id,public.my_store_id(),true)) then
    perform public.api_error(403,'FORBIDDEN','Bạn không quản lý đơn hàng này.');
  end if;
  if o.status<>'PAID_DEMO' or public.delivery_state(o)='WAITING_GROUP' then
    perform public.api_error(409,'NOT_READY','Đơn chưa đủ điều kiện giao.');
  end if;
  if nullif(o.tracking_code,'') is null or o.carrier is distinct from 'GHN' then
    perform public.api_error(409,'NO_TRACKING_CODE','Đơn chưa có vận đơn GHN.');
  end if;
  return jsonb_build_object('code',o.tracking_code,'version',public.shipping_version(o));
end $$;

-- Only the Edge service can submit GHN observations. A late response must
-- match both the current waybill and the version seen before calling GHN.
create or replace function public.apply_ghn_status(p_order_id text,p_tracking text,p_version text,
  p_status text,p_event_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  o public.orders;
  stage text;
  prior text;
  result text;
  rejected jsonb:='{"ok":false,"code":"STALE_SHIPMENT"}'::jsonb;
begin
  select * into o from public.orders where id=p_order_id for update;
  if not found or o.status<>'PAID_DEMO' or o.carrier is distinct from 'GHN' or o.tracking_code is null
     or o.tracking_code is distinct from p_tracking or public.shipping_version(o) is distinct from p_version then
    return rejected;
  end if;
  prior:=public.delivery_state(o);
  if prior='WAITING_GROUP' then return rejected; end if;
  stage:=case
    when p_status in ('ready_to_pick','picking','money_collect_picking') then 'WAITING_PICKUP'
    when p_status in ('picked','storing','sorting','transporting','delivering','money_collect_delivering',
      'delivery_fail','waiting_to_return','return','return_transporting','return_sorting','returning','return_fail') then 'SHIPPING'
    when p_status='delivered' then 'DELIVERED'
    when p_status='returned' then 'RETURNED'
    when p_status in ('cancel','exception','lost','damage','scrap') then o.fulfillment_status
  end;
  if stage is null then return jsonb_build_object('ok',false,'code','INVALID_SHIPMENT'); end if;
  if p_status is distinct from o.ghn_status or o.shipment_source in ('SELLER','ADMIN') then
    if (o.ghn_event_at is not null and (p_event_at is null or p_event_at<=o.ghn_event_at))
       or (o.shipment_source in ('SELLER','ADMIN') and p_event_at is not null and p_event_at<=o.shipment_updated_at)
       or (prior in ('DELIVERED','RETURNED','CARRIER_CANCELLED','EXCEPTION') and
           not ((prior='DELIVERED' and p_status='delivered') or (prior='RETURNED' and p_status='returned')))
       or (prior='RETURNING' and p_status not in ('waiting_to_return','return','return_transporting',
          'return_sorting','returning','return_fail','returned','exception','lost','damage','scrap'))
       or (o.fulfillment_status='SHIPPING' and stage='WAITING_PICKUP') then return rejected;
    end if;
    update public.orders set fulfillment_status=stage,ghn_status=p_status,shipment_source='GHN',
      shipment_updated_at=clock_timestamp(),ghn_event_at=p_event_at,
      shipped_at=case when stage in ('SHIPPING','DELIVERED','RETURNED') then coalesce(shipped_at,p_event_at,now()) else shipped_at end,
      delivered_at=case when stage='DELIVERED' then coalesce(delivered_at,p_event_at,now()) else delivered_at end
      where id=o.id returning * into o;
    result:=public.delivery_state(o);
    if result<>prior then
      perform public.notify(o.user_id,'order:'||o.id||':ship:'||result,'order','Đơn '||o.id||
        case result when 'SHIPPING' then ' đang được giao' when 'DELIVERED' then ' đã giao thành công'
          when 'RETURNED' then ' đã hoàn về nơi gửi' when 'RETURNING' then ' đang chuyển hoàn'
          when 'DELIVERY_FAILED' then ' giao chưa thành công' when 'CARRIER_CANCELLED' then ' có vận đơn đã hủy'
          else ' cần kiểm tra vận chuyển' end,'Mã GHN '||o.tracking_code,'order-payment.html?id='||o.id);
    end if;
  elsif p_event_at is not null and (o.ghn_event_at is null or p_event_at>o.ghn_event_at) then
    update public.orders set ghn_event_at=p_event_at where id=o.id;
  end if;
  return jsonb_build_object('ok',true,'orderId',o.id,'trackingCode',o.tracking_code,'ghnStatus',p_status,
    'fulfillmentStatus',o.fulfillment_status,'deliveryState',public.delivery_state(o));
end $$;

-- SH09. Search the entire authorized result set before paging.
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
       and (p_fulfillment is null or public.delivery_state(o)=p_fulfillment)
       and (v_q is null or strpos(public.f_unaccent(concat_ws(' ',o.id,o.tracking_code,o.shipping->>'name',o.shipping->>'phone')),v_q)>0)
  ), page as (
    select * from matches order by created_at desc, id
      limit least(100,greatest(1,coalesce(p_limit,20))) offset greatest(0,p_offset)
  )
  select jsonb_build_object('total',(select count(*) from matches),'items',coalesce(
    jsonb_agg(public.order_json(o.id) || jsonb_build_object('userId',o.user_id)
      order by o.created_at desc, o.id),'[]'::jsonb)) into v_result from page o;
  return v_result;
end $$;

revoke all on function public.apply_ghn_status(text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.apply_ghn_status(text,text,text,text,timestamptz) to service_role;
revoke all on function public.shipping_sync_target(text),public.shipping_watch(text[]),
  public.seller_list_orders(int),public.update_order_fulfillment(text,text),
  public.admin_search_orders(text,text,text,int,int) from public,anon;
grant execute on function public.shipping_sync_target(text),public.shipping_watch(text[]),
  public.seller_list_orders(int),public.update_order_fulfillment(text,text),
  public.admin_search_orders(text,text,text,int,int) to authenticated;
