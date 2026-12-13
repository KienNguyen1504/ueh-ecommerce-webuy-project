-- P2-05. All writes go through RPC. The demand row serializes bids and acceptance.
create table if not exists public.buyer_demands (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  product_type text not null check (length(btrim(product_type)) between 2 and 100),
  category text not null check (length(category)<=100),
  people int not null check (people between 2 and 99),
  target_price int not null check (target_price>=1000),
  deadline timestamptz not null check (isfinite(deadline) and deadline>created_at),
  accepted_offer_id uuid,
  created_at timestamptz not null default now()
);
create table if not exists public.seller_offers (
  id uuid primary key default gen_random_uuid(),
  demand_id uuid not null references public.buyer_demands(id) on delete cascade,
  store_id uuid not null references public.stores(id),
  price int not null check (price>=1000),
  lead_time int not null check (lead_time between 1 and 90),
  note text not null check (length(note)<=500),
  unique (demand_id,store_id), unique (demand_id,id)
);
-- Reuse the name assigned by PostgreSQL on the original installation.
-- Add the circular FK only after both tables exist, without dropping existing bids.
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.buyer_demands'::regclass
      and conname = 'buyer_demands_id_accepted_offer_id_fkey'
      and contype = 'f' and confrelid = 'public.seller_offers'::regclass
  ) then
    alter table public.buyer_demands
      add constraint buyer_demands_id_accepted_offer_id_fkey
      foreign key (id,accepted_offer_id) references public.seller_offers(demand_id,id);
  end if;
end $$;
create index if not exists buyer_demands_owner on public.buyer_demands(buyer_id);
create index if not exists buyer_demands_open on public.buyer_demands(deadline) where accepted_offer_id is null;
alter table public.buyer_demands enable row level security;
alter table public.seller_offers enable row level security;
revoke all on public.buyer_demands, public.seller_offers from public, anon, authenticated;

create or replace function public.webuy_bids(p_action text, p_input jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  u uuid := public.require_user();
  shop uuid;
  d public.buyer_demands;
  chosen uuid;
begin
  if p_action='list' then
    select id into shop from public.stores where owner_id=u and public.my_role() in ('seller','admin');
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'mine',b.buyer_id=u,'productType',b.product_type,'people',b.people,
      'category',b.category,'targetPrice',b.target_price,'deadline',b.deadline,
      'acceptedQuoteId',b.accepted_offer_id,
      'status',case when b.accepted_offer_id is not null then 'locked'
                    when b.deadline<=now() then 'expired' else 'open' end,
      'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'seller',s.name,
        'price',o.price,'leadTime',o.lead_time,'note',o.note) order by o.price,o.id)
        from public.seller_offers o join public.stores s on s.id=o.store_id
        where o.demand_id=b.id and (b.buyer_id=u or o.store_id=shop)), '[]'::jsonb)
      ) order by b.created_at,b.id) from public.buyer_demands b
      where b.buyer_id=u or (shop is not null and
        ((b.deadline>now() and b.accepted_offer_id is null)
          or exists(select from public.seller_offers o where o.demand_id=b.id and o.store_id=shop)))), '[]'::jsonb);
  end if;
  perform public.enforce_rate_limit('webuy_bids',30,60);
  if p_action='create' then
    insert into public.buyer_demands(buyer_id,product_type,category,people,target_price,deadline)
    values(u,btrim(p_input->>'productType'),coalesce(p_input->>'category',''),
      (p_input->>'people')::int,(p_input->>'targetPrice')::int,(p_input->>'deadline')::timestamptz)
    returning * into d;
  else
    select * into d from public.buyer_demands where id=(p_input->>'id')::uuid for update;
    if not found or d.accepted_offer_id is not null or d.deadline<=clock_timestamp() then
      perform public.api_error(409,'BID_CLOSED','Yêu cầu không còn mở.');
    end if;
    if p_action='offer' and d.buyer_id<>u then
      shop:=public.require_seller();
      insert into public.seller_offers(demand_id,store_id,price,lead_time,note)
      values(d.id,shop,(p_input->>'price')::int,(p_input->>'leadTime')::int,coalesce(p_input->>'note',''))
      on conflict (demand_id,store_id) do update set id=gen_random_uuid(),price=excluded.price,lead_time=excluded.lead_time,note=excluded.note;
    elsif p_action='accept' and d.buyer_id=u then
      chosen:=(p_input->>'quoteId')::uuid;
      if not exists(select from public.seller_offers where demand_id=d.id and id=chosen) then
        perform public.api_error(400,'INVALID_OFFER','Báo giá không thuộc yêu cầu này.');
      end if;
      update public.buyer_demands set accepted_offer_id=chosen where id=d.id;
    else
      perform public.api_error(403,'BID_DENIED','Bạn không có quyền thực hiện thao tác này.');
    end if;
  end if;
  return jsonb_build_object('id',d.id);
end $$;
revoke execute on function public.webuy_bids(text,jsonb) from public,anon;
grant execute on function public.webuy_bids(text,jsonb) to authenticated;
