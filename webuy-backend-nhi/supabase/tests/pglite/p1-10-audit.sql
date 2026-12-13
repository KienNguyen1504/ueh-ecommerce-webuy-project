-- P1-10. Read-only aggregate for the SQL editor. No individual order data.
-- Count inconsistencies, not a reconstruction of historical carrier quotes.
with a as materialized (
  select o.*, public.order_json(o.id) as j, public.delivery_state(o) as state
  from public.orders o
)
select count(*) as orders,
  count(*) filter (where shipping_fee is distinct from raw_shipping_fee - shipping_discount
    or shipping_fee < 0 or shipping_discount < 0) as bad_fee,
  count(*) filter (where total is distinct from subtotal - discount + shipping_fee) as bad_total,
  count(*) filter (where (j->>'shippingFee')::int is distinct from shipping_fee
    or (j->>'rawShippingFee')::int is distinct from raw_shipping_fee
    or (j->>'shippingDiscount')::int is distinct from shipping_discount
    or (j->>'total')::int is distinct from total
    or j->>'deliveryState' is distinct from state
    or j->>'trackingCode' is distinct from tracking_code) as bad_view,
  count(*) filter (where exists (
    select 1 from public.payment_transactions p
    where p.order_id = a.id and p.amount is distinct from a.total
  )) as bad_payment,
  count(*) filter (where shipping_fee_estimated) as estimated,
  count(*) filter (where state = 'WAITING_PICKUP') as waiting,
  count(*) filter (where state = 'SHIPPING') as shipping,
  count(*) filter (where state = 'DELIVERED') as delivered,
  count(*) filter (where status = 'PAID_DEMO' and tracking_code is not null) as tracked
from a;
