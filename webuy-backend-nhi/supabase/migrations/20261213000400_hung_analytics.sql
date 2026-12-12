-- =====================================================================
-- P2-10 (Hưng, 13/12/2026): Analytics tự lưu trên Supabase (không dùng dịch vụ theo dõi bên ngoài).
-- Chạy SAU 20261208000200_qc_checkout_coins_admin.sql. Chạy lại nhiều lần không lỗi.
--  - track_event: khách và người đăng nhập đều gọi được; chỉ nhận loại sự kiện trong danh sách,
--    mã phiên ngẫu nhiên của trình duyệt (không email, không IP), tối đa 60 sự kiện/phút/phiên.
--  - admin_analytics(p_from, p_to): lượt xem theo ngày, phiên, sản phẩm xem nhiều, từ khóa tìm kiếm,
--    phễu Xem sản phẩm -> Đặt đơn -> Thanh toán (đơn lấy từ bảng orders thật). Chỉ admin.
--  - Bảng không cấp quyền đọc/ghi trực tiếp; sự kiện cũ hơn 180 ngày tự xóa khi ghi.
-- =====================================================================

create table if not exists public.analytics_events (
  id bigint generated always as identity primary key,
  event text not null check (event in ('page_view','product_view','search','group_view','share_group')),
  session_id uuid not null,
  user_id uuid references public.profiles (id) on delete set null,
  path text check (char_length(path) <= 120),
  product_id text check (char_length(product_id) <= 40),
  term text check (char_length(term) <= 80),
  created_at timestamptz not null default now()
);
create index if not exists analytics_events_time_idx on public.analytics_events (created_at);
create index if not exists analytics_events_session_idx on public.analytics_events (session_id, created_at);
alter table public.analytics_events enable row level security;
revoke all on table public.analytics_events from public, anon, authenticated;

create or replace function public.track_event(p_event text, p_session_id uuid, p_path text default null,
                                              p_product_id text default null, p_term text default null)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_path text := nullif(left(regexp_replace(coalesce(p_path, ''), '[^A-Za-z0-9._/-]', '', 'g'), 120), '');
  v_term text := nullif(left(lower(btrim(regexp_replace(coalesce(p_term, ''), '[<>\x00-\x1F]', '', 'g'))), 80), '');
  v_product text := nullif(left(btrim(coalesce(p_product_id, '')), 40), '');
begin
  if p_session_id is null or p_event is null
     or p_event not in ('page_view','product_view','search','group_view','share_group') then
    return false;
  end if;
  if p_event = 'product_view' and (v_product is null or not exists (select 1 from public.products where id = v_product)) then
    return false;
  end if;
  if p_event = 'search' and v_term is null then return false; end if;
  -- Chống spam: tối đa 60 sự kiện mỗi phút cho một phiên.
  if (select count(*) from public.analytics_events
       where session_id = p_session_id and created_at > now() - interval '1 minute') >= 60 then
    return false;
  end if;
  insert into public.analytics_events (event, session_id, user_id, path, product_id, term)
  values (p_event, p_session_id, auth.uid(), v_path,
          case when p_event in ('product_view','share_group') then v_product end,
          case when p_event = 'search' then v_term end);
  -- Dọn dữ liệu cũ (thỉnh thoảng, khoảng 1/200 lần ghi).
  if random() < 0.005 then
    delete from public.analytics_events where created_at < now() - interval '180 days';
  end if;
  return true;
end $$;

create or replace function public.admin_analytics(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_to timestamptz := coalesce(p_to, now());
  v_from timestamptz := coalesce(p_from, coalesce(p_to, now()) - interval '30 days');
begin
  perform public.require_admin();
  if v_from >= v_to then perform public.api_error(400, 'INVALID_RANGE', 'Thời điểm bắt đầu phải trước thời điểm kết thúc.'); end if;
  if v_to - v_from > interval '366 days' then perform public.api_error(400, 'INVALID_RANGE', 'Chỉ xem tối đa 366 ngày mỗi lần.'); end if;
  return (with ev as (
      select * from public.analytics_events where created_at >= v_from and created_at < v_to)
    select jsonb_build_object(
      'range', jsonb_build_object('from', v_from, 'to', v_to),
      'pageViews', (select count(*) from ev where event = 'page_view'),
      'sessions', (select count(distinct session_id) from ev),
      'signedInSessions', (select count(distinct session_id) from ev where user_id is not null),
      'productViews', (select count(*) from ev where event = 'product_view'),
      'searches', (select count(*) from ev where event = 'search'),
      'shares', (select count(*) from ev where event = 'share_group'),
      'funnel', jsonb_build_object(
        'viewSessions', (select count(distinct session_id) from ev where event = 'product_view'),
        'ordered', (select count(*) from public.orders where created_at >= v_from and created_at < v_to),
        'paid', (select count(*) from public.orders where status = 'PAID_DEMO'
                   and coalesce(paid_at, created_at) >= v_from and coalesce(paid_at, created_at) < v_to)),
      'series', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'pageViews', coalesce(x.views, 0),
                                                              'sessions', coalesce(x.sessions, 0)) order by d.day)
          from generate_series((v_from at time zone 'Asia/Ho_Chi_Minh')::date,
                               ((v_to - interval '1 microsecond') at time zone 'Asia/Ho_Chi_Minh')::date, interval '1 day') d(day)
          left join (select (created_at at time zone 'Asia/Ho_Chi_Minh')::date as day,
                            count(*) filter (where event = 'page_view') as views, count(distinct session_id) as sessions
                       from ev group by 1) x on x.day = d.day::date), '[]'::jsonb),
      'topPages', coalesce((select jsonb_agg(x) from (
          select path, count(*) as views from ev where event = 'page_view' and path is not null
           group by path order by count(*) desc, path limit 8) x), '[]'::jsonb),
      'topProducts', coalesce((select jsonb_agg(x) from (
          select e.product_id as "productId", max(p.name) as name, count(*) as views,
                 count(distinct e.session_id) as sessions
            from ev e join public.products p on p.id = e.product_id
           where e.event = 'product_view' group by e.product_id order by count(*) desc, e.product_id limit 8) x), '[]'::jsonb),
      'topSearches', coalesce((select jsonb_agg(x) from (
          select term, count(*) as count from ev where event = 'search'
           group by term order by count(*) desc, term limit 8) x), '[]'::jsonb)
    ));
end $$;

revoke all on function public.track_event(text, uuid, text, text, text) from public;
grant execute on function public.track_event(text, uuid, text, text, text) to anon, authenticated;
revoke all on function public.admin_analytics(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_analytics(timestamptz, timestamptz) to authenticated;
