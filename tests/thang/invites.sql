-- Only synthetic fixtures. Execute as a single transaction. No external payments.
begin;
do $test$
declare
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); u uuid; g uuid:=gen_random_uuid();
 shop uuid; prod text:=replace(g::text,'-',''); code text; token uuid; ord text;
 slot_id uuid; i int; j int;
begin
 insert into auth.users(id,email,raw_user_meta_data) values(a,a||'@example.invalid','{}'),(b,b||'@example.invalid','{}');
 insert into public.stores(name,slug) values('QA Shop',prod) returning id into shop;
 insert into public.categories(id,name) values(prod,prod);
 insert into public.products(id,slug,store_id,category_id,name,retail_price,group_price,status,stock_available)
 values(prod,prod,shop,prod,'Invite QA',250000,100000,'published',99);
 insert into public.buying_groups(id,creator_id,product_id,capacity,region_code,ends_at)
 values(g,a,prod,2,'all',now()+interval '2 hours');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated')::text,true);
 set local role authenticated;
 code:=public.webuy_invite_link();
 token:=public.webuy_invite_link(g)::uuid;
 if token is null or code is null then raise exception 'link missing';end if;
 reset role;
 foreach u in array array[b,a] loop
   perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
   set local role authenticated;
   perform public.webuy_invited_checkout(g,token);
   perform public.webuy_invited_checkout(g,token);
   reset role;
   ord:=u::text;
   insert into public.orders(id,user_id,subtotal,total,client_request_id,payment_expires_at)
     values(ord,u,100000,100000,gen_random_uuid(),now()+interval '4 minutes');
   insert into public.order_items(order_id,product_id,kind,group_ref,quantity,product_name,retail_price_snapshot,group_price_snapshot,unit_price,line_total)
     values(ord,prod,'group',g::text,1,'Invite QA',250000,100000,100000,100000);
   update public.group_reservations set pending_order_id=ord where group_id=g and user_id=u;
   update public.orders set status='PAID_DEMO',paid_at=now() where id=ord;
   if u=b and exists(select from wb_invites.awards where recipient=a) then raise exception 'before full group';end if;
 end loop;
 if (select count(*) from wb_invites.joins where slot in (select id from public.group_reservations where group_id=g))<>1 then raise exception 'self/duplicate';end if;
 if (select balance from public.coin_wallets where user_id=a) is distinct from 10 then raise exception 'missing credit on payment';end if;
 update public.orders set fulfillment_status='SHIPPING',shipped_at=now() where id in (a::text,b::text);
 update public.orders set fulfillment_status='DELIVERED',delivered_at=now() where id in (a::text,b::text);
 update public.orders set fulfillment_status='DELIVERED' where id=b::text;
 if (select balance from public.coin_wallets where user_id=a) is distinct from 10 then raise exception 'group credit';end if;
 update public.orders set status='REFUNDED_DEMO',refunded_at=now() where id=b::text;
 if (select balance from public.coin_wallets where user_id=a)<>0 then raise exception 'refund';end if;
 for i in 1..13 loop
   u:=gen_random_uuid();
   insert into auth.users(id,email,raw_user_meta_data) values(u,u||'@example.invalid',jsonb_build_object('webuy_ref',code));
   insert into public.orders(id,user_id,subtotal,total,client_request_id,created_at,voucher_discount,coin_discount,shipping_fee,raw_shipping_fee)
    values(u::text,u,220000,case when i=12 then 229900 else 230000 end,gen_random_uuid(),
      now()+case when i=13 then interval '31 days' else interval '0' end,15000,case when i=12 then 5100 else 5000 end,30000,30000);
   update public.orders set status='PAID_DEMO',paid_at=now() where id=u::text;
   update public.orders set fulfillment_status='DELIVERED',delivered_at=now() where id=u::text;
   if coalesce((select balance from public.coin_wallets where user_id=u),0)<>(case when i<=11 then 50 else 0 end) then raise exception 'welcome %',i;end if;
 end loop;
 if (select balance from public.coin_wallets where user_id=a) is distinct from 1350 then raise exception 'milestones or cap';end if;
 -- Five batches, six qualifying invitations and one below threshold per batch.
 -- First batch verifies 50/group, fifth verifies the combined 1,550 cap.
 for i in 1..5 loop
   g:=gen_random_uuid();
   insert into public.buying_groups(id,creator_id,product_id,capacity,region_code,ends_at)
     values(g,a,prod,7,'all',now()+interval '2 hours');
   insert into wb_invites.links(gid,sender) values(g,a) returning wb_invites.links.token into token;
   for j in 1..7 loop
     u:=gen_random_uuid();
     insert into auth.users(id,email,raw_user_meta_data) values(u,u||'@example.invalid','{}');
     insert into public.orders(id,user_id,status,subtotal,total,client_request_id,paid_at,coin_discount,shipping_fee,raw_shipping_fee)
       values(u::text,u,'PAID_DEMO',100000,case when j=1 then 129000 else 130000 end,gen_random_uuid(),now()+j*interval '1 second',case when j=1 then 1000 else 0 end,30000,30000);
     insert into public.group_reservations(group_id,user_id,status,unit_price_snapshot,hold_expires_at,confirmed_at,closed_at,order_id)
       values(g,u,'ORDERED',100000,now()+interval '5 minutes',now(),now(),u::text) returning id into slot_id;
     insert into wb_invites.joins values(slot_id,token);
   end loop;
   update public.buying_groups set status='COMPLETED',locked_at=now(),closed_at=now() where id=g;
   if (select balance from public.coin_wallets where user_id=a)<>1350+least(200,50*i) then raise exception 'group cap %',i;end if;
   if exists(select from wb_invites.awards aw join public.orders x on x.id=aw.oid where aw.gid=g and x.coin_discount>0) then raise exception 'shipping counted';end if;
 end loop;
end $test$;
select 'invites passed' as result;
rollback;
