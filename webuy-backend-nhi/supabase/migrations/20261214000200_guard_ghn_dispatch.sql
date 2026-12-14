-- The GHN worker can only claim a WAITING_PICKUP order. A manual transition
-- without a code would permanently remove it from the retry queue.
create or replace function public.guard_ghn_dispatch()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.fulfillment_status='WAITING_PICKUP' and new.fulfillment_status in ('SHIPPING','DELIVERED')
     and new.status='PAID_DEMO' and nullif(btrim(new.tracking_code),'') is null
     and (new.carrier='GHN' or nullif(btrim(new.shipping->>'wardCode'),'') is not null) then
    perform public.api_error(409,'WAYBILL_REQUIRED','Cần có mã vận đơn GHN trước khi bắt đầu giao.');
  end if;
  return new;
end $$;
revoke all on function public.guard_ghn_dispatch() from public,anon,authenticated;
drop trigger if exists orders_guard_ghn_dispatch on public.orders;
create trigger orders_guard_ghn_dispatch before update of fulfillment_status on public.orders
  for each row execute function public.guard_ghn_dispatch();
