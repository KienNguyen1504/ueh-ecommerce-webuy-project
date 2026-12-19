-- Gian hàng cũ tiếp tục hoạt động. Gian hàng mới chờ quản trị viên duyệt.
-- Không can thiệp vai trò tài khoản hoặc việc giao hàng của đơn đã đặt.
begin;
lock table public.stores in share row exclusive mode;
create table if not exists public.webuy_store_reviews (
  store_id uuid primary key references public.stores(id) on delete cascade,
  state text not null default 'pending' check (state in ('pending','approved','suspended')),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null
);
alter table public.webuy_store_reviews enable row level security;
revoke all on public.webuy_store_reviews from public,anon,authenticated;
insert into public.webuy_store_reviews(store_id,state) select id,'approved' from public.stores on conflict (store_id) do nothing;

create or replace function public.webuy_new_store_review() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.webuy_store_reviews(store_id) values(new.id);
  return new;
end $$;
drop trigger if exists webuy_review_new_store on public.stores;
create trigger webuy_review_new_store after insert on public.stores
for each row execute function public.webuy_new_store_review();

create or replace function public.admin_store_reviews() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,
    'slug',s.slug,'state',r.state) order by (r.state='pending') desc,s.created_at desc),'[]'::jsonb)
    from public.stores s join public.webuy_store_reviews r on r.store_id=s.id);
end $$;

create or replace function public.admin_review_store(p_store uuid,p_expected text,p_state text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_admin();
  if p_state is null or p_state not in ('approved','suspended') then
    raise exception 'Trạng thái không hợp lệ';
  end if;
  update public.webuy_store_reviews set state=p_state,reviewed_at=now(),reviewed_by=auth.uid()
    where store_id=p_store and state=p_expected and state<>p_state;
  if not found then raise exception 'Gian hàng đã thay đổi. Hãy tải lại danh sách.'; end if;
  -- Khi mở lại, chủ shop chọn đăng lại từng sản phẩm để tránh tự hiện hàng cũ.
  if p_state='suspended' then
    update public.products set status='hidden' where store_id=p_store and status='published';
  end if;
  return jsonb_build_object('id',p_store,'state',p_state);
end $$;

-- Khóa chia sẻ để thao tác mở bán và đặt hàng không vượt qua lúc đình chỉ.
create or replace function public.webuy_check_store_sale() returns trigger
language plpgsql security definer set search_path='' as $$
declare shop uuid;
begin
  if tg_table_name='products' then
    if new.status<>'published' then return new; end if;
    shop:=new.store_id;
  else
    select store_id into shop from public.products where id=new.product_id;
  end if;
  perform 1 from public.webuy_store_reviews where store_id=shop and state='approved' for share;
  if not found then raise exception 'Gian hàng đang chờ duyệt hoặc đã bị đình chỉ.'; end if;
  return new;
end $$;
drop trigger if exists webuy_publish_guard on public.products;
create trigger webuy_publish_guard after insert or update of status,store_id on public.products
for each row execute function public.webuy_check_store_sale();
drop trigger if exists webuy_order_guard on public.order_items;
create trigger webuy_order_guard before insert or update of product_id on public.order_items
for each row execute function public.webuy_check_store_sale();

revoke execute on function public.webuy_check_store_sale(), public.webuy_new_store_review(),
 public.admin_store_reviews(), public.admin_review_store(uuid,text,text) from public,anon,authenticated;
grant execute on function public.admin_store_reviews(), public.admin_review_store(uuid,text,text) to authenticated;
commit;
