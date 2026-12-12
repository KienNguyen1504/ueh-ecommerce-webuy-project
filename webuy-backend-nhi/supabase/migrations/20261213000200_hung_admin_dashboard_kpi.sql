-- =====================================================================
-- P1-03 (Hưng, 13/12/2026): Admin Dashboard KPI theo số liệu thật + bộ lọc thời gian.
-- Chạy SAU 20261208000200_qc_checkout_coins_admin.sql. Chạy lại nhiều lần không lỗi.
-- Giữ nguyên tên và tham số admin_dashboard(p_from, p_to) nên giao diện cũ vẫn chạy.
--  - Doanh thu tính theo thời điểm thanh toán; đơn PAID_DEMO thiếu paid_at (ghi tay khi thử)
--    dùng created_at thay thế, để đơn đã thanh toán không bị rơi khỏi doanh thu.
--  - Kiểm tra khoảng thời gian: from < to, tối đa 366 ngày.
--  - Thêm: series (doanh thu, số đơn theo ngày giờ Việt Nam), previousRevenue (kỳ liền trước
--    cùng độ dài), avgOrderValue, paidOrders.
-- Server vẫn kiểm tra role admin (require_admin) -> buyer/seller nhận 403.
-- =====================================================================

create or replace function public.admin_dashboard(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_to timestamptz := coalesce(p_to, now());
  v_from timestamptz := coalesce(p_from, coalesce(p_to, now()) - interval '30 days');
  v_len interval;
  v_revenue bigint;
  v_paid int;
begin
  perform public.require_admin();
  if v_from >= v_to then
    perform public.api_error(400, 'INVALID_RANGE', 'Thời điểm bắt đầu phải trước thời điểm kết thúc.');
  end if;
  if v_to - v_from > interval '366 days' then
    perform public.api_error(400, 'INVALID_RANGE', 'Chỉ xem tối đa 366 ngày mỗi lần.');
  end if;
  v_len := v_to - v_from;

  select coalesce(sum(total), 0), count(*) into v_revenue, v_paid
    from public.orders
   where status = 'PAID_DEMO' and coalesce(paid_at, created_at) >= v_from and coalesce(paid_at, created_at) < v_to;

  return jsonb_build_object(
    'range', jsonb_build_object('from', v_from, 'to', v_to),
    'revenue', v_revenue,
    'paidOrders', v_paid,
    'avgOrderValue', case when v_paid > 0 then round(v_revenue::numeric / v_paid) else 0 end,
    'previousRevenue', (select coalesce(sum(total), 0) from public.orders
       where status = 'PAID_DEMO' and coalesce(paid_at, created_at) >= v_from - v_len and coalesce(paid_at, created_at) < v_from),
    'orders', (select jsonb_build_object(
        'total', count(*),
        'pending', count(*) filter (where status = 'PENDING'),
        'paid', count(*) filter (where status = 'PAID_DEMO'),
        'cancelled', count(*) filter (where status = 'CANCELLED'),
        'refunded', count(*) filter (where status = 'REFUNDED_DEMO'),
        'waitingPickup', count(*) filter (where status = 'PAID_DEMO' and fulfillment_status = 'WAITING_PICKUP'),
        'shipping', count(*) filter (where status = 'PAID_DEMO' and fulfillment_status = 'SHIPPING'),
        'delivered', count(*) filter (where status = 'PAID_DEMO' and fulfillment_status = 'DELIVERED'))
      from public.orders where created_at >= v_from and created_at < v_to),
    'customers', (select count(distinct user_id) from public.orders where created_at >= v_from and created_at < v_to),
    'users', (select jsonb_build_object('total', count(*), 'buyers', count(*) filter (where role = 'buyer'),
        'sellers', count(*) filter (where role = 'seller'), 'admins', count(*) filter (where role = 'admin')) from public.profiles),
    'bestSellers', coalesce((select jsonb_agg(x order by x.quantity desc, x.revenue desc) from (
        select i.product_id as "productId", max(i.product_name) as name, sum(i.quantity)::int as quantity, sum(i.line_total)::bigint as revenue
          from public.order_items i join public.orders o on o.id = i.order_id
         where o.status = 'PAID_DEMO' and coalesce(o.paid_at, o.created_at) >= v_from and coalesce(o.paid_at, o.created_at) < v_to
         group by i.product_id order by sum(i.quantity) desc, sum(i.line_total) desc limit 5) x), '[]'::jsonb),
    -- Mỗi ngày (giờ Việt Nam) trong khoảng: doanh thu đã thanh toán và số đơn tạo mới.
    'series', coalesce((select jsonb_agg(jsonb_build_object('date', d.day, 'revenue', coalesce(r.revenue, 0),
                                                            'orders', coalesce(c.orders, 0)) order by d.day)
        from generate_series((v_from at time zone 'Asia/Ho_Chi_Minh')::date,
                             ((v_to - interval '1 microsecond') at time zone 'Asia/Ho_Chi_Minh')::date,
                             interval '1 day') as d(day)
        left join (select (coalesce(paid_at, created_at) at time zone 'Asia/Ho_Chi_Minh')::date as day, sum(total)::bigint as revenue
                     from public.orders
                    where status = 'PAID_DEMO' and coalesce(paid_at, created_at) >= v_from and coalesce(paid_at, created_at) < v_to
                    group by 1) r on r.day = d.day::date
        left join (select (created_at at time zone 'Asia/Ho_Chi_Minh')::date as day, count(*)::int as orders
                     from public.orders where created_at >= v_from and created_at < v_to group by 1) c on c.day = d.day::date), '[]'::jsonb),
    'groups', (select jsonb_build_object('open', count(*) filter (where status = 'OPEN' and ends_at > now()),
        'full', count(*) filter (where status = 'FULL' and ends_at > now()),
        'completed', count(*) filter (where status = 'COMPLETED')) from public.buying_groups),
    'vouchers', (select jsonb_build_object('active', count(*) filter (where active and now() between starts_at and ends_at),
        'redemptions', (select count(*) from public.voucher_redemptions where status = 'USED')) from public.vouchers),
    'products', (select jsonb_build_object('published', count(*) filter (where status = 'published'),
        'outOfStock', count(*) filter (where status = 'published' and stock_available = 0)) from public.products),
    'serverNow', now()
  );
end $$;

revoke all on function public.admin_dashboard(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_dashboard(timestamptz, timestamptz) to authenticated;
