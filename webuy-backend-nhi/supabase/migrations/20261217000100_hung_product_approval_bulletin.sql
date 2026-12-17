-- Hưng 17/12 (tài liệu DigiMar):
--  1) Người bán đăng sản phẩm -> admin duyệt rồi mới lên sàn.
--  2) Bảng tin trang chủ: xem nhanh các yêu cầu đấu giá ngược đang mở (ẩn danh, ai cũng xem được).
-- Chạy được nhiều lần (idempotent).

-- ---------- 1. Duyệt sản phẩm ----------
-- approval: approved (đã duyệt, hoặc SP có sẵn trước đây) | pending (chờ duyệt) | rejected (bị từ chối) | unsubmitted (bản nháp chưa gửi duyệt)
alter table public.products add column if not exists approval text not null default 'approved';
alter table public.products add column if not exists approval_note text not null default '';
alter table public.products add column if not exists approval_requested_at timestamptz;
do $$ begin
  alter table public.products add constraint products_approval_check
    check (approval in ('approved', 'pending', 'rejected', 'unsubmitted'));
exception when duplicate_object then null; end $$;
create index if not exists products_approval_pending_idx on public.products (approval_requested_at) where approval = 'pending';

-- Người bán (không phải admin) bấm "Đăng bán": sản phẩm chưa duyệt thì giữ ở bản nháp + chờ duyệt.
-- Admin đăng/hiện sản phẩm = duyệt luôn. Hệ thống (seed, service_role: auth.uid() null) giữ nguyên.
create or replace function public.products_approval_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then return new; end if;
  if public.is_admin() then
    if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published' or old.approval <> 'approved') then
      new.approval := 'approved';
      new.approval_note := '';
    end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.approval := case when new.status = 'published' then 'pending' else 'unsubmitted' end;
    new.approval_note := '';
  end if;
  if new.status = 'published' and (tg_op = 'INSERT' or old.approval <> 'approved') then
    new.status := 'draft';
    new.published_at := null;
    if tg_op = 'INSERT' or old.approval <> 'pending' then
      new.approval := 'pending';
      new.approval_note := '';
      new.approval_requested_at := now();
    end if;
  end if;
  return new;
end $$;

drop trigger if exists products_approval on public.products;
create trigger products_approval before insert or update on public.products
  for each row execute function public.products_approval_guard();

-- Danh sách SP của người bán: kèm trạng thái duyệt
create or replace function public.seller_list_products()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_store uuid := public.require_seller();
begin
  return coalesce((select jsonb_agg(public.product_json(p.*) || jsonb_build_object(
    'weight',p.weight_grams,'length',p.length_cm,'width',p.width_cm,'height',p.height_cm,
    'approval',p.approval,'approvalNote',p.approval_note,'approvalRequestedAt',p.approval_requested_at)
    order by p.updated_at desc) from public.products p where p.store_id=v_store),'[]'::jsonb);
end $$;

-- Admin: danh sách sản phẩm chờ duyệt
create or replace function public.admin_list_pending_products(p_limit int default 100)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(public.product_json(p) || jsonb_build_object(
      'approval', p.approval, 'approvalNote', p.approval_note, 'approvalRequestedAt', p.approval_requested_at,
      'storeName', s.name, 'description', p.description)
      order by p.approval_requested_at nulls last)
    from (select * from public.products where approval = 'pending'
           order by approval_requested_at nulls last limit least(greatest(coalesce(p_limit, 100), 1), 300)) p
    left join public.stores s on s.id = p.store_id), '[]'::jsonb);
end $$;

-- Admin duyệt (lên sàn ngay) hoặc từ chối (kèm lý do, quay về bản nháp). Báo cho người bán qua thông báo.
create or replace function public.admin_review_product(p_id text, p_approve boolean, p_note text default '')
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_row public.products;
  v_owner uuid;
  v_note text := left(btrim(regexp_replace(coalesce(p_note, ''), '[<>\x00-\x08\x0B\x0C\x0E-\x1F]', '', 'g')), 300);
begin
  perform public.require_admin();
  select * into v_row from public.products where id = p_id for update;
  if v_row.id is null then perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.'); end if;
  if v_row.approval <> 'pending' then perform public.api_error(409, 'NOT_PENDING', 'Sản phẩm này không ở trạng thái chờ duyệt.'); end if;
  if not coalesce(p_approve, false) and char_length(v_note) < 3 then
    perform public.api_error(400, 'NOTE_REQUIRED', 'Hãy ghi lý do từ chối để người bán sửa lại.');
  end if;
  if p_approve then
    update public.products set status = 'published', approval = 'approved', approval_note = '',
           published_at = coalesce(published_at, now())
     where id = p_id returning * into v_row;
  else
    update public.products set status = 'draft', approval = 'rejected', approval_note = v_note
     where id = p_id returning * into v_row;
  end if;
  select owner_id into v_owner from public.stores where id = v_row.store_id;
  if v_owner is not null then
    perform public.notify(v_owner, 'product-review:' || p_id || ':' || extract(epoch from clock_timestamp())::bigint, 'seller',
      case when p_approve then 'Sản phẩm đã được duyệt' else 'Sản phẩm chưa được duyệt' end,
      left(v_row.name || case when p_approve then ' đã lên sàn WeBuy.' else ' — lý do: ' || v_note end, 400),
      'seller-center.html');
  end if;
  return public.product_json(v_row) || jsonb_build_object('approval', v_row.approval, 'approvalNote', v_row.approval_note);
end $$;

revoke all on function public.products_approval_guard() from public, anon, authenticated;
revoke all on function public.admin_list_pending_products(int), public.admin_review_product(text, boolean, text) from public, anon;
grant execute on function public.admin_list_pending_products(int), public.admin_review_product(text, boolean, text) to authenticated;

-- ---------- 2. Bảng tin: yêu cầu đấu giá ngược đang mở ----------
-- Chỉ lộ thông tin chung (loại hàng, số người, giá mong muốn, hạn, số báo giá, giá tốt nhất); không lộ người mua/cửa hàng.
create or replace function public.public_bid_highlights(p_limit int default 6)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x->>'deadline'), '[]'::jsonb) from (
    select jsonb_build_object('id', b.id, 'productType', b.product_type, 'category', b.category, 'people', b.people,
             'targetPrice', b.target_price, 'deadline', b.deadline,
             'quotes', (select count(*) from public.seller_offers o where o.demand_id = b.id),
             'bestPrice', (select min(price) from public.seller_offers o where o.demand_id = b.id)) as x
      from public.buyer_demands b
     where b.accepted_offer_id is null and b.deadline > now()
     order by b.created_at desc
     limit least(greatest(coalesce(p_limit, 6), 1), 12)) t
$$;
revoke all on function public.public_bid_highlights(int) from public;
grant execute on function public.public_bid_highlights(int) to anon, authenticated;
