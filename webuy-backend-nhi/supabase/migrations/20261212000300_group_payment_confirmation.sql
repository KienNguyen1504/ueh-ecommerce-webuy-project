-- Tạo nhóm không chiếm chỗ. HOLD chỉ tồn tại khi bắt đầu checkout.
-- pending_order_id nối suất với đơn PENDING. Chỉ khi trả tiền mới ghi order_id,
-- confirmed_at và ORDERED. Giữ nguyên các ràng buộc lịch sử và snapshot giá.
alter table public.group_reservations add column if not exists pending_order_id text references public.orders(id);
create unique index if not exists group_reservations_pending_order
  on public.group_reservations(pending_order_id, group_id) where pending_order_id is not null;

-- Chuyển các suất theo luồng cũ trong nhóm còn hoạt động. Không đổi giá hoặc
-- gia hạn giữ chỗ. Các nhóm đã kết thúc giữ nguyên lịch sử.
update public.group_reservations r
   set status = 'HOLD', confirmed_at = null
  from public.buying_groups g
 where g.id = r.group_id and g.status in ('OPEN','FULL') and r.status = 'CONFIRMED';
update public.group_reservations r
   set status = case when o.status = 'PENDING' then 'HOLD' else 'CANCELLED' end,
       pending_order_id = case when o.status = 'PENDING' then o.id end,
       order_id = null, confirmed_at = null,
       closed_at = case when o.status <> 'PENDING' then now() end
  from public.buying_groups g, public.orders o
 where g.id = r.group_id and g.status in ('OPEN','FULL') and r.status = 'ORDERED'
   and o.id = r.order_id and o.status <> 'PAID_DEMO';
update public.buying_groups set locked_at = null where status in ('OPEN','FULL') and locked_at is not null;

-- Không chốt theo số người bấm nút. Chốt trong giao dịch ghi nhận lần trả tiền cuối.

create or replace function public.sync_buying_group(p_group public.buying_groups, p_now timestamptz)
returns public.buying_groups
language plpgsql
set search_path = ''
as $$
declare
  v_group public.buying_groups := p_group;
  v_status text;
  v_locked_at timestamptz := p_group.locked_at;
  v_occupied int;
  v_confirmed int;
  v_slot record;
  v_user uuid;
  v_link text := 'product-detail.html?id=' || p_group.product_id || '&group=' || p_group.id;
begin
  if v_group.status not in ('OPEN','FULL') then return v_group; end if;

  for v_slot in
    update public.group_reservations r set status = 'EXPIRED', closed_at = p_now, pending_order_id = null
     where r.group_id = v_group.id and r.status in ('HOLD','CONFIRMED')
       and (p_now >= v_group.ends_at or (v_locked_at is null and p_now >= r.hold_expires_at))
     returning r.id, r.user_id
  loop
    perform public.notify(v_slot.user_id, 'group-slot:' || v_slot.id || ':expired', 'group',
      case when p_now >= v_group.ends_at then 'Nhóm mua đã hết hạn' else 'Suất mua chung đã hết hạn' end,
      '', v_link);
  end loop;

  if p_now >= v_group.ends_at then
    v_status := 'EXPIRED';
  else
    select count(*), count(*) filter (where status = 'ORDERED')
      into v_occupied, v_confirmed from public.group_reservations
     where group_id = v_group.id and status in ('HOLD','CONFIRMED','ORDERED');
    v_status := case when v_occupied = v_group.capacity then 'FULL' else 'OPEN' end;
    if v_confirmed = v_group.capacity then
      v_status := 'COMPLETED';
      v_locked_at := p_now;
      for v_user in
        select user_id from public.group_reservations where group_id = v_group.id and status = 'ORDERED'
      loop
        perform public.notify(v_user, 'group:' || v_group.id || ':locked', 'group',
          'Nhóm đã đủ người thanh toán và được chốt', '', v_link);
      end loop;
    end if;
  end if;

  if (v_status, v_locked_at) is distinct from (v_group.status, v_group.locked_at) then
    update public.buying_groups set status = v_status, locked_at = v_locked_at,
      closed_at = case when v_status in ('EXPIRED','COMPLETED') then p_now end
     where id = v_group.id returning * into v_group;
  end if;
  return v_group;
end $$;

create or replace function public.buying_group_snapshot(p_group public.buying_groups, p_now timestamptz)
returns jsonb
language sql stable
set search_path = ''
as $$
  with slots as (
    select r.*, o.status as payment_state,
      case when r.status in ('HOLD','CONFIRMED')
                and (p_now >= p_group.ends_at or (p_group.locked_at is null and p_now >= r.hold_expires_at))
           then 'EXPIRED' else r.status end as effective_status
      from public.group_reservations r left join public.orders o on o.id = r.order_id where r.group_id = p_group.id
  ), tally as (
    select count(*) filter (where effective_status in ('HOLD','CONFIRMED','ORDERED')) as occupied,
           count(*) filter (where effective_status = 'ORDERED' and payment_state = 'PAID_DEMO') as ready
      from slots
  )
  select jsonb_build_object(
    'group', jsonb_build_object(
      'id', p_group.id, 'productId', p_group.product_id, 'regionCode', p_group.region_code,
      'capacity', p_group.capacity, 'occupied', tally.occupied, 'confirmedCount', tally.ready,
      'status', case
        when p_group.status not in ('OPEN','FULL') then p_group.status
        when p_now >= p_group.ends_at then 'EXPIRED'
        when tally.occupied = p_group.capacity then 'FULL' else 'OPEN' end,
      'endsAt', p_group.ends_at, 'lockedAt', p_group.locked_at,
      'isCreator', coalesce(p_group.creator_id = auth.uid(), false),
      'canCancel', coalesce(p_group.creator_id = auth.uid() and p_group.locked_at is null
                         and not exists (select 1 from slots s where s.effective_status = 'ORDERED'
                              or (s.effective_status = 'HOLD' and s.pending_order_id is not null))
                         and p_group.status in ('OPEN','FULL') and p_now < p_group.ends_at, false)
    ),
    'myReservation', (
      select jsonb_build_object(
        'id', s.id, 'status', s.effective_status, 'unitPriceSnapshot', s.unit_price_snapshot,
        'expiresAt', case when p_group.locked_at is not null then p_group.ends_at else s.hold_expires_at end,
        'orderId', coalesce(s.order_id, s.pending_order_id), 'paid', coalesce(s.payment_state = 'PAID_DEMO', false)
      )
      from slots s where s.user_id = auth.uid()
      order by s.created_at desc, s.id desc limit 1
    ),
    'serverNow', p_now
  ) from tally
$$;

create or replace function public.create_buying_group_internal(
  p_user_id uuid, p_product_id text, p_region_code text, p_duration_hours int
)
returns jsonb
language plpgsql
set search_path = ''
as $$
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
   where product_id = p_product_id and region_code = p_region_code and status in ('OPEN','FULL') for update;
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
end $$;

create or replace function public.list_open_groups(
  p_region text default null,
  p_category text default null,
  p_needs_one boolean default false,
  p_page int default 1,
  p_page_size int default 12,
  p_scope text default 'open'
)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_now timestamptz := statement_timestamp();
  v_region text := nullif(btrim(coalesce(p_region, '')), '');
  v_cat text := nullif(btrim(coalesce(p_category, '')), '');
  v_cat_id text;
  v_total int;
  v_items jsonb;
begin
  p_page := coalesce(p_page, 1);
  p_page_size := coalesce(p_page_size, 12);
  p_scope := coalesce(p_scope, 'open');
  if p_page < 1 or p_page > 1000 or p_page_size < 1 or p_page_size > 48 then
    perform public.api_error(400, 'INVALID_PAGE', 'Phân trang không hợp lệ.');
  end if;
  if p_scope not in ('open', 'mine') then perform public.api_error(400, 'INVALID_SCOPE', 'Phạm vi không hợp lệ.'); end if;
  if p_scope = 'mine' then perform public.require_user(); end if;
  if v_cat is not null then
    select id into v_cat_id from public.categories where id = v_cat or public.f_unaccent(name) = public.f_unaccent(v_cat);
    if v_cat_id is null then perform public.api_error(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.'); end if;
  end if;

  with candidates as (
    select g, g.id, g.created_at, g.ends_at, g.capacity, public.group_occupied_at(g, v_now) as occupied, p.id as product_id
      from public.buying_groups g
      join public.products p on p.id = g.product_id and p.status = 'published'
     where (v_cat_id is null or p.category_id = v_cat_id)
       and (v_region is null or v_region = 'all' or g.region_code in (v_region, 'all'))
       and case when p_scope = 'mine'
                then g.creator_id = auth.uid() or exists (select 1 from public.group_reservations r where r.group_id = g.id and r.user_id = auth.uid())
                else g.status in ('OPEN', 'FULL') and g.ends_at > v_now end
  ),
  filtered as (
    select c.*, row_number() over (order by
             case when p_scope = 'open' then c.capacity - c.occupied end asc,
             case when p_scope = 'open' then c.ends_at end asc,
             c.created_at desc, c.id) as rn
      from candidates c
     where p_scope = 'mine'
        or (c.occupied < c.capacity and (not coalesce(p_needs_one, false) or c.capacity - c.occupied = 1))
  )
  select (select count(*)::int from filtered),
         coalesce((select jsonb_agg(public.buying_group_snapshot(f.g, v_now) || jsonb_build_object(
                     'missing', greatest(f.capacity - f.occupied, 0),
                     'product', jsonb_build_object('id', p.id, 'name', p.name, 'image', p.image_path,
                        'retail', p.retail_price, 'group', p.group_price, 'categoryId', p.category_id, 'minMembers', p.min_members))
                     order by f.rn)
                     from filtered f join public.products p on p.id = f.product_id
                    where f.rn > (p_page - 1) * p_page_size and f.rn <= p_page * p_page_size), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object('items', v_items, 'total', v_total, 'page', p_page, 'pageSize', p_page_size,
    'totalPages', greatest(1, ceil(v_total::numeric / p_page_size)::int), 'serverNow', v_now);
end $$;

create or replace function public.change_group_reservation(p_reservation_id uuid, p_confirm boolean)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid := public.require_user();
  v_group public.buying_groups;
  v_slot public.group_reservations;
  v_now timestamptz;
begin
  select * into v_slot from public.group_reservations where id = p_reservation_id and user_id = v_user;
  if not found then perform public.api_error(404, 'RESERVATION_NOT_FOUND', 'Không tìm thấy suất mua của bạn.'); end if;
  select * into v_group from public.buying_groups where id = v_slot.group_id for update;
  v_now := clock_timestamp();
  v_group := public.sync_buying_group(v_group, v_now);
  select * into v_slot from public.group_reservations where id = p_reservation_id;
  if not p_confirm and v_slot.status = 'CANCELLED' then
    return public.buying_group_snapshot(v_group, v_now);
  end if;
  if v_slot.status = 'EXPIRED' then
    perform public.api_error(409, 'RESERVATION_EXPIRED', 'Suất đã hết hạn.');
  end if;
  if v_group.locked_at is not null or v_group.status not in ('OPEN','FULL') or v_slot.status not in ('HOLD','CONFIRMED') then
    perform public.api_error(409, 'RESERVATION_NOT_EDITABLE', 'Suất không thể thay đổi ở trạng thái hiện tại.');
  end if;
  if p_confirm then
    perform public.api_error(409, 'PAYMENT_REQUIRED', 'Suất chỉ được xác nhận sau khi thanh toán thành công.');
  end if;
  if v_slot.pending_order_id is not null then
    perform public.api_error(409, 'ORDER_PENDING', 'Hãy hủy đơn chờ thanh toán để trả suất.');
  end if;
  update public.group_reservations set status = 'CANCELLED', closed_at = v_now where id = v_slot.id;
  v_group := public.sync_buying_group(v_group, v_now);
  return public.buying_group_snapshot(v_group, v_now);
end $$;

create or replace function public.cancel_buying_group(p_group_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := public.require_user();
  v_group public.buying_groups;
  v_member uuid;
  v_now timestamptz;
begin
  select * into v_group from public.buying_groups where id = p_group_id for update;
  if not found then perform public.api_error(404, 'GROUP_NOT_FOUND', 'Không tìm thấy nhóm mua.'); end if;
  if v_group.creator_id <> v_user then
    perform public.api_error(403, 'NOT_GROUP_CREATOR', 'Chỉ người tạo mới được hủy nhóm.');
  end if;
  v_now := clock_timestamp();
  v_group := public.sync_buying_group(v_group, v_now);
  if v_group.status = 'CANCELLED' then return public.buying_group_snapshot(v_group, v_now); end if;
  if v_group.locked_at is not null or v_group.status not in ('OPEN','FULL')
     or exists (select 1 from public.group_reservations where group_id = v_group.id
                and (status = 'ORDERED' or pending_order_id is not null)) then
    perform public.api_error(409, 'GROUP_NOT_CANCELLABLE', 'Nhóm không thể hủy ở trạng thái hiện tại.');
  end if;
  update public.buying_groups set status = 'CANCELLED', closed_at = v_now
   where id = v_group.id returning * into v_group;
  for v_member in
    update public.group_reservations set status = 'CANCELLED', closed_at = v_now
     where group_id = v_group.id and status in ('HOLD','CONFIRMED') returning user_id
  loop
    perform public.notify(v_member, 'group:' || v_group.id || ':cancelled', 'group', 'Nhóm mua đã bị hủy');
  end loop;
  return public.buying_group_snapshot(v_group, v_now);
end $$;

create or replace function public.require_group_checkout_slot(p_user uuid, p_product text, p_group_ref text, p_now timestamptz)
returns public.group_reservations
language plpgsql stable
set search_path = ''
as $$
declare
  v_group public.buying_groups;
  v_slot public.group_reservations;
begin
  select * into v_group from public.buying_groups where id = public.buying_group_id(p_group_ref) and product_id = p_product;
  if not found then perform public.api_error(404, 'GROUP_NOT_FOUND', 'Không tìm thấy nhóm cho sản phẩm này.'); end if;
  select * into v_slot from public.group_reservations where group_id = v_group.id and user_id = p_user
   order by created_at desc, id desc limit 1;
  if not found then perform public.api_error(403, 'RESERVATION_REQUIRED', 'Bạn chưa giữ suất trong nhóm này.'); end if;
  if v_slot.status = 'ORDERED' or v_slot.pending_order_id is not null then
    perform public.api_error(409, 'RESERVATION_ALREADY_ORDERED', 'Suất này đã được đặt đơn.');
  end if;
  if v_group.ends_at <= p_now or v_slot.status = 'EXPIRED' or v_slot.hold_expires_at <= p_now then
    perform public.api_error(409, 'RESERVATION_EXPIRED', 'Suất mua chung đã hết hạn.');
  end if;
  if v_group.locked_at is not null or v_group.status not in ('OPEN','FULL') or v_slot.status <> 'HOLD' then
    perform public.api_error(409, 'GROUP_NOT_READY', 'Nhóm hoặc suất của bạn chưa đủ điều kiện đặt đơn.');
  end if;
  return v_slot;
end $$;

create or replace function public.get_cart()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_cart uuid := public.my_cart_id();
  v_now timestamptz := clock_timestamp();
begin
  return (
    with lines as (
      select ci.*, p.name, p.image_path, p.status, p.stock_available, p.retail_price, p.group_price, r.hold_expires_at,
        case when ci.kind = 'group' then r.unit_price_snapshot else p.retail_price end as unit_price,
        p.status = 'published' and case when ci.kind = 'group' then coalesce(
          ci.quantity = 1 and g.status in ('OPEN','FULL') and g.locked_at is null and g.ends_at > v_now
            and r.status = 'HOLD' and r.pending_order_id is null and r.hold_expires_at > v_now
            and p.stock_available >= ci.quantity, false)
          else p.stock_available >= ci.quantity end as available
      from public.cart_items ci
      join public.products p on p.id = ci.product_id
      left join public.buying_groups g on ci.kind = 'group' and g.id = public.buying_group_id(ci.group_ref) and g.product_id = p.id
      left join lateral (
        select gr.status, gr.unit_price_snapshot, gr.hold_expires_at, gr.pending_order_id from public.group_reservations gr
         where gr.group_id = g.id and gr.user_id = v_uid order by gr.created_at desc, gr.id desc limit 1
      ) r on true
      where ci.cart_id = v_cart
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'productId', l.product_id, 'name', l.name, 'image', l.image_path,
        'kind', l.kind, 'groupId', l.group_ref, 'quantity', l.quantity,
        'unitPrice', l.unit_price, 'retail', l.retail_price,
        'group', case when l.kind = 'group' then l.unit_price else l.group_price end,
        'lineTotal', l.unit_price * l.quantity, 'available', l.available,
        'stockAvailable', l.stock_available, 'holdExpiresAt', l.hold_expires_at, 'addedAt', l.added_at
      ) order by l.added_at), '[]'::jsonb),
      'serverNow', v_now,
      'count', coalesce(sum(l.quantity), 0),
      'subtotal', coalesce(sum(l.unit_price * l.quantity)
        filter (where l.status = 'published' and (l.kind = 'retail' or l.available)), 0)
    ) from lines l
  );
end $$;

-- Một lần bấm, một transaction. Lỗi giỏ/kho cũng hoàn tác việc giữ suất mới.
-- Khóa nhóm do join_buying_group_internal lấy. Hai tab nhận cùng dòng hoặc cùng đơn.
create or replace function public.start_group_checkout(p_group_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_snapshot jsonb;
  v_cart jsonb;
  v_line jsonb;
begin
  perform public.release_expired_holds();
  select body into v_snapshot from public.join_buying_group_internal(v_uid, p_group_id);
  if v_snapshot #>> '{myReservation,orderId}' is not null then
    return jsonb_build_object('orderId', v_snapshot #>> '{myReservation,orderId}',
                              'paid', v_snapshot #> '{myReservation,paid}');
  end if;
  v_cart := public.add_to_cart(v_snapshot #>> '{group,productId}', 'group', 1, p_group_id::text);
  select i into v_line from jsonb_array_elements(v_cart -> 'items') i
   where i ->> 'kind' = 'group' and i ->> 'groupId' = p_group_id::text;
  if (v_line ->> 'available')::boolean is not true then
    perform public.api_error(409, 'OUT_OF_STOCK', 'Suất đã hết hạn hoặc sản phẩm đã hết hàng.');
  end if;
  return jsonb_build_object('itemId', v_line ->> 'id', 'groupId', p_group_id);
end $$;
revoke all on function public.start_group_checkout(uuid) from public, anon, authenticated;
grant execute on function public.start_group_checkout(uuid) to authenticated;

create or replace function public.quote_checkout(p_cart_item_ids uuid[], p_region_code text default 'all',
                                                 p_voucher_code text default null, p_use_coins int default 0)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_cart jsonb := public.get_cart();
  v_subtotal int;
  v_result jsonb;
  v_code text;
  v_msg text;
  v_detail text;
begin
  if coalesce(cardinality(p_cart_item_ids), 0) = 0 or exists (
    select 1 from unnest(p_cart_item_ids) as ids(id)
     where not exists (select 1 from jsonb_array_elements(v_cart -> 'items') i
      where (i ->> 'id')::uuid = ids.id and (i ->> 'available')::boolean)
  ) then
    perform public.api_error(409, 'INVALID_CART_ITEMS', 'Sản phẩm không còn sẵn sàng. Vui lòng kiểm tra lại giỏ hàng.');
  end if;
  select coalesce(sum((i ->> 'lineTotal')::int), 0) into v_subtotal
    from jsonb_array_elements(v_cart -> 'items') i
   where (i ->> 'id')::uuid = any (coalesce(p_cart_item_ids, '{}'));
  begin
    v_result := public.checkout_pricing(v_uid, v_subtotal, p_region_code, p_voucher_code, p_use_coins, false);
  exception when others then
    get stacked diagnostics v_code = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
    if v_code not like 'PT%' then raise; end if;
    -- Giữ phần tính được (ship), bỏ khoản lỗi và báo lỗi cho UI
    v_result := public.checkout_pricing(v_uid, v_subtotal, p_region_code,
                  case when v_msg like 'VOUCHER%' then null else p_voucher_code end,
                  case when v_msg like 'COIN%' then 0 else p_use_coins end, false)
      || jsonb_build_object(case when v_msg like 'VOUCHER%' then 'voucherError' else 'coinError' end,
           jsonb_build_object('code', v_msg, 'message', v_detail));
  end;
  return v_result;
end $$;

create or replace function public.place_order(
  p_cart_item_ids uuid[], p_shipping jsonb, p_client_request_id uuid,
  p_voucher_code text default null, p_use_coins int default 0
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_cart uuid;
  v_existing public.orders;
  v_item_ids uuid[];
  v_order_id text;
  v_line record;
  v_slot public.group_reservations;
  v_unit_price int;
  v_line_total int;
  v_subtotal int := 0;
  v_name text := btrim(coalesce(p_shipping ->> 'name', ''));
  v_phone text := regexp_replace(coalesce(p_shipping ->> 'phone', ''), '[\s.-]', '', 'g');
  v_address text := btrim(coalesce(p_shipping ->> 'address', ''));
  v_region text := lower(btrim(coalesce(nullif(p_shipping ->> 'regionCode', ''), 'all')));
  v_shipping jsonb;
  v_extras jsonb := jsonb_build_object('voucher', nullif(upper(btrim(coalesce(p_voucher_code, ''))), ''),
                                       'coins', greatest(coalesce(p_use_coins, 0), 0));
  v_pricing jsonb;
  v_expires timestamptz := now() + interval '10 minutes';
begin
  if p_client_request_id is null then
    perform public.api_error(400, 'REQUEST_ID_REQUIRED', 'Thiếu mã yêu cầu đặt hàng.');
  end if;
  if v_region !~ '^[a-z]{2,4}$' then perform public.api_error(400, 'INVALID_REGION', 'Khu vực giao hàng không hợp lệ.'); end if;
  v_shipping := jsonb_build_object('name', v_name, 'phone', v_phone, 'address', v_address);
  if v_region <> 'all' then v_shipping := v_shipping || jsonb_build_object('regionCode', v_region); end if;
  v_item_ids := array(select distinct item from unnest(p_cart_item_ids) as items(item) order by item);
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text || ':' || p_client_request_id::text, 0));
  select * into v_existing from public.orders where user_id = v_uid and client_request_id = p_client_request_id;
  if found then
    if v_existing.shipping is distinct from v_shipping
       or (v_existing.request_cart_item_ids is not null and v_existing.request_cart_item_ids is distinct from v_item_ids)
       or coalesce(v_existing.request_extras, jsonb_build_object('voucher', null, 'coins', 0)) is distinct from v_extras then
      perform public.api_error(409, 'IDEMPOTENCY_KEY_REUSED', 'Mã yêu cầu đặt đơn đã dùng cho nội dung khác.');
    end if;
    return public.order_json(v_existing.id) || jsonb_build_object('replayed', true);
  end if;
  perform public.enforce_rate_limit('place_order', 10, 60);

  if char_length(v_name) not between 2 and 80 then perform public.api_error(400, 'INVALID_NAME', 'Vui lòng nhập họ tên người nhận.'); end if;
  if v_phone !~ '^\+?[0-9]{9,12}$' then perform public.api_error(400, 'INVALID_PHONE', 'Số điện thoại người nhận không hợp lệ.'); end if;
  if char_length(v_address) not between 5 and 200 then perform public.api_error(400, 'INVALID_ADDRESS', 'Vui lòng nhập địa chỉ nhận hàng.'); end if;
  if cardinality(v_item_ids) = 0 then
    perform public.api_error(400, 'EMPTY_ORDER', 'Hãy chọn ít nhất 1 sản phẩm.');
  end if;
  v_cart := public.my_cart_id();
  -- Kiểm tra lại sau khi lấy khóa. Hai request khác key không được tạo đơn rỗng.
  perform public.release_expired_holds();
  perform g.id from public.buying_groups g where g.id in (
    select public.buying_group_id(ci.group_ref) from public.cart_items ci
     where ci.cart_id = v_cart and ci.id = any (v_item_ids) and ci.kind = 'group'
  ) order by g.id for update;
  perform id from public.cart_items where cart_id = v_cart and id = any (v_item_ids) order by id for update;
  if (select count(*) from public.cart_items where cart_id = v_cart and id = any (v_item_ids))
     <> cardinality(v_item_ids) then
    perform public.api_error(400, 'INVALID_CART_ITEMS', 'Có sản phẩm không nằm trong giỏ hàng của bạn.');
  end if;


  v_order_id := 'WB' || to_char(now(), 'YYMMDD') || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.orders (id, user_id, status, subtotal, total, shipping, client_request_id,
                             request_cart_item_ids, request_extras, region_code, payment_expires_at)
  values (v_order_id, v_uid, 'PENDING', 0, 0, v_shipping, p_client_request_id, v_item_ids, v_extras, v_region, v_expires);

  for v_line in
    select ci.id, ci.product_id, ci.kind, ci.group_ref, ci.quantity
      from public.cart_items ci where ci.cart_id = v_cart and ci.id = any (v_item_ids)
     order by ci.product_id, ci.id for update
  loop
    if v_line.kind = 'group' then
      if v_line.quantity <> 1 then
        perform public.api_error(400, 'INVALID_GROUP_QUANTITY', 'Mỗi suất mua chung mua một sản phẩm.');
      end if;
      v_slot := public.require_group_checkout_slot(v_uid, v_line.product_id, v_line.group_ref, clock_timestamp());
    end if;
    perform public.take_stock(v_line.product_id, v_line.quantity);
    v_unit_price := case when v_line.kind = 'group' then v_slot.unit_price_snapshot
                         else public.price_for(v_line.product_id, v_line.kind) end;
    v_line_total := v_unit_price * v_line.quantity;

    insert into public.stock_holds (product_id, user_id, order_id, quantity, expires_at)
    values (v_line.product_id, v_uid, v_order_id, v_line.quantity, v_expires);
    insert into public.order_items (order_id, product_id, kind, group_ref, quantity, product_name, product_image,
                                    retail_price_snapshot, group_price_snapshot, unit_price, line_total)
    select v_order_id, p.id, v_line.kind, v_line.group_ref, v_line.quantity, p.name, p.image_path,
           p.retail_price, case when v_line.kind = 'group' then v_unit_price else p.group_price end,
           v_unit_price, v_line_total
      from public.products p where p.id = v_line.product_id;
    v_subtotal := v_subtotal + v_line_total;

    if v_line.kind = 'group' then
      update public.group_reservations set pending_order_id = v_order_id where id = v_slot.id;
      v_expires := least(v_expires, v_slot.hold_expires_at);
    end if;
  end loop;

  -- Voucher (khóa dòng, tranh lượt cuối chỉ 1 người được), Xu (khóa ví), phí ship: tính hoàn toàn ở server
  v_pricing := public.checkout_pricing(v_uid, v_subtotal, v_region, p_voucher_code, p_use_coins, true, v_order_id);
  if v_pricing -> 'voucher' is not null and jsonb_typeof(v_pricing -> 'voucher') = 'object' then
    update public.vouchers set used_count = used_count + 1 where code = v_pricing -> 'voucher' ->> 'code';
    insert into public.voucher_redemptions (code, user_id, order_id, discount)
    values (v_pricing -> 'voucher' ->> 'code', v_uid, v_order_id, (v_pricing ->> 'voucherDiscount')::int);
  end if;
  if (v_pricing ->> 'coinUsed')::int > 0 then
    perform public.coin_apply(v_uid, 'order-debit:' || v_order_id, -((v_pricing ->> 'coinUsed')::int),
      'Dùng Xu cho đơn ' || v_order_id, v_order_id);
  end if;

  if v_expires <= clock_timestamp() then
    perform public.api_error(409, 'RESERVATION_EXPIRED', 'Suất đã hết hạn, vui lòng chọn lại nhóm.');
  end if;
  update public.stock_holds set expires_at = v_expires where order_id = v_order_id and expires_at > v_expires;
  update public.orders set
    payment_expires_at = v_expires,
    subtotal = v_subtotal,
    shipping_fee = (v_pricing ->> 'shippingFee')::int,
    voucher_code = v_pricing -> 'voucher' ->> 'code',
    voucher_discount = (v_pricing ->> 'voucherDiscount')::int,
    coin_used = (v_pricing ->> 'coinUsed')::int,
    coin_discount = (v_pricing ->> 'coinDiscount')::int,
    discount = (v_pricing ->> 'voucherDiscount')::int + (v_pricing ->> 'coinDiscount')::int,
    total = (v_pricing ->> 'total')::int
  where id = v_order_id;
  delete from public.cart_items where cart_id = v_cart and id = any (v_item_ids);
  return public.order_json(v_order_id);
end $$;

-- Các cổng server dùng chung chuyển trạng thái đơn. Khóa theo thứ tự đơn -> nhóm
-- -> kho. Callback lặp không thay đổi trạng thái nên không thể cộng suất hai lần.
create or replace function public.lock_order_groups(p_order_id text)
returns void language sql set search_path = ''
as $$
  select g.id from public.buying_groups g where g.id in (
    select public.buying_group_id(i.group_ref) from public.order_items i
    where i.order_id = p_order_id and i.kind = 'group'
  ) order by g.id for update
$$;

create or replace function public.sync_order_group_payment()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_group public.buying_groups;
  v_item public.order_items;
  v_now timestamptz;
  v_hold record;
begin
  if not exists (select 1 from public.order_items where order_id = new.id and kind = 'group') then
    return new;
  end if;
  perform public.lock_order_groups(new.id);
  v_now := clock_timestamp();
  for v_item in select * from public.order_items where order_id = new.id and kind = 'group' loop
    select * into v_group from public.buying_groups where id = public.buying_group_id(v_item.group_ref);
    if new.status = 'PAID_DEMO' then
      if new.payment_expires_at is null or new.payment_expires_at <= v_now or v_group.id is null
         or v_group.ends_at <= v_now or v_group.product_id <> v_item.product_id then
        perform public.api_error(409, 'SLOT_NOT_PAYABLE', 'Suất hoặc đơn đã hết hạn thanh toán.');
      end if;
      update public.group_reservations
         set status = 'ORDERED', order_id = new.id, pending_order_id = null,
             confirmed_at = v_now, closed_at = v_now
       where group_id = v_group.id and user_id = new.user_id and unit_price_snapshot = v_item.unit_price
         and ((v_group.status in ('OPEN','FULL') and status = 'HOLD'
               and pending_order_id = new.id and hold_expires_at > v_now)
              -- Chỉ đơn lịch sử đã gắn ORDERED trước khi nâng cấp.
              or (v_group.status = 'COMPLETED' and status = 'ORDERED' and order_id = new.id));
      if not found then
        perform public.api_error(409, 'SLOT_NOT_PAYABLE', 'Suất mua chung không còn hiệu lực.');
      end if;
    elsif new.status in ('CANCELLED','REFUNDED_DEMO') then
      update public.group_reservations
         set status = case when status = 'HOLD' and hold_expires_at <= v_now then 'EXPIRED' else 'CANCELLED' end,
             pending_order_id = null, order_id = null, closed_at = v_now
       where group_id = v_group.id and user_id = new.user_id
         and (pending_order_id = new.id or order_id = new.id);
    end if;
    perform public.sync_buying_group(v_group, v_now);
  end loop;
  if new.status = 'CANCELLED' then
    update public.payment_transactions set status = 'CANCELLED', completed_at = v_now, failure_reason = 'ORDER_CANCELLED'
     where order_id = new.id and status = 'PENDING';
  elsif new.status = 'PAID_DEMO' then
    update public.payment_transactions set status = 'SUCCEEDED', completed_at = v_now
     where order_id = new.id and status = 'PENDING' and amount = new.total;
  end if;
  -- VNPAY có thể ghi trạng thái đơn trực tiếp từ server. Đóng đúng các lượt giữ còn mở.
  if new.status in ('PAID_DEMO','CANCELLED') then
    for v_hold in select id from public.stock_holds where order_id = new.id and status = 'HELD' order by product_id, id loop
      perform public.close_hold(v_hold.id, (case when new.status = 'PAID_DEMO' then 'CONSUMED' else 'RELEASED' end)::public.hold_status);
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists orders_group_payment on public.orders;
create trigger orders_group_payment after update of status on public.orders
  for each row when (old.status is distinct from new.status)
  execute function public.sync_order_group_payment();
revoke all on function public.sync_order_group_payment(), public.lock_order_groups(text) from public, anon, authenticated;

-- Không xuất hàng trong lúc nhóm còn thiếu người thanh toán.
create or replace function public.check_group_fulfillment()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.order_items i join public.buying_groups g on g.id = public.buying_group_id(i.group_ref)
             where i.order_id = new.id and i.kind = 'group' and g.status <> 'COMPLETED') then
    perform public.api_error(409, 'GROUP_NOT_PAID', 'Nhóm chưa đủ người thanh toán.');
  end if;
  return new;
end $$;
revoke all on function public.check_group_fulfillment() from public, anon, authenticated;
drop trigger if exists orders_group_fulfillment on public.orders;
create trigger orders_group_fulfillment before update of fulfillment_status on public.orders
  for each row when (new.fulfillment_status in ('SHIPPING','DELIVERED'))
  execute function public.check_group_fulfillment();

create or replace function public.cancel_order(p_order_id text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order public.orders;
  v_hold record;
begin
  select * into v_order from public.orders where id = p_order_id and user_id = v_uid for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if v_order.status = 'CANCELLED' then return public.order_json(p_order_id); end if;
  if v_order.status not in ('DRAFT', 'PENDING') then
    perform public.api_error(409, 'ORDER_NOT_CANCELLABLE', 'Đơn đã thanh toán, hãy dùng hoàn tiền mô phỏng.');
  end if;

  perform public.lock_order_groups(p_order_id);
  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'RELEASED');
  end loop;
  update public.orders
     set status = 'CANCELLED', cancelled_at = now(), cancel_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Người mua hủy'), 200)
   where id = p_order_id;
  return public.order_json(p_order_id);
end $$;

create or replace function public.admin_cancel_order(p_order_id text, p_reason text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_hold record;
begin
  perform public.require_admin();
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if v_order.status = 'PAID_DEMO' then return public.refund_order_demo(p_order_id); end if;
  if v_order.status not in ('DRAFT', 'PENDING') then return public.order_json(p_order_id); end if;
  perform public.lock_order_groups(p_order_id);
  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'RELEASED');
  end loop;
  update public.orders set status = 'CANCELLED', cancelled_at = now(),
         cancel_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Quản trị viên hủy'), 200)
   where id = p_order_id;
  return public.order_json(p_order_id);
end $$;

create or replace function public.refund_order_demo(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order public.orders;
  v_item record;
begin
  select * into v_order from public.orders where id = p_order_id and (user_id = v_uid or public.is_admin()) for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if v_order.status = 'REFUNDED_DEMO' then return public.order_json(p_order_id); end if;
  if v_order.status <> 'PAID_DEMO' then
    perform public.api_error(409, 'ORDER_NOT_REFUNDABLE', 'Chỉ hoàn tiền được đơn đã thanh toán mô phỏng.');
  end if;

  perform public.lock_order_groups(p_order_id);
  for v_item in select product_id, sum(quantity)::int as q from public.order_items where order_id = p_order_id group by product_id loop
    update public.products set stock_sold = greatest(0, stock_sold - v_item.q), stock_available = stock_available + v_item.q
     where id = v_item.product_id;
  end loop;
  update public.orders set status = 'REFUNDED_DEMO', refunded_at = now() where id = p_order_id;
  return public.order_json(p_order_id);
end $$;

create or replace function public.pay_order_demo(p_order_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order public.orders;
  v_hold record;
begin
  perform public.release_expired_holds();
  select * into v_order from public.orders where id = p_order_id and user_id = v_uid for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if exists (select 1 from public.order_items where order_id = p_order_id and kind = 'group') then
    perform public.api_error(409, 'PAYMENT_REQUIRED', 'Mua chung cần kết quả từ cổng thanh toán.');
  end if;
  if v_order.status = 'PAID_DEMO' then return public.order_json(p_order_id); end if;
  if v_order.status <> 'PENDING' then
    perform public.api_error(409, 'ORDER_NOT_PAYABLE', 'Đơn ở trạng thái ' || v_order.status || ' nên không thể thanh toán.');
  end if;

  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'CONSUMED');
  end loop;
  update public.orders set status = 'PAID_DEMO', paid_at = now() where id = p_order_id;
  return public.order_json(p_order_id);
end $$;

-- Không khóa kho trước đơn đang được callback xử lý. Bỏ qua đơn đang bị khóa,
-- lượt dọn sau sẽ xử lý. Đóng kho, trả Xu/voucher và trả suất cùng transaction.
create or replace function public.release_expired_holds()
returns int language plpgsql security definer set search_path = ''
as $$
declare
  v_id text;
  v_hold record;
  v_count int := 0;
begin
  for v_id in select id from public.orders where status = 'PENDING' and payment_expires_at <= statement_timestamp()
              order by id limit 500 for update skip locked loop
    perform public.lock_order_groups(v_id);
    for v_hold in select id from public.stock_holds where order_id = v_id and status = 'HELD' order by product_id, id loop
      if public.close_hold(v_hold.id, 'RELEASED') then v_count := v_count + 1; end if;
    end loop;
    update public.orders set status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Hết hạn thanh toán'
     where id = v_id;
  end loop;
  for v_hold in select id from public.stock_holds where order_id is null and status = 'HELD'
                and expires_at <= statement_timestamp() order by expires_at limit 500 for update skip locked loop
    if public.close_hold(v_hold.id, 'RELEASED') then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end $$;

create or replace function public.mark_order_paid(p_order_id text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_order public.orders;
  v_hold record;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.status = 'PAID_DEMO' then return true; end if;
  if v_order.id is null or v_order.status <> 'PENDING' or v_order.payment_expires_at <= clock_timestamp() then
    return false;
  end if;
  perform public.lock_order_groups(p_order_id);
  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'CONSUMED');
  end loop;
  update public.orders set status = 'PAID_DEMO', paid_at = now() where id = p_order_id;
  return true;
exception when sqlstate 'PT409' then
  -- Hủy mọi thay đổi kho trong block này. Cổng cần đối soát nếu tiền về muộn.
  if sqlerrm = 'SLOT_NOT_PAYABLE' then return false; end if;
  raise;
end $$;

create or replace function public.payment_callback(p_provider text, p_event_id text, p_payment_id uuid,
                                                   p_amount int, p_status text, p_signature text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_expected text;
  v_tx public.payment_transactions;
  v_inserted int;
begin
  select secret into v_secret from public.payment_provider_secrets where provider = p_provider;
  if v_secret is null then perform public.api_error(500, 'PAYMENT_NOT_CONFIGURED', 'Cổng thanh toán chưa được cấu hình.'); end if;
  v_expected := encode(extensions.hmac(p_event_id || '|' || p_payment_id || '|' || p_amount || '|' || p_status, v_secret, 'sha256'), 'hex');
  if v_expected is null or p_signature is null or lower(p_signature) <> v_expected then
    perform public.api_error(401, 'INVALID_SIGNATURE', 'Chữ ký callback không hợp lệ.');
  end if;
  if p_status not in ('SUCCEEDED', 'FAILED', 'CANCELLED') then
    perform public.api_error(400, 'INVALID_PAYMENT_STATUS', 'Trạng thái thanh toán không hợp lệ.');
  end if;

  insert into public.payment_webhook_events (provider, event_id, payment_id, payload)
  values (p_provider, p_event_id, p_payment_id, jsonb_build_object('amount', p_amount, 'status', p_status))
  on conflict (provider, event_id) do nothing;
  get diagnostics v_inserted = row_count;
  -- Hủy đơn và callback cùng lấy khóa đơn trước khóa giao dịch.
  perform o.id from public.orders o join public.payment_transactions t on t.order_id = o.id
    where t.id = p_payment_id and t.provider = p_provider for update of o;
  select * into v_tx from public.payment_transactions where id = p_payment_id and provider = p_provider for update;
  if v_inserted = 0 and not exists (
    select 1 from public.payment_webhook_events e where e.provider = p_provider and e.event_id = p_event_id
    and e.payment_id = p_payment_id and e.payload = jsonb_build_object('amount', p_amount, 'status', p_status)
  ) then
    perform public.api_error(409, 'EVENT_ID_REUSED', 'Sự kiện thanh toán đã được dùng cho nội dung khác.');
  end if;
  if v_inserted = 0 then
    return jsonb_build_object('replayed', true, 'paymentStatus', v_tx.status);
  end if;
  if v_tx.id is null then perform public.api_error(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch.'); end if;
  if v_tx.status <> 'PENDING' then
    update public.payment_webhook_events set result = 'IGNORED_' || v_tx.status where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('replayed', false, 'paymentStatus', v_tx.status, 'ignored', true);
  end if;
  if p_amount <> v_tx.amount or p_amount is distinct from (select total from public.orders where id = v_tx.order_id) then
    update public.payment_transactions set status = 'FAILED', failure_reason = 'AMOUNT_MISMATCH', completed_at = now() where id = v_tx.id;
    update public.payment_webhook_events set result = 'AMOUNT_MISMATCH' where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('paymentStatus', 'FAILED', 'error', 'AMOUNT_MISMATCH');
  end if;
  if p_status = 'SUCCEEDED' then
    if public.mark_order_paid(v_tx.order_id) then
      update public.payment_transactions set status = 'SUCCEEDED', completed_at = now() where id = v_tx.id;
    else
      update public.orders set status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Đã hết hạn thanh toán'
       where id = v_tx.order_id and status = 'PENDING' and exists (
         select 1 from public.order_items where order_id = v_tx.order_id and kind = 'group'
       );
      update public.payment_transactions set status = 'FAILED', failure_reason = 'ORDER_NOT_PAYABLE_REFUND_REQUIRED', completed_at = now() where id = v_tx.id;
    end if;
  else
    if p_status = 'CANCELLED' and exists (
      select 1 from public.order_items where order_id = v_tx.order_id and kind = 'group'
    ) then
      update public.orders set status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'Người mua hủy giao dịch'
       where id = v_tx.order_id and status = 'PENDING';
    end if;
    update public.payment_transactions set status = p_status, failure_reason = 'GATEWAY_' || p_status, completed_at = now() where id = v_tx.id;
  end if;
  update public.payment_webhook_events set result = 'OK' where provider = p_provider and event_id = p_event_id;
  return jsonb_build_object('replayed', false, 'paymentStatus', (select status from public.payment_transactions where id = v_tx.id),
    'orderStatus', (select status from public.orders where id = v_tx.order_id));
end $$;

create or replace function public.get_payment(p_payment_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_tx public.payment_transactions;
begin
  select * into v_tx from public.payment_transactions where id = p_payment_id and (user_id = v_uid or public.is_admin());
  if v_tx.id is null then perform public.api_error(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch.'); end if;
  return jsonb_build_object('paymentId', v_tx.id, 'isOwner', v_tx.user_id = v_uid, 'orderId', v_tx.order_id, 'amount', v_tx.amount, 'provider', v_tx.provider,
    'status', v_tx.status, 'failureReason', v_tx.failure_reason, 'completedAt', v_tx.completed_at,
    'orderStatus', (select status from public.orders where id = v_tx.order_id));
end $$;
