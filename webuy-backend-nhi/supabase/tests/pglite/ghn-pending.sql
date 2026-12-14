-- Read-only diagnostic for administrators. No addresses, phone numbers, keys or payment details.
select o.id as order_id, o.paid_at at time zone 'Asia/Ho_Chi_Minh' as paid_vn,
       public.delivery_state(o) as delivery_state, o.carrier,
       coalesce(s.attempts,0) as attempts, s.last_error,
       case
         when public.delivery_state(o)='WAITING_GROUP' then 'WAITING_GROUP'
         when o.fulfillment_status<>'WAITING_PICKUP' then 'CHECK_MANUAL_TRANSITION'
         when nullif(o.shipping->>'wardCode','') is null then 'CHECK_ADDRESS'
         when s.claim_until>clock_timestamp() then 'WAYBILL_BUSY'
         when coalesce(s.attempts,0)=0 then 'NO_ATTEMPT_RECORDED'
         else coalesce(s.last_error,'CHECK_DISPATCH_LOG')
       end as diagnostic
from public.orders o left join public.shipments s on s.order_id=o.id
where o.status='PAID_DEMO' and o.tracking_code is null
  and (o.carrier='GHN' or nullif(o.shipping->>'wardCode','') is not null)
order by o.paid_at desc nulls last, o.id
limit 50;
