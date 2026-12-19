-- Công khai nhóm khi chủ nhóm đã thanh toán; không tính báo giá đã ẩn.
do $m$
declare f regprocedure := 'public.search_products(text,text,integer,integer,text,integer,integer,integer,integer,integer,integer,text,text)'::regprocedure;
d text := pg_get_functiondef(f);
old_rule text := $old$where g.status in ('OPEN', 'FULL') and g.ends_at > v_now$old$;
new_rule text := $new$where g.status in ('OPEN', 'FULL') and g.ends_at > v_now
       and exists (select 1 from public.group_reservations r join public.orders o on o.id=r.order_id
                    where r.group_id=g.id and r.user_id=g.creator_id and r.status='ORDERED' and o.status='PAID_DEMO')$new$;
begin
 if position(new_rule in d)>0 then return; end if;
 if position(old_rule in d)=0 then raise exception 'search_products changed; review required'; end if;
 execute replace(d,old_rule,new_rule);
end $m$;

create or replace function public.public_bid_highlights(p_limit integer default 6)
returns jsonb language sql stable security definer set search_path to '' as $f$
 select coalesce(jsonb_agg(x order by x->>'deadline'),'[]'::jsonb) from (
   select jsonb_build_object('id',b.id,'productType',b.product_type,'category',b.category,'people',b.people,
      'targetPrice',b.target_price,'deadline',b.deadline,
      'quotes',(select count(*) from public.seller_offers o where o.demand_id=b.id and not o.hidden),
      'bestPrice',(select min(price) from public.seller_offers o where o.demand_id=b.id and not o.hidden)) x
   from public.buyer_demands b where b.accepted_offer_id is null and b.deadline>now()
   order by b.created_at desc limit least(greatest(coalesce(p_limit,6),1),12)
 ) t
$f$;
