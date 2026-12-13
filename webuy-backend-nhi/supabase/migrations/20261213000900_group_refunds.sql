-- Keep the original successful charge and record its full sandbox reversal separately.
create table if not exists public.group_refunds (
  order_id text primary key references public.orders(id) on delete cascade,
  amount int not null check (amount>=0),
  refunded_at timestamptz not null
);
alter table public.group_refunds enable row level security;
revoke all on public.group_refunds from public,anon,authenticated;

-- Both callers lock the order first. Group locks serialize the final payment with cancellation.
create or replace function public.cancel_locked_order(o public.orders,p_reason text)
returns void language plpgsql set search_path='' as $$
declare i record;
begin
  if o.status not in ('DRAFT','PENDING','PAID_DEMO') then
    perform public.api_error(409,'ORDER_NOT_CANCELLABLE','Không thể hủy đơn đã giao hoặc đã hoàn tiền.');
  end if;
  perform public.lock_order_groups(o.id);
  if o.status='PAID_DEMO' then
    if public.delivery_state(o) is distinct from 'WAITING_GROUP' or o.tracking_code is not null then
      perform public.api_error(409,'ORDER_NOT_CANCELLABLE','Đơn đã chuyển sang xử lý giao hàng, không thể hủy.');
    end if;
    if exists(select 1 from public.shipments where order_id=o.id and claim_until>clock_timestamp()) then
      perform public.api_error(409,'SHIPMENT_BUSY','Đang tạo vận đơn. Vui lòng thử lại sau ít phút.');
    end if;
    insert into public.group_refunds(order_id,amount,refunded_at) values(o.id,o.total,now());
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
    refunded_at=case when o.status='PAID_DEMO' then now() end,
    cancel_reason=left(coalesce(nullif(btrim(p_reason),''),'Người mua hủy'),200) where id=o.id;
end $$;
revoke all on function public.cancel_locked_order(public.orders,text) from public,anon,authenticated;

create or replace function public.cancel_order(p_order_id text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid := public.require_user();
  o public.orders;
begin
  select * into o from public.orders where id=p_order_id and (user_id=u or public.is_admin()) for update;
  if not found then perform public.api_error(404,'ORDER_NOT_FOUND','Không tìm thấy đơn hàng.'); end if;
  if o.status='CANCELLED' then return public.order_json(o.id); end if;
  perform public.cancel_locked_order(o,p_reason);
  return public.order_json(o.id);
end $$;

create or replace function public.settle_expired_groups()
returns int language plpgsql set search_path='' as $$
declare o public.orders; n int:=0;
begin
  perform public.expire_buying_groups(500);
  for o in select x.* from public.orders x
    where x.status in ('PENDING','PAID_DEMO') and x.tracking_code is null
      and (x.status='PENDING' or x.fulfillment_status='WAITING_PICKUP')
      and exists(select 1 from public.order_items i join public.buying_groups g
        on g.id=public.buying_group_id(i.group_ref)
        where i.order_id=x.id and i.kind='group' and g.status='EXPIRED')
      and not exists(select 1 from public.shipments sh where sh.order_id=x.id and sh.claim_until>clock_timestamp())
    order by x.id limit 500 for update of x skip locked loop
    perform public.cancel_locked_order(o,'Nhóm hết hạn khi chưa đủ người thanh toán');
    n:=n+1;
  end loop;
  return n;
end $$;
revoke all on function public.settle_expired_groups() from public,anon,authenticated;
do $$
begin
  if exists(select 1 from pg_available_extensions where name='pg_cron' and installed_version is null) then
    create extension if not exists pg_cron;
  end if;
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('webuy-settle-expired-groups','* * * * *','select public.settle_expired_groups()');
  end if;
end $$;
