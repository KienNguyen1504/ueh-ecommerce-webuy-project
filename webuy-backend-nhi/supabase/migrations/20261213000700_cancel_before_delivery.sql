-- An order can be cancelled until delivery. Only delivered orders can be refunded.
create or replace function public.order_status_guard()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.status = old.status then return new; end if;
  if old.status = 'PAID_DEMO' then
    if new.status = 'REFUNDED_DEMO' then
      if public.delivery_state(old) is distinct from 'DELIVERED' then
        perform public.api_error(409,'ORDER_NOT_DELIVERED','Chỉ hoàn tiền sau khi đã giao hàng.');
      end if;
      return new;
    elsif new.status = 'CANCELLED' then
      if public.delivery_state(old) = 'DELIVERED' then
        perform public.api_error(409,'ORDER_DELIVERED','Đơn đã giao. Vui lòng chọn hoàn tiền.');
      end if;
      return new;
    end if;
  end if;
  if (old.status = 'DRAFT' and new.status in ('PENDING','CANCELLED'))
     or (old.status = 'PENDING' and new.status in ('PAID_DEMO','CANCELLED')) then
    return new;
  end if;
  perform public.api_error(409,'INVALID_STATUS_CHANGE','Không thể chuyển trạng thái đơn hàng.');
  return new;
end $$;

create or replace function public.cancel_order(p_order_id text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid := public.require_user();
  o public.orders;
  i record;
begin
  select * into o from public.orders where id=p_order_id and (user_id=u or public.is_admin()) for update;
  if not found then perform public.api_error(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng.'); end if;
  if o.status='CANCELLED' then return public.order_json(o.id); end if;
  if o.status not in ('DRAFT','PENDING','PAID_DEMO') or public.delivery_state(o)='DELIVERED' then
    perform public.api_error(409,'ORDER_NOT_CANCELLABLE','Không thể hủy đơn đã giao hoặc đã hoàn tiền.');
  end if;
  perform public.lock_order_groups(o.id);
  if o.status='PAID_DEMO' then
    if exists(select 1 from public.shipments where order_id=o.id and claim_until>clock_timestamp()) then
      perform public.api_error(409,'SHIPMENT_BUSY','Đang tạo vận đơn. Vui lòng thử lại sau ít phút.');
    end if;
    for i in select product_id,sum(quantity)::int as qty from public.order_items
             where order_id=o.id group by product_id order by product_id loop
      update public.products set stock_available=stock_available+i.qty, stock_sold=greatest(0,stock_sold-i.qty)
        where id=i.product_id;
    end loop;
  else
    for i in select id from public.stock_holds where order_id=o.id and status='HELD' order by product_id,id loop
      perform public.close_hold(i.id,'RELEASED');
    end loop;
    update public.payment_transactions set status='CANCELLED',completed_at=now(),failure_reason='ORDER_CANCELLED'
      where order_id=o.id and status='PENDING';
  end if;
  -- Existing triggers release group slots, vouchers and coins.
  update public.orders set status='CANCELLED',cancelled_at=now(),
    cancel_reason=left(coalesce(nullif(btrim(p_reason),''),'Người mua hủy'),200) where id=o.id;
  return public.order_json(o.id);
end $$;

create or replace function public.admin_cancel_order(p_order_id text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.require_admin();
  return public.cancel_order(p_order_id,coalesce(nullif(btrim(p_reason),''),'Quản trị viên hủy'));
end $$;
