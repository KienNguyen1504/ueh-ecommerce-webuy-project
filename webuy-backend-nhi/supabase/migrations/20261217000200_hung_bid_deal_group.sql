-- DigiMar 17/12: đấu giá ngược có khu vực, báo giá gắn sản phẩm của shop,
-- người mua chọn báo giá thì mở nhóm mua theo đúng giá đã chốt để thanh toán.

-- 1) Cột mới
alter table public.buyer_demands add column if not exists region_code text not null default 'all';
alter table public.buyer_demands add column if not exists group_id uuid;
alter table public.seller_offers add column if not exists product_id text references public.products(id) on delete set null;
alter table public.buying_groups add column if not exists unit_price_override integer check (unit_price_override is null or unit_price_override > 0);
alter table public.buying_groups add column if not exists bid_demand_id uuid references public.buyer_demands(id) on delete set null;

-- 2) Nhóm sinh ra từ đấu giá ngược không chiếm chỗ "1 nhóm đang mở / sản phẩm / khu vực"
--    (tạo chỉ mục mới trước rồi mới bỏ chỉ mục cũ, nên luôn có ràng buộc)
create unique index if not exists buying_groups_one_active_regular on public.buying_groups (product_id, region_code)
  where status in ('OPEN','FULL') and bid_demand_id is null;
drop index if exists public.buying_groups_one_active;

-- 3) Suất trong nhóm đấu giá dùng giá đã chốt với shop
create or replace function public.create_buying_group_slot(p_group public.buying_groups, p_user_id uuid, p_now timestamptz)
returns void language sql set search_path to '' as $function$
  insert into public.group_reservations (group_id, user_id, unit_price_snapshot, created_at, hold_expires_at)
  values (p_group.id, p_user_id, coalesce(p_group.unit_price_override, public.price_for(p_group.product_id, 'group')), p_now,
          least(p_now + interval '10 minutes', p_group.ends_at))
$function$;

-- 4) Mở nhóm thường: chỉ kiểm tra nhóm thường đang mở
create or replace function public.create_buying_group_internal(p_user_id uuid, p_product_id text, p_region_code text, p_duration_hours integer)
returns jsonb language plpgsql set search_path to '' as $function$
declare
  v_group public.buying_groups;
  v_capacity int;
  v_now timestamptz;
begin
  if p_region_code is null or p_region_code not in (
    'all','tq','lc','tn','pt','bn','hy','hp','nb','qt','dn','qng','gl','kh','db','hn','ht',
    'ls','lch','na','qn','sl','th','cb','hue','ld','dl','hcm','dna','tni','ct','vl','dt','cm','ag'
  ) then
    perform public.api_error(400, 'INVALID_REGION', 'Khu vực không hợp lệ.');
  end if;
  select min_members into v_capacity from public.products where id = p_product_id and status = 'published';
  if not found then perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Sản phẩm không còn bán.'); end if;

  perform pg_advisory_xact_lock(hashtextextended('buying-group:' || p_product_id || ':' || p_region_code, 0));
  select * into v_group from public.buying_groups
   where product_id = p_product_id and region_code = p_region_code and status in ('OPEN','FULL')
     and bid_demand_id is null for update;
  v_now := clock_timestamp();
  if found then
    v_group := public.sync_buying_group(v_group, v_now);
    if v_group.status in ('OPEN','FULL') then
      perform public.api_error(409, 'GROUP_ALREADY_OPEN', 'Sản phẩm đã có nhóm đang hoạt động ở khu vực này.');
    end if;
  end if;

  insert into public.buying_groups (product_id, creator_id, region_code, capacity, created_at, ends_at)
  values (p_product_id, p_user_id, p_region_code, v_capacity, v_now, v_now + make_interval(hours => p_duration_hours))
  returning * into v_group;
  return public.buying_group_snapshot(v_group, v_now);
end $function$;

-- 5) API đấu giá ngược (giữ nguyên các thao tác admin và cơ chế ẩn báo giá)
create or replace function public.webuy_bids(p_action text, p_input jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  u uuid := public.require_user();
  shop uuid;
  d public.buyer_demands;
  o public.seller_offers;
  chosen uuid;
  v_region text;
  v_pid text;
  v_gid uuid;
  v_now timestamptz;
begin
  if p_action in ('admin_list','admin_close','admin_moderate') then
    perform public.require_admin();
    if p_action='admin_moderate' then
      select b.* into d from public.buyer_demands b join public.seller_offers o2 on o2.demand_id=b.id where o2.id=(p_input->>'quoteId')::uuid for update of b;
      if not found or d.accepted_offer_id is not null then perform public.api_error(409,'BID_LOCKED','Không thể kiểm duyệt báo giá đã chốt.'); end if;
      if p_input->>'hidden' is null then perform public.api_error(400,'INVALID_INPUT','Thiếu trạng thái.'); end if;
      update public.seller_offers set hidden=(p_input->>'hidden')::boolean where id=(p_input->>'quoteId')::uuid;
      return jsonb_build_object('ok',true);
    end if;
    if p_action='admin_close' then
      update public.buyer_demands set deadline=clock_timestamp() where id=(p_input->>'id')::uuid and accepted_offer_id is null and deadline>clock_timestamp();
      if not found then perform public.api_error(409,'BID_CLOSED','Yêu cầu không còn mở.'); end if;
      return jsonb_build_object('ok',true);
    end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'buyerId',b.buyer_id,'productType',b.product_type,'people',b.people,
      'region',b.region_code,'targetPrice',b.target_price,'deadline',b.deadline,'groupId',b.group_id,
      'status',case when b.accepted_offer_id is not null then 'locked' when b.deadline<=now() then 'expired' else 'open' end,
      'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',o2.id,'hidden',o2.hidden,'seller',s.name,'price',o2.price,
        'leadTime',o2.lead_time,'note',o2.note,'productId',o2.product_id) order by o2.price)
        from public.seller_offers o2 join public.stores s on s.id=o2.store_id where o2.demand_id=b.id),'[]'::jsonb)) order by b.created_at desc)
      from (select * from public.buyer_demands order by created_at desc limit 100) b),'[]'::jsonb);
  end if;

  if p_action='list' then
    select id into shop from public.stores where owner_id=u and public.my_role() in ('seller','admin');
    return coalesce((select jsonb_agg(jsonb_build_object(
      'id',b.id,'mine',b.buyer_id=u,'productType',b.product_type,'people',b.people,
      'category',b.category,'region',b.region_code,'targetPrice',b.target_price,'deadline',b.deadline,
      'acceptedQuoteId',b.accepted_offer_id,'groupId',b.group_id,'createdAt',b.created_at,
      'etaDays',coalesce((select z.eta_days from public.shipping_zones z where z.region_code=b.region_code),
                         (select z.eta_days from public.shipping_zones z where z.region_code='all'),5),
      'quoteCount',(select count(*) from public.seller_offers o2 where o2.demand_id=b.id and not o2.hidden),
      'status',case when b.accepted_offer_id is not null then 'locked'
                    when b.deadline<=now() then 'expired' else 'open' end,
      'quotes',coalesce((select jsonb_agg(jsonb_build_object('id',o2.id,'seller',s.name,'mine',o2.store_id=shop,
        'price',o2.price,'leadTime',o2.lead_time,'note',o2.note,
        'productId',p.id,'productName',p.name,'productImage',p.image_path,'productRetail',p.retail_price)
        order by o2.price,o2.id)
        from public.seller_offers o2 join public.stores s on s.id=o2.store_id
        left join public.products p on p.id=o2.product_id
        where o2.demand_id=b.id and not o2.hidden and (b.buyer_id=u or o2.store_id=shop)), '[]'::jsonb)
      ) order by b.created_at,b.id) from public.buyer_demands b
      where b.buyer_id=u or (shop is not null and
        ((b.deadline>now() and b.accepted_offer_id is null)
          or exists(select from public.seller_offers o2 where o2.demand_id=b.id and o2.store_id=shop)))), '[]'::jsonb);
  end if;

  if p_action='my_products' then
    select id into shop from public.stores where owner_id=u and public.my_role() in ('seller','admin');
    if shop is null then return '[]'::jsonb; end if;
    return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'image',p.image_path,
      'retail',p.retail_price,'group',p.group_price) order by p.updated_at desc,p.id)
      from public.products p where p.store_id=shop and p.status='published'),'[]'::jsonb);
  end if;

  perform public.enforce_rate_limit('webuy_bids',30,60);
  if p_action='create' then
    v_region := lower(coalesce(nullif(btrim(p_input->>'region'),''),'all'));
    if v_region not in ('all','tq','lc','tn','pt','bn','hy','hp','nb','qt','dn','qng','gl','kh','db','hn','ht',
      'ls','lch','na','qn','sl','th','cb','hue','ld','dl','hcm','dna','tni','ct','vl','dt','cm','ag') then
      perform public.api_error(400,'INVALID_REGION','Khu vực không hợp lệ.');
    end if;
    insert into public.buyer_demands(buyer_id,product_type,category,people,target_price,deadline,region_code)
    values(u,btrim(p_input->>'productType'),coalesce(p_input->>'category',''),
      (p_input->>'people')::int,(p_input->>'targetPrice')::int,(p_input->>'deadline')::timestamptz,v_region)
    returning * into d;
  else
    select * into d from public.buyer_demands where id=(p_input->>'id')::uuid for update;
    if not found or d.accepted_offer_id is not null or d.deadline<=clock_timestamp() then
      perform public.api_error(409,'BID_CLOSED','Yêu cầu không còn mở.');
    end if;
    if p_action='offer' and d.buyer_id<>u then
      shop:=public.require_seller();
      v_pid := nullif(btrim(p_input->>'productId'),'');
      if v_pid is null then
        perform public.api_error(400,'PRODUCT_REQUIRED','Hãy chọn sản phẩm của shop để người mua xem trước.');
      end if;
      if not exists(select from public.products where id=v_pid and store_id=shop and status='published') then
        perform public.api_error(400,'INVALID_PRODUCT','Sản phẩm phải là sản phẩm đang bán của shop bạn.');
      end if;
      insert into public.seller_offers(demand_id,store_id,price,lead_time,note,product_id)
      values(d.id,shop,(p_input->>'price')::int,(p_input->>'leadTime')::int,coalesce(p_input->>'note',''),v_pid)
      on conflict (demand_id,store_id) do update set id=gen_random_uuid(),price=excluded.price,lead_time=excluded.lead_time,
        note=excluded.note,product_id=excluded.product_id where not seller_offers.hidden;
      if not found then perform public.api_error(409,'OFFER_HIDDEN','Báo giá đang bị Admin ẩn.'); end if;
    elsif p_action='accept' and d.buyer_id=u then
      chosen:=(p_input->>'quoteId')::uuid;
      select * into o from public.seller_offers where demand_id=d.id and id=chosen and not hidden;
      if not found then
        perform public.api_error(400,'INVALID_OFFER','Báo giá không thuộc yêu cầu này.');
      end if;
      if o.product_id is not null then
        if not exists(select from public.products where id=o.product_id and status='published') then
          perform public.api_error(409,'PRODUCT_NOT_FOUND','Sản phẩm của shop này không còn bán.');
        end if;
        v_now := clock_timestamp();
        insert into public.buying_groups(product_id,creator_id,region_code,capacity,created_at,ends_at,unit_price_override,bid_demand_id)
        values(o.product_id,u,d.region_code,least(greatest(d.people,2),50),v_now,v_now+interval '72 hours',o.price,d.id)
        returning id into v_gid;
      end if;
      update public.buyer_demands set accepted_offer_id=chosen, group_id=v_gid where id=d.id;
      return jsonb_build_object('id',d.id,'groupId',v_gid,'productId',o.product_id);
    else
      perform public.api_error(403,'BID_DENIED','Bạn không có quyền thực hiện thao tác này.');
    end if;
  end if;
  return jsonb_build_object('id',d.id);
end $function$;
