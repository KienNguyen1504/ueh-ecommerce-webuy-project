-- =====================================================================
-- WeBuy backend | QC backlog V2 (08/12/2026) | 13. Catalog lọc ≥5 thuộc tính,
-- Group Hub cloud, wishlist và đánh giá có điều kiện mua.
--
-- Backlog: P0-03 (Catalog/Search/Filter dùng API), P0-04 (Wishlist & review/rating),
--          P0-05 (Group Hub + trạng thái cloud), BE09, BE13.
-- Chạy SAU 8 migration cũ. Chạy lại nhiều lần không lỗi.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Đánh giá sản phẩm (tạo trước vì product_json đọc điểm trung bình)
--    Chỉ người đã có đơn thanh toán chứa sản phẩm mới đánh giá được, mỗi người 1 đánh giá / sản phẩm.
-- ---------------------------------------------------------------------
create table if not exists public.product_reviews (
  id bigint generated always as identity primary key,
  product_id text not null references public.products (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  order_id text not null references public.orders (id),
  rating smallint not null check (rating between 1 and 5),
  content text not null default '' check (char_length(content) <= 1000),
  status text not null default 'visible' check (status in ('visible', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_reviews_one_per_user unique (user_id, product_id)
);
create index if not exists product_reviews_product_idx on public.product_reviews (product_id, status, created_at desc);
alter table public.product_reviews enable row level security;
drop trigger if exists product_reviews_touch on public.product_reviews;
create trigger product_reviews_touch before update on public.product_reviews
  for each row execute function public.touch_updated_at();
drop policy if exists product_reviews_read on public.product_reviews;
create policy product_reviews_read on public.product_reviews for select to anon, authenticated
  using (status = 'visible' or user_id = (select auth.uid()) or (select public.is_admin()));

-- ---------------------------------------------------------------------
-- 2) Wishlist theo tài khoản: unique(user, product)
-- ---------------------------------------------------------------------
create table if not exists public.wishlist_items (
  user_id uuid not null references public.profiles (id) on delete cascade,
  product_id text not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);
alter table public.wishlist_items enable row level security;
drop policy if exists wishlist_items_own on public.wishlist_items;
create policy wishlist_items_own on public.wishlist_items for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- 3) Số suất đang chiếm của một nhóm tại thời điểm p_now (giống buying_group_snapshot)
-- ---------------------------------------------------------------------
create or replace function public.group_occupied_at(p_group public.buying_groups, p_now timestamptz)
returns int
language sql stable
set search_path = ''
as $$
  select count(*)::int from public.group_reservations r
   where r.group_id = p_group.id
     and (r.status = 'ORDERED'
          or (r.status in ('HOLD', 'CONFIRMED') and p_now < p_group.ends_at
              and (p_group.locked_at is not null or p_now < r.hold_expires_at)))
$$;

-- ---------------------------------------------------------------------
-- 4) product_json: thêm % tiết kiệm và điểm đánh giá thật từ DB (giữ nguyên các trường cũ)
-- ---------------------------------------------------------------------
create or replace function public.product_json(p public.products)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id,
    'slug', p.slug,
    'name', p.name,
    'description', p.description,
    'price', p.retail_price,
    'retail', p.retail_price,
    'group', p.group_price,
    'savingsPercent', round(100.0 * (p.retail_price - p.group_price) / p.retail_price)::int,
    'minMembers', p.min_members,
    'category', c.name,
    'categoryId', p.category_id,
    'image', p.image_path,
    'badge', p.badge,
    'status', p.status,
    'stock', jsonb_build_object('available', p.stock_available, 'held', p.stock_held, 'sold', p.stock_sold),
    'inStock', p.stock_available > 0,
    'store', jsonb_build_object('id', s.id, 'name', s.name, 'slug', s.slug),
    'rating', (select jsonb_build_object('average', coalesce(round(avg(r.rating)::numeric, 1), 0), 'count', count(*))
                 from public.product_reviews r where r.product_id = p.id and r.status = 'visible'),
    'updatedAt', p.updated_at
  )
  from public.categories c, public.stores s
  where c.id = p.category_id and s.id = p.store_id
$$;

-- ---------------------------------------------------------------------
-- 5) search_products V2: lọc theo GIÁ NHÓM (thống nhất với frontend) và ≥5 thuộc tính
--    category, group price min/max, savings %, minMembers tối đa, trạng thái nhóm, khu vực.
--    p_price_min/p_price_max (giá lẻ) giữ lại để client cũ không lỗi.
-- ---------------------------------------------------------------------
drop function if exists public.search_products(text, text, int, int, text, int, int);
create or replace function public.search_products(
  p_q text default null,
  p_category text default null,
  p_price_min int default null,
  p_price_max int default null,
  p_sort text default 'newest',
  p_page int default 1,
  p_page_size int default 12,
  p_group_min int default null,
  p_group_max int default null,
  p_min_savings int default null,
  p_max_min_members int default null,
  p_group_status text default null,
  p_region text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p_q, '')), '');
  v_cat text := nullif(btrim(coalesce(p_category, '')), '');
  v_cat_id text;
  v_status text := coalesce(nullif(btrim(coalesce(p_group_status, '')), ''), 'any');
  v_region text := nullif(btrim(coalesce(p_region, '')), '');
  v_now timestamptz := statement_timestamp();
  v_total int;
  v_items jsonb;
begin
  p_sort := coalesce(nullif(p_sort, ''), 'newest');
  p_page := coalesce(p_page, 1);
  p_page_size := coalesce(p_page_size, 12);

  if v_q is not null and char_length(v_q) > 100 then perform public.api_error(400, 'INVALID_QUERY', 'Từ khóa tối đa 100 ký tự.'); end if;
  if p_sort not in ('newest', 'price_asc', 'price_desc', 'group_asc', 'group_desc', 'savings_desc', 'name_asc', 'popular', 'rating_desc') then
    perform public.api_error(400, 'INVALID_SORT', 'Kiểu sắp xếp không hợp lệ.');
  end if;
  if p_page < 1 or p_page > 1000 then perform public.api_error(400, 'INVALID_PAGE', 'Số trang không hợp lệ.'); end if;
  if p_page_size < 1 or p_page_size > 48 then perform public.api_error(400, 'INVALID_PAGE_SIZE', 'Mỗi trang có từ 1 đến 48 sản phẩm.'); end if;
  if least(p_price_min, p_price_max, p_group_min, p_group_max) < 0 then
    perform public.api_error(400, 'INVALID_PRICE', 'Giá lọc không được âm.');
  end if;
  if (p_price_min is not null and p_price_max is not null and p_price_min > p_price_max)
     or (p_group_min is not null and p_group_max is not null and p_group_min > p_group_max) then
    perform public.api_error(400, 'INVALID_PRICE_RANGE', 'Giá thấp nhất phải nhỏ hơn hoặc bằng giá cao nhất.');
  end if;
  if p_min_savings is not null and (p_min_savings < 0 or p_min_savings > 95) then
    perform public.api_error(400, 'INVALID_SAVINGS', 'Mức tiết kiệm phải từ 0 đến 95%.');
  end if;
  if p_max_min_members is not null and (p_max_min_members < 2 or p_max_min_members > 50) then
    perform public.api_error(400, 'INVALID_MIN_MEMBERS', 'Số người tối thiểu phải từ 2 đến 50.');
  end if;
  if v_status not in ('any', 'open', 'needs_one', 'none') then
    perform public.api_error(400, 'INVALID_GROUP_STATUS', 'Trạng thái nhóm không hợp lệ.');
  end if;
  if v_region is not null and v_region !~ '^[a-z]{2,4}$' then
    perform public.api_error(400, 'INVALID_REGION', 'Mã khu vực không hợp lệ.');
  end if;

  if v_cat is not null then
    select id into v_cat_id from public.categories
     where id = v_cat or public.f_unaccent(name) = public.f_unaccent(v_cat);
    if v_cat_id is null then perform public.api_error(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.'); end if;
  end if;

  with groups_now as (
    select g.product_id, g.capacity - public.group_occupied_at(g, v_now) as missing
      from public.buying_groups g
     where g.status in ('OPEN', 'FULL') and g.ends_at > v_now
       and (v_region is null or v_region = 'all' or g.region_code in (v_region, 'all'))
  ),
  base as (
    select p.id, p.name, p.retail_price, p.group_price, p.stock_sold, p.published_at,
           round(100.0 * (p.retail_price - p.group_price) / p.retail_price)::int as savings,
           (select min(gn.missing) from groups_now gn where gn.product_id = p.id and gn.missing > 0) as min_missing,
           (select avg(r.rating) from public.product_reviews r where r.product_id = p.id and r.status = 'visible') as avg_rating
      from public.products p
      join public.categories c on c.id = p.category_id
     where p.status = 'published'
       and (v_cat_id is null or p.category_id = v_cat_id)
       and (p_price_min is null or p.retail_price >= p_price_min)
       and (p_price_max is null or p.retail_price <= p_price_max)
       and (p_group_min is null or p.group_price >= p_group_min)
       and (p_group_max is null or p.group_price <= p_group_max)
       and (p_max_min_members is null or p.min_members <= p_max_min_members)
       and (v_q is null
            or public.f_unaccent(p.name) like '%' || public.f_unaccent(v_q) || '%'
            or public.f_unaccent(c.name) like '%' || public.f_unaccent(v_q) || '%'
            or public.f_unaccent(p.description) like '%' || public.f_unaccent(v_q) || '%')
  ),
  matched as (
    select b.*,
      row_number() over (order by
        case when p_sort = 'price_asc' then b.retail_price end asc,
        case when p_sort = 'price_desc' then b.retail_price end desc,
        case when p_sort = 'group_asc' then b.group_price end asc,
        case when p_sort = 'group_desc' then b.group_price end desc,
        case when p_sort = 'savings_desc' then b.savings end desc,
        case when p_sort = 'name_asc' then b.name end asc,
        case when p_sort = 'popular' then b.stock_sold end desc,
        case when p_sort = 'rating_desc' then coalesce(b.avg_rating, 0) end desc,
        b.published_at desc nulls last,
        b.id asc) as rn
      from base b
     where (p_min_savings is null or b.savings >= p_min_savings)
       and (v_status = 'any'
            or (v_status = 'open' and b.min_missing is not null)
            or (v_status = 'needs_one' and b.min_missing = 1)
            or (v_status = 'none' and b.min_missing is null))
  )
  select (select count(*)::int from matched),
         coalesce((select jsonb_agg(public.product_json(p) || jsonb_build_object('openGroupMissing', m.min_missing) order by m.rn)
                     from matched m join public.products p on p.id = m.id
                    where m.rn > (p_page - 1) * p_page_size and m.rn <= p_page * p_page_size), '[]'::jsonb)
    into v_total, v_items;

  return jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', p_page,
    'pageSize', p_page_size,
    'totalPages', greatest(1, ceil(v_total::numeric / p_page_size)::int),
    'filters', jsonb_build_object('category', v_cat_id, 'groupMin', p_group_min, 'groupMax', p_group_max,
      'minSavings', p_min_savings, 'maxMinMembers', p_max_min_members, 'groupStatus', v_status, 'region', v_region),
    'serverNow', v_now
  );
end $$;

-- ---------------------------------------------------------------------
-- 6) Group Hub: danh sách nhóm ĐANG MỞ thật trên server (không đọc localStorage)
--    Chỉ nhóm còn hạn và còn chỗ. p_scope = 'mine' trả lịch sử nhóm của người gọi (kể cả full/expired).
-- ---------------------------------------------------------------------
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
                then exists (select 1 from public.group_reservations r where r.group_id = g.id and r.user_id = auth.uid())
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

-- ---------------------------------------------------------------------
-- 7) Wishlist RPC
-- ---------------------------------------------------------------------
create or replace function public.get_my_wishlist()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  return coalesce((
    select jsonb_agg(public.product_json(p) || jsonb_build_object('savedAt', w.created_at) order by w.created_at desc)
      from public.wishlist_items w join public.products p on p.id = w.product_id
     where w.user_id = v_uid and p.status = 'published'), '[]'::jsonb);
end $$;

-- Bật/tắt idempotent: gọi lại cùng giá trị không đổi kết quả.
create or replace function public.set_wishlist(p_product_id text, p_saved boolean default true)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  perform public.enforce_rate_limit('set_wishlist', 60, 60);
  if coalesce(p_saved, true) then
    if not exists (select 1 from public.products where id = p_product_id and status = 'published') then
      perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
    end if;
    insert into public.wishlist_items (user_id, product_id) values (v_uid, p_product_id)
    on conflict (user_id, product_id) do nothing;
  else
    delete from public.wishlist_items where user_id = v_uid and product_id = p_product_id;
  end if;
  return jsonb_build_object('productId', p_product_id, 'saved', coalesce(p_saved, true),
    'ids', coalesce((select jsonb_agg(product_id order by created_at desc) from public.wishlist_items where user_id = v_uid), '[]'::jsonb));
end $$;

-- Gộp wishlist localStorage khi đăng nhập (bỏ qua ID không tồn tại / không bán)
create or replace function public.merge_wishlist(p_product_ids text[])
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  if cardinality(coalesce(p_product_ids, '{}')) > 100 then
    perform public.api_error(400, 'TOO_MANY_ITEMS', 'Tối đa 100 sản phẩm yêu thích.');
  end if;
  insert into public.wishlist_items (user_id, product_id)
  select v_uid, p.id from public.products p where p.id = any (coalesce(p_product_ids, '{}')) and p.status = 'published'
  on conflict (user_id, product_id) do nothing;
  return public.get_my_wishlist();
end $$;

-- ---------------------------------------------------------------------
-- 8) Đánh giá: điểm trung bình/số lượng từ DB; chỉ người đã mua (đơn PAID_DEMO) được viết.
--    Nội dung lưu dạng văn bản thuần (bỏ < >), frontend vẫn escape khi hiển thị.
-- ---------------------------------------------------------------------
create or replace function public.review_eligible_order(p_user uuid, p_product_id text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select o.id from public.orders o join public.order_items i on i.order_id = o.id
   where o.user_id = p_user and i.product_id = p_product_id and o.status = 'PAID_DEMO'
   order by o.paid_at desc nulls last, o.created_at desc limit 1
$$;

create or replace function public.list_product_reviews(p_product_id text, p_limit int default 20, p_offset int default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if not exists (select 1 from public.products where id = p_product_id and status = 'published') then
    perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
  end if;
  return jsonb_build_object(
    'productId', p_product_id,
    'average', coalesce((select round(avg(rating)::numeric, 1) from public.product_reviews where product_id = p_product_id and status = 'visible'), 0),
    'count', (select count(*) from public.product_reviews where product_id = p_product_id and status = 'visible'),
    'distribution', (select jsonb_object_agg(s::text, (select count(*) from public.product_reviews
                       where product_id = p_product_id and status = 'visible' and rating = s)) from generate_series(1, 5) s),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'rating', r.rating, 'content', r.content, 'createdAt', r.created_at,
               'author', case when char_length(btrim(pr.full_name)) >= 2
                              then left(btrim(pr.full_name), 1) || repeat('*', 3) || right(btrim(pr.full_name), 1)
                              else 'Người mua WeBuy' end,
               'verifiedPurchase', true, 'mine', r.user_id = v_uid) order by r.created_at desc)
        from (select * from public.product_reviews where product_id = p_product_id and status = 'visible'
               order by created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50)
               offset greatest(coalesce(p_offset, 0), 0)) r
        join public.profiles pr on pr.id = r.user_id), '[]'::jsonb),
    'canReview', v_uid is not null and public.review_eligible_order(v_uid, p_product_id) is not null,
    'myReview', (select jsonb_build_object('rating', rating, 'content', content, 'status', status)
                   from public.product_reviews where user_id = v_uid and product_id = p_product_id)
  );
end $$;

create or replace function public.save_my_review(p_product_id text, p_rating int, p_content text default '')
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order text;
  v_content text := btrim(regexp_replace(coalesce(p_content, ''), '[<>\x00-\x08\x0B\x0C\x0E-\x1F]', '', 'g'));
begin
  perform public.enforce_rate_limit('save_review', 10, 60);
  if p_rating is null or p_rating not between 1 and 5 then
    perform public.api_error(400, 'INVALID_RATING', 'Điểm đánh giá từ 1 đến 5 sao.');
  end if;
  if char_length(v_content) > 1000 then perform public.api_error(400, 'REVIEW_TOO_LONG', 'Nội dung tối đa 1000 ký tự.'); end if;
  v_order := public.review_eligible_order(v_uid, p_product_id);
  if v_order is null then
    perform public.api_error(403, 'PURCHASE_REQUIRED', 'Chỉ người đã mua và thanh toán sản phẩm này mới đánh giá được.');
  end if;
  insert into public.product_reviews (product_id, user_id, order_id, rating, content)
  values (p_product_id, v_uid, v_order, p_rating, v_content)
  on conflict (user_id, product_id) do update set rating = excluded.rating, content = excluded.content;
  return public.list_product_reviews(p_product_id, 20, 0);
end $$;

create or replace function public.delete_my_review(p_product_id text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  delete from public.product_reviews where user_id = v_uid and product_id = p_product_id;
  return public.list_product_reviews(p_product_id, 20, 0);
end $$;
