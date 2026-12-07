-- =====================================================================
-- WeBuy backend | QC backlog V2 (08/12/2026) | 14. Checkout server hoàn chỉnh:
-- phí vận chuyển, voucher, Ví Xu + ledger, điểm danh/game chống gian lận,
-- payment sandbox có chữ ký, trạng thái giao hàng và Admin Center.
--
-- Backlog: P0-06, P0-07, P0-08, P0-09, P0-10, P1-02, P1-03, P1-04 (BE22, BE24, BE25, BE26).
-- Thứ tự trừ tiền (chốt trong contract): tiền hàng -> voucher -> Xu -> + phí ship.
--   * Voucher tính trên tiền hàng (subtotal).
--   * Xu: 1 Xu = 100đ, tối đa 10% tiền hàng TRƯỚC voucher, tối thiểu 10 Xu, không vượt phần còn lại sau voucher.
--   * Phí ship tính theo khu vực và tiền hàng trước giảm giá; lưu snapshot vào đơn.
-- Chạy SAU 20261208000100. Chạy lại nhiều lần không lỗi.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- 0) Quyền admin phía server
-- ---------------------------------------------------------------------
create or replace function public.require_admin()
returns uuid
language plpgsql stable security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  if not public.is_admin() then
    perform public.api_error(403, 'ADMIN_ONLY', 'Chỉ quản trị viên mới dùng được chức năng này.');
  end if;
  return v_uid;
end $$;

-- ---------------------------------------------------------------------
-- 1) VẬN CHUYỂN (P0-08): bảng phí theo khu vực, snapshot vào đơn, trạng thái giao
-- ---------------------------------------------------------------------
create table if not exists public.shipping_zones (
  region_code text primary key check (region_code ~ '^[a-z]{2,4}$'),
  name text not null,
  base_fee int not null check (base_fee >= 0),
  free_threshold int check (free_threshold is null or free_threshold > 0),
  eta_days int not null default 3 check (eta_days between 1 and 14)
);
alter table public.shipping_zones enable row level security;
drop policy if exists shipping_zones_read on public.shipping_zones;
create policy shipping_zones_read on public.shipping_zones for select to anon, authenticated using (true);

insert into public.shipping_zones (region_code, name, base_fee, free_threshold, eta_days) values
  ('all', 'Toàn quốc (mặc định)', 32000, 499000, 5),
  ('hcm', 'TP.HCM', 18000, 299000, 2),
  ('hn', 'TP. Hà Nội', 18000, 299000, 2),
  ('dn', 'Đà Nẵng', 25000, 399000, 3),
  ('dna', 'Đồng Nai', 22000, 399000, 3),
  ('hp', 'Hải Phòng', 25000, 399000, 3),
  ('ct', 'Cần Thơ', 25000, 399000, 3),
  ('hue', 'TP. Huế', 25000, 399000, 3)
on conflict (region_code) do nothing;

-- Phí ship: khu vực không có trong bảng dùng mức 'all'. Đủ ngưỡng thì miễn phí.
create or replace function public.shipping_quote(p_region text, p_subtotal int)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'regionCode', coalesce(z.region_code, 'all'),
    'zone', z.name,
    'fee', case when coalesce(p_subtotal, 0) <= 0 then 0
                when z.free_threshold is not null and p_subtotal >= z.free_threshold then 0 else z.base_fee end,
    'baseFee', z.base_fee, 'freeThreshold', z.free_threshold, 'etaDays', z.eta_days)
  from public.shipping_zones z
  where z.region_code = coalesce((select region_code from public.shipping_zones where region_code = p_region), 'all')
$$;

create or replace function public.list_shipping_zones()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('regionCode', region_code, 'name', name, 'baseFee', base_fee,
    'freeThreshold', free_threshold, 'etaDays', eta_days) order by region_code = 'all' desc, name), '[]'::jsonb)
  from public.shipping_zones
$$;

alter table public.orders add column if not exists region_code text not null default 'all';
alter table public.orders add column if not exists shipping_fee int not null default 0 check (shipping_fee >= 0);
alter table public.orders add column if not exists voucher_code text;
alter table public.orders add column if not exists voucher_discount int not null default 0 check (voucher_discount >= 0);
alter table public.orders add column if not exists coin_used int not null default 0 check (coin_used >= 0);
alter table public.orders add column if not exists coin_discount int not null default 0 check (coin_discount >= 0);
alter table public.orders add column if not exists request_extras jsonb;
alter table public.orders add column if not exists fulfillment_status text not null default 'UNFULFILLED'
  check (fulfillment_status in ('UNFULFILLED', 'WAITING_PICKUP', 'SHIPPING', 'DELIVERED', 'RETURNED'));
alter table public.orders add column if not exists shipped_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;
create index if not exists orders_status_idx on public.orders (status, fulfillment_status, created_at desc);

-- ---------------------------------------------------------------------
-- 2) VOUCHER (P0-09)
-- ---------------------------------------------------------------------
create table if not exists public.vouchers (
  code text primary key check (code ~ '^[A-Z0-9_-]{3,30}$'),
  description text not null default '' check (char_length(description) <= 200),
  kind text not null check (kind in ('percent', 'fixed')),
  value int not null check (value > 0),
  max_discount int check (max_discount is null or max_discount > 0),
  min_order int not null default 0 check (min_order >= 0),
  audience text not null default 'all' check (audience in ('all', 'new_customer')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  usage_limit int check (usage_limit is null or usage_limit > 0),
  used_count int not null default 0 check (used_count >= 0),
  per_user_limit int not null default 1 check (per_user_limit between 1 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'percent' or value between 1 and 100),
  check (ends_at > starts_at),
  check (usage_limit is null or used_count <= usage_limit)
);
alter table public.vouchers enable row level security;
drop trigger if exists vouchers_touch on public.vouchers;
create trigger vouchers_touch before update on public.vouchers for each row execute function public.touch_updated_at();
drop policy if exists vouchers_admin_read on public.vouchers;
create policy vouchers_admin_read on public.vouchers for select to authenticated using ((select public.is_admin()));

create table if not exists public.voucher_redemptions (
  id bigint generated always as identity primary key,
  code text not null references public.vouchers (code),
  user_id uuid not null references public.profiles (id) on delete cascade,
  order_id text not null unique references public.orders (id) on delete cascade,
  discount int not null check (discount >= 0),
  status text not null default 'USED' check (status in ('USED', 'RELEASED')),
  created_at timestamptz not null default now(),
  released_at timestamptz
);
create index if not exists voucher_redemptions_user_idx on public.voucher_redemptions (code, user_id, status);
alter table public.voucher_redemptions enable row level security;
drop policy if exists voucher_redemptions_own on public.voucher_redemptions;
create policy voucher_redemptions_own on public.voucher_redemptions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Kiểm tra điều kiện voucher và tính tiền giảm. p_lock = true khóa dòng voucher (dùng trong đặt đơn).
drop function if exists public.voucher_discount_for(text, uuid, int, boolean);
create or replace function public.voucher_discount_for(p_code text, p_user uuid, p_subtotal int, p_lock boolean default false,
                                                       p_exclude_order text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v public.vouchers;
  v_discount int;
begin
  if v_code = '' then return null; end if;
  if p_lock then
    select * into v from public.vouchers where code = v_code for update;
  else
    select * into v from public.vouchers where code = v_code;
  end if;
  if v.code is null or not v.active then perform public.api_error(404, 'VOUCHER_NOT_FOUND', 'Mã giảm giá không tồn tại.'); end if;
  if now() < v.starts_at then perform public.api_error(409, 'VOUCHER_NOT_STARTED', 'Mã giảm giá chưa đến thời gian áp dụng.'); end if;
  if now() >= v.ends_at then perform public.api_error(409, 'VOUCHER_EXPIRED', 'Mã giảm giá đã hết hạn.'); end if;
  if p_subtotal < v.min_order then
    perform public.api_error(409, 'VOUCHER_MIN_ORDER', 'Đơn cần tối thiểu ' || to_char(v.min_order, 'FM999G999G999') || 'đ tiền hàng để dùng mã này.');
  end if;
  if v.usage_limit is not null and v.used_count >= v.usage_limit then
    perform public.api_error(409, 'VOUCHER_SOLD_OUT', 'Mã giảm giá đã hết lượt sử dụng.');
  end if;
  if p_user is not null and (select count(*) from public.voucher_redemptions
       where code = v.code and user_id = p_user and status = 'USED') >= v.per_user_limit then
    perform public.api_error(409, 'VOUCHER_ALREADY_USED', 'Bạn đã dùng hết lượt của mã này.');
  end if;
  if v.audience = 'new_customer' and p_user is not null and exists (
       select 1 from public.orders where user_id = p_user and status in ('PENDING', 'PAID_DEMO')
        and id is distinct from p_exclude_order) then
    perform public.api_error(409, 'VOUCHER_NEW_CUSTOMER_ONLY', 'Mã này chỉ dành cho khách hàng mới.');
  end if;
  v_discount := case when v.kind = 'percent' then floor(p_subtotal * v.value / 100.0)::int else v.value end;
  if v.max_discount is not null then v_discount := least(v_discount, v.max_discount); end if;
  v_discount := least(v_discount, p_subtotal);
  return jsonb_build_object('code', v.code, 'description', v.description, 'kind', v.kind, 'value', v.value,
    'maxDiscount', v.max_discount, 'minOrder', v.min_order, 'endsAt', v.ends_at, 'discount', v_discount);
end $$;

-- ---------------------------------------------------------------------
-- 3) VÍ XU & LEDGER (P1-02, P1-03)
-- ---------------------------------------------------------------------
alter table public.coin_ledger add column if not exists reason text not null default '' check (char_length(reason) <= 160);
alter table public.coin_ledger add column if not exists order_id text;
alter table public.coin_ledger add column if not exists balance_after bigint;

-- Ghi 1 bút toán Xu. Idempotent theo (user, event_ref): gọi lại trả kết quả cũ, không cộng/trừ lần 2.
-- Khóa dòng ví nên hai tab trừ cùng lúc không làm số dư âm.
create or replace function public.coin_apply(p_user uuid, p_event_ref text, p_delta bigint, p_reason text, p_order_id text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_balance bigint;
  v_existing public.coin_ledger;
begin
  insert into public.coin_wallets (user_id) values (p_user) on conflict (user_id) do nothing;
  select balance into v_balance from public.coin_wallets where user_id = p_user for update;
  select * into v_existing from public.coin_ledger where user_id = p_user and event_ref = p_event_ref;
  if v_existing.id is not null then
    return jsonb_build_object('applied', false, 'balance', v_balance, 'delta', v_existing.delta);
  end if;
  if v_balance + p_delta < 0 then
    perform public.api_error(409, 'INSUFFICIENT_COINS', 'Số dư Xu không đủ.');
  end if;
  update public.coin_wallets set balance = balance + p_delta, updated_at = now() where user_id = p_user
  returning balance into v_balance;
  insert into public.coin_ledger (user_id, event_ref, delta, reason, order_id, balance_after)
  values (p_user, p_event_ref, p_delta, left(coalesce(p_reason, ''), 160), p_order_id, v_balance);
  perform public.notify(p_user, 'coin:' || left(p_event_ref, 150), 'coin',
    case when p_delta > 0 then 'Bạn nhận ' || p_delta || ' Xu' else 'Bạn đã dùng ' || abs(p_delta) || ' Xu' end,
    left(coalesce(p_reason, ''), 400), 'profile.html');
  return jsonb_build_object('applied', true, 'balance', v_balance, 'delta', p_delta);
end $$;

create table if not exists public.coin_checkins (
  user_id uuid not null references public.profiles (id) on delete cascade,
  local_date date not null,
  streak_day int not null check (streak_day between 1 and 7),
  reward int not null check (reward > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, local_date)
);
alter table public.coin_checkins enable row level security;
drop policy if exists coin_checkins_own on public.coin_checkins;
create policy coin_checkins_own on public.coin_checkins for select to authenticated using (user_id = (select auth.uid()));

create table if not exists public.game_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  game text not null check (game in ('memory', 'catch')),
  local_date date not null,
  status text not null default 'STARTED' check (status in ('STARTED', 'FINISHED', 'EXPIRED')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  finished_at timestamptz,
  score int,
  reward int
);
create index if not exists game_sessions_daily_idx on public.game_sessions (user_id, game, local_date);
alter table public.game_sessions enable row level security;
drop policy if exists game_sessions_own on public.game_sessions;
create policy game_sessions_own on public.game_sessions for select to authenticated using (user_id = (select auth.uid()));

-- Ngày theo giờ Việt Nam lấy từ server, không tin đồng hồ máy người dùng.
create or replace function public.vn_today()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Ho_Chi_Minh')::date
$$;

-- Thưởng chuỗi 7 ngày: 10,10,15,20,20,25,40 = 140 Xu. Bỏ một ngày thì quay về ngày 1.
create or replace function public.checkin_reward(p_day int)
returns int language sql immutable set search_path = '' as $$
  select (array[10, 10, 15, 20, 20, 25, 40])[p_day]
$$;

create or replace function public.coin_checkin_state(p_user uuid)
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  with today as (select public.vn_today() as d),
  last as (select c.* from public.coin_checkins c where c.user_id = p_user order by local_date desc limit 1)
  select jsonb_build_object(
    'today', (select d from today),
    'claimedToday', exists (select 1 from last, today where last.local_date = today.d),
    'streakDay', coalesce((select case when last.local_date >= today.d - 1 then last.streak_day else 0 end from last, today), 0),
    'nextDay', coalesce((select case when last.local_date = today.d then last.streak_day % 7 + 1
                                     when last.local_date = today.d - 1 then last.streak_day % 7 + 1 else 1 end from last, today), 1),
    'rewards', jsonb_build_array(10, 10, 15, 20, 20, 25, 40)
  )
$$;

create or replace function public.get_my_wallet(p_limit int default 30)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_uid uuid := public.require_user();
begin
  insert into public.coin_wallets (user_id) values (v_uid) on conflict (user_id) do nothing;
  return jsonb_build_object(
    'balance', (select balance from public.coin_wallets where user_id = v_uid),
    'coinValue', 100,
    'ledger', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'event', l.event_ref, 'delta', l.delta,
                 'reason', l.reason, 'orderId', l.order_id, 'balanceAfter', l.balance_after, 'createdAt', l.created_at)
                 order by l.created_at desc, l.id desc)
               from (select * from public.coin_ledger where user_id = v_uid order by created_at desc, id desc
                      limit least(greatest(coalesce(p_limit, 30), 1), 100)) l), '[]'::jsonb),
    'ledgerTotal', (select coalesce(sum(delta), 0) from public.coin_ledger where user_id = v_uid),
    'checkin', public.coin_checkin_state(v_uid),
    'gamesToday', (select coalesce(jsonb_object_agg(game, n), '{}'::jsonb) from (
        select game, count(*) as n from public.game_sessions where user_id = v_uid and local_date = public.vn_today()
         group by game) x),
    'serverNow', now()
  );
end $$;

-- Điểm danh: PK (user, ngày VN) bảo đảm 20 request song song chỉ 1 request nhận Xu.
create or replace function public.claim_daily_checkin()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_today date := public.vn_today();
  v_prev public.coin_checkins;
  v_day int;
  v_reward int;
  v_inserted boolean;
begin
  perform public.enforce_rate_limit('claim_checkin', 20, 60);
  select * into v_prev from public.coin_checkins where user_id = v_uid and local_date = v_today - 1;
  v_day := case when v_prev.user_id is not null then v_prev.streak_day % 7 + 1 else 1 end;
  v_reward := public.checkin_reward(v_day);
  insert into public.coin_checkins (user_id, local_date, streak_day, reward)
  values (v_uid, v_today, v_day, v_reward)
  on conflict (user_id, local_date) do nothing;
  get diagnostics v_inserted = row_count;
  if not v_inserted then
    perform public.api_error(409, 'ALREADY_CLAIMED', 'Hôm nay bạn đã điểm danh rồi. Quay lại vào ngày mai nhé!');
  end if;
  perform public.coin_apply(v_uid, 'checkin:' || v_today, v_reward, 'Điểm danh ngày ' || v_day || '/7');
  return public.get_my_wallet(10) || jsonb_build_object('claimed', v_reward, 'streakDay', v_day);
end $$;

-- Game: server cấp phiên có hạn 5 phút, tối đa 3 lượt/game/ngày. Thưởng do server giới hạn 5–30 Xu.
-- Giới hạn đã biết: server chưa phát lại gameplay nên vẫn tin điểm client trong khoảng cho phép.
create or replace function public.start_game_session(p_game text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_today date := public.vn_today();
  v_session public.game_sessions;
begin
  if p_game not in ('memory', 'catch') then perform public.api_error(400, 'INVALID_GAME', 'Trò chơi không hợp lệ.'); end if;
  perform public.enforce_rate_limit('start_game', 10, 60);
  perform pg_advisory_xact_lock(hashtextextended('game:' || v_uid::text || ':' || p_game, 0));
  if (select count(*) from public.game_sessions where user_id = v_uid and game = p_game and local_date = v_today) >= 3 then
    perform public.api_error(409, 'NO_PLAYS_LEFT', 'Bạn đã dùng hết 3 lượt chơi hôm nay.');
  end if;
  insert into public.game_sessions (user_id, game, local_date, expires_at)
  values (v_uid, p_game, v_today, now() + interval '5 minutes') returning * into v_session;
  return jsonb_build_object('sessionId', v_session.id, 'game', p_game, 'expiresAt', v_session.expires_at,
    'playsLeft', 3 - (select count(*) from public.game_sessions where user_id = v_uid and game = p_game and local_date = v_today));
end $$;

create or replace function public.finish_game_session(p_session_id uuid, p_score int)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_session public.game_sessions;
  v_max int;
  v_reward int;
begin
  select * into v_session from public.game_sessions where id = p_session_id and user_id = v_uid for update;
  if v_session.id is null then perform public.api_error(404, 'SESSION_NOT_FOUND', 'Không tìm thấy lượt chơi.'); end if;
  if v_session.status = 'FINISHED' then
    return jsonb_build_object('reward', v_session.reward, 'score', v_session.score, 'replayed', true);
  end if;
  if v_session.status <> 'STARTED' or now() > v_session.expires_at then
    update public.game_sessions set status = 'EXPIRED' where id = v_session.id and status = 'STARTED';
    perform public.api_error(409, 'SESSION_EXPIRED', 'Lượt chơi đã hết hạn.');
  end if;
  if now() < v_session.started_at + interval '5 seconds' then
    perform public.api_error(400, 'TOO_FAST', 'Lượt chơi kết thúc quá nhanh, không hợp lệ.');
  end if;
  v_max := case v_session.game when 'memory' then 8 else 30 end;
  if p_score is null or p_score < 0 or p_score > v_max then
    perform public.api_error(400, 'INVALID_SCORE', 'Điểm không hợp lệ.');
  end if;
  v_reward := greatest(5, least(30, 5 + floor(25.0 * p_score / v_max)::int));
  update public.game_sessions set status = 'FINISHED', finished_at = now(), score = p_score, reward = v_reward
   where id = v_session.id;
  perform public.coin_apply(v_uid, 'game:' || v_session.id, v_reward, 'Thưởng mini game');
  return jsonb_build_object('reward', v_reward, 'score', p_score, 'replayed', false,
    'balance', (select balance from public.coin_wallets where user_id = v_uid));
end $$;

-- ---------------------------------------------------------------------
-- 4) CHECKOUT SERVER (P0-06): tính lại mọi khoản từ DB. Client chỉ gửi ID dòng giỏ,
--    thông tin nhận hàng, mã voucher và số Xu muốn dùng. Không nhận total từ client.
-- ---------------------------------------------------------------------
drop function if exists public.checkout_pricing(uuid, int, text, text, int, boolean);
create or replace function public.checkout_pricing(p_user uuid, p_subtotal int, p_region text, p_voucher text, p_coins int, p_lock boolean,
                                                   p_order_id text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ship jsonb := public.shipping_quote(p_region, p_subtotal);
  v_voucher jsonb;
  v_voucher_discount int := 0;
  v_balance bigint := 0;
  v_coin_cap int;
  v_coins int := greatest(coalesce(p_coins, 0), 0);
begin
  if nullif(btrim(coalesce(p_voucher, '')), '') is not null then
    v_voucher := public.voucher_discount_for(p_voucher, p_user, p_subtotal, p_lock, p_order_id);
    v_voucher_discount := (v_voucher ->> 'discount')::int;
  end if;
  select balance into v_balance from public.coin_wallets where user_id = p_user;
  v_balance := coalesce(v_balance, 0);
  -- 10% tiền hàng trước voucher, đổi ra Xu (1 Xu = 100đ), không vượt phần còn phải trả sau voucher
  v_coin_cap := least(floor(p_subtotal * 0.10 / 100)::int, floor((p_subtotal - v_voucher_discount) / 100.0)::int, v_balance::int);
  if v_coins > 0 then
    if v_coins < 10 then perform public.api_error(400, 'COINS_BELOW_MIN', 'Cần dùng tối thiểu 10 Xu.'); end if;
    v_coins := least(v_coins, v_coin_cap);
    if v_coins < 10 then perform public.api_error(409, 'COINS_NOT_APPLICABLE', 'Đơn này chưa đủ điều kiện dùng tối thiểu 10 Xu.'); end if;
  end if;
  return jsonb_build_object(
    'subtotal', p_subtotal,
    'shipping', v_ship,
    'shippingFee', (v_ship ->> 'fee')::int,
    'voucher', v_voucher,
    'voucherDiscount', v_voucher_discount,
    'coinBalance', v_balance,
    'coinCap', greatest(v_coin_cap, 0),
    'coinUsed', v_coins,
    'coinDiscount', v_coins * 100,
    'total', p_subtotal - v_voucher_discount - v_coins * 100 + (v_ship ->> 'fee')::int
  );
end $$;

-- Xem trước tổng tiền cho UI (không ghi gì). Lỗi voucher trả trong 'voucherError' để UI hiển thị.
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

drop function if exists public.place_order(uuid[], jsonb, uuid);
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
  v_expires timestamptz := now() + interval '15 minutes';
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
  if (select count(*) from public.cart_items where cart_id = v_cart and id = any (v_item_ids))
     <> cardinality(v_item_ids) then
    perform public.api_error(400, 'INVALID_CART_ITEMS', 'Có sản phẩm không nằm trong giỏ hàng của bạn.');
  end if;

  perform g.id from public.buying_groups g where g.id in (
    select public.buying_group_id(ci.group_ref) from public.cart_items ci
     where ci.cart_id = v_cart and ci.id = any (v_item_ids) and ci.kind = 'group'
  ) order by g.id for update;
  perform public.release_expired_holds();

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
      update public.group_reservations set status = 'ORDERED', order_id = v_order_id, closed_at = clock_timestamp()
       where id = v_slot.id;
      update public.buying_groups g set status = 'COMPLETED', closed_at = clock_timestamp()
       where g.id = v_slot.group_id and g.capacity = (
         select count(*) from public.group_reservations where group_id = g.id and status = 'ORDERED'
       );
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

  update public.orders set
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


-- ---------------------------------------------------------------------
-- 5) PAYMENT SANDBOX (P0-07)
--    Trình duyệt chỉ TẠO yêu cầu thanh toán. Trạng thái "đã trả" chỉ được ghi khi cổng thanh toán
--    gọi callback có chữ ký HMAC-SHA256 hợp lệ (Edge Function giữ secret, gọi bằng service_role).
--    Return URL chỉ hiển thị kết quả, không tự xác nhận đã trả.
-- ---------------------------------------------------------------------
create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null default 'webuy_sandbox' check (provider in ('webuy_sandbox')),
  amount int not null check (amount >= 0),
  status text not null default 'PENDING' check (status in ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED')),
  failure_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index if not exists payment_transactions_one_pending on public.payment_transactions (order_id) where status = 'PENDING';
alter table public.payment_transactions enable row level security;
drop trigger if exists payment_transactions_touch on public.payment_transactions;
create trigger payment_transactions_touch before update on public.payment_transactions
  for each row execute function public.touch_updated_at();
drop policy if exists payment_transactions_own on public.payment_transactions;
create policy payment_transactions_own on public.payment_transactions for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

-- Chống replay: mỗi event_id của cổng chỉ xử lý 1 lần
create table if not exists public.payment_webhook_events (
  provider text not null,
  event_id text not null check (char_length(event_id) between 8 and 120),
  payment_id uuid,
  payload jsonb not null default '{}'::jsonb,
  result text not null default '',
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);
alter table public.payment_webhook_events enable row level security; -- không policy: chỉ server đọc

-- Secret ký callback. KHÔNG có policy và không grant: trình duyệt không đọc được.
-- Đặt secret trên staging (SQL Editor, không commit):  insert into public.payment_provider_secrets values ('webuy_sandbox', '<secret>')
create table if not exists public.payment_provider_secrets (
  provider text primary key,
  secret text not null check (char_length(secret) >= 32)
);
alter table public.payment_provider_secrets enable row level security;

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
  if v_order.status <> 'PENDING' then return false; end if;
  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'CONSUMED');
  end loop;
  update public.orders set status = 'PAID_DEMO', paid_at = now() where id = p_order_id;
  return true;
end $$;

create or replace function public.create_payment(p_order_id text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order public.orders;
  v_tx public.payment_transactions;
begin
  perform public.enforce_rate_limit('create_payment', 10, 60);
  perform public.release_expired_holds();
  select * into v_order from public.orders where id = p_order_id and user_id = v_uid for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if v_order.status <> 'PENDING' then
    perform public.api_error(409, 'ORDER_NOT_PAYABLE', 'Đơn ở trạng thái ' || v_order.status || ' nên không thể thanh toán.');
  end if;
  select * into v_tx from public.payment_transactions where order_id = p_order_id and status = 'PENDING';
  if v_tx.id is null then
    insert into public.payment_transactions (order_id, user_id, amount) values (p_order_id, v_uid, v_order.total)
    returning * into v_tx;
  end if;
  return jsonb_build_object('paymentId', v_tx.id, 'orderId', p_order_id, 'provider', v_tx.provider,
    'amount', v_tx.amount, 'status', v_tx.status, 'expiresAt', v_order.payment_expires_at,
    'redirectUrl', 'payment-sandbox.html?payment=' || v_tx.id);
end $$;

-- Gọi bởi Edge Function (service_role) sau khi cổng sandbox trả kết quả.
-- Chữ ký = hex(HMAC-SHA256(secret, event_id|payment_id|amount|status)).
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
  if p_signature is null or lower(p_signature) <> v_expected then
    perform public.api_error(401, 'INVALID_SIGNATURE', 'Chữ ký callback không hợp lệ.');
  end if;
  if p_status not in ('SUCCEEDED', 'FAILED', 'CANCELLED') then
    perform public.api_error(400, 'INVALID_PAYMENT_STATUS', 'Trạng thái thanh toán không hợp lệ.');
  end if;

  insert into public.payment_webhook_events (provider, event_id, payment_id, payload)
  values (p_provider, p_event_id, p_payment_id, jsonb_build_object('amount', p_amount, 'status', p_status))
  on conflict (provider, event_id) do nothing;
  get diagnostics v_inserted = row_count;
  select * into v_tx from public.payment_transactions where id = p_payment_id and provider = p_provider for update;
  if v_inserted = 0 then
    return jsonb_build_object('replayed', true, 'paymentStatus', v_tx.status);
  end if;
  if v_tx.id is null then perform public.api_error(404, 'PAYMENT_NOT_FOUND', 'Không tìm thấy giao dịch.'); end if;
  if v_tx.status <> 'PENDING' then
    update public.payment_webhook_events set result = 'IGNORED_' || v_tx.status where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('replayed', false, 'paymentStatus', v_tx.status, 'ignored', true);
  end if;
  if p_amount <> v_tx.amount then
    update public.payment_transactions set status = 'FAILED', failure_reason = 'AMOUNT_MISMATCH', completed_at = now() where id = v_tx.id;
    update public.payment_webhook_events set result = 'AMOUNT_MISMATCH' where provider = p_provider and event_id = p_event_id;
    return jsonb_build_object('paymentStatus', 'FAILED', 'error', 'AMOUNT_MISMATCH');
  end if;
  if p_status = 'SUCCEEDED' then
    if public.mark_order_paid(v_tx.order_id) then
      update public.payment_transactions set status = 'SUCCEEDED', completed_at = now() where id = v_tx.id;
    else
      update public.payment_transactions set status = 'FAILED', failure_reason = 'ORDER_NOT_PAYABLE_REFUND_REQUIRED', completed_at = now() where id = v_tx.id;
    end if;
  else
    update public.payment_transactions set status = p_status, failure_reason = 'GATEWAY_' || p_status, completed_at = now() where id = v_tx.id;
  end if;
  update public.payment_webhook_events set result = 'OK' where provider = p_provider and event_id = p_event_id;
  return jsonb_build_object('replayed', false, 'paymentStatus', (select status from public.payment_transactions where id = v_tx.id),
    'orderStatus', (select status from public.orders where id = v_tx.order_id));
end $$;

-- Trang return chỉ ĐỌC trạng thái giao dịch, không ghi.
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
  return jsonb_build_object('paymentId', v_tx.id, 'orderId', v_tx.order_id, 'amount', v_tx.amount, 'provider', v_tx.provider,
    'status', v_tx.status, 'failureReason', v_tx.failure_reason, 'completedAt', v_tx.completed_at,
    'orderStatus', (select status from public.orders where id = v_tx.order_id));
end $$;
-- order_json bổ sung phí ship, voucher, Xu, trạng thái giao hàng (giữ trường cũ)
create or replace function public.order_json(p_order_id text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', o.id,
    'status', o.status,
    'subtotal', o.subtotal,
    'discount', o.discount,
    'shippingFee', o.shipping_fee,
    'voucherCode', o.voucher_code,
    'voucherDiscount', o.voucher_discount,
    'coinUsed', o.coin_used,
    'coinDiscount', o.coin_discount,
    'total', o.total,
    'shipping', o.shipping,
    'regionCode', o.region_code,
    'fulfillmentStatus', o.fulfillment_status,
    'shippedAt', o.shipped_at,
    'deliveredAt', o.delivered_at,
    'createdAt', o.created_at,
    'paymentExpiresAt', o.payment_expires_at,
    'paidAt', o.paid_at,
    'cancelledAt', o.cancelled_at,
    'refundedAt', o.refunded_at,
    'cancelReason', o.cancel_reason,
    'payment', (select jsonb_build_object('id', t.id, 'provider', t.provider, 'status', t.status, 'amount', t.amount)
                  from public.payment_transactions t where t.order_id = o.id order by t.created_at desc limit 1),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'productId', i.product_id, 'name', i.product_name, 'image', i.product_image,
                'kind', i.kind, 'groupId', i.group_ref, 'quantity', i.quantity,
                'unitPrice', i.unit_price, 'retailPrice', i.retail_price_snapshot,
                'groupPrice', i.group_price_snapshot, 'lineTotal', i.line_total) order by i.id)
              from public.order_items i where i.order_id = o.id), '[]'::jsonb)
  )
  from public.orders o where o.id = p_order_id
$$;

-- ---------------------------------------------------------------------
-- 6) Đổi trạng thái đơn -> đồng bộ giao hàng; hủy/hoàn -> hoàn Xu và trả lượt voucher (idempotent)
-- ---------------------------------------------------------------------
create or replace function public.orders_fulfillment_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'PAID_DEMO' and new.fulfillment_status = 'UNFULFILLED' then
      new.fulfillment_status := 'WAITING_PICKUP';
    elsif new.status = 'REFUNDED_DEMO' and new.fulfillment_status in ('SHIPPING', 'DELIVERED') then
      new.fulfillment_status := 'RETURNED';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists orders_fulfillment_sync on public.orders;
create trigger orders_fulfillment_sync before update of status on public.orders
  for each row execute function public.orders_fulfillment_sync();

create or replace function public.orders_release_benefits()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare v_redemption public.voucher_redemptions;
begin
  if new.status = old.status or new.status not in ('CANCELLED', 'REFUNDED_DEMO') then return new; end if;
  -- Hoàn đúng số Xu đã trừ cho đơn. event_ref cố định nên gọi lại không hoàn lần 2.
  if new.coin_used > 0 and exists (select 1 from public.coin_ledger
       where user_id = new.user_id and event_ref = 'order-debit:' || new.id) then
    perform public.coin_apply(new.user_id, 'order-refund:' || new.id, new.coin_used,
      'Hoàn Xu do đơn ' || new.id || case when new.status = 'CANCELLED' then ' bị hủy' else ' được hoàn tiền' end, new.id);
  end if;
  select * into v_redemption from public.voucher_redemptions where order_id = new.id and status = 'USED' for update;
  if v_redemption.id is not null then
    update public.voucher_redemptions set status = 'RELEASED', released_at = now() where id = v_redemption.id;
    update public.vouchers set used_count = greatest(used_count - 1, 0) where code = v_redemption.code;
  end if;
  return new;
end $$;
drop trigger if exists orders_release_benefits on public.orders;
create trigger orders_release_benefits after update of status on public.orders
  for each row execute function public.orders_release_benefits();

-- Người bán (mọi sản phẩm trong đơn thuộc cửa hàng của mình) hoặc admin chuyển trạng thái giao.
create or replace function public.update_order_fulfillment(p_order_id text, p_status text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_order public.orders;
  v_store uuid := public.my_store_id();
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if v_order.id is null then perform public.api_error(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.'); end if;
  if not public.is_admin() and (v_store is null or exists (
       select 1 from public.order_items i join public.products p on p.id = i.product_id
        where i.order_id = p_order_id and p.store_id <> v_store)) then
    perform public.api_error(403, 'NOT_ORDER_SELLER', 'Bạn không quản lý đơn hàng này.');
  end if;
  if v_order.status <> 'PAID_DEMO' then
    perform public.api_error(409, 'ORDER_NOT_PAID', 'Chỉ đơn đã thanh toán mới chuyển trạng thái giao hàng.');
  end if;
  if v_order.fulfillment_status = p_status then return public.order_json(p_order_id); end if;
  if not ((v_order.fulfillment_status = 'WAITING_PICKUP' and p_status = 'SHIPPING')
       or (v_order.fulfillment_status = 'SHIPPING' and p_status = 'DELIVERED')) then
    perform public.api_error(409, 'INVALID_FULFILLMENT_CHANGE',
      'Không thể chuyển giao hàng từ ' || v_order.fulfillment_status || ' sang ' || coalesce(p_status, '?') || '.');
  end if;
  update public.orders set fulfillment_status = p_status,
         shipped_at = case when p_status = 'SHIPPING' then now() else shipped_at end,
         delivered_at = case when p_status = 'DELIVERED' then now() else delivered_at end
   where id = p_order_id;
  perform public.notify(v_order.user_id, 'order:' || p_order_id || ':ship:' || p_status, 'order',
    case p_status when 'SHIPPING' then 'Đơn ' || p_order_id || ' đang được giao' else 'Đơn ' || p_order_id || ' đã giao thành công' end,
    '', 'profile.html');
  return public.order_json(p_order_id);
end $$;

create or replace function public.seller_list_orders(p_limit int default 30)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_store uuid := public.require_seller();
begin
  return coalesce((
    select jsonb_agg(public.order_json(o.id) || jsonb_build_object('buyer', o.shipping ->> 'name') order by o.created_at desc)
      from (select distinct o.id, o.created_at, o.shipping from public.orders o
              join public.order_items i on i.order_id = o.id join public.products p on p.id = i.product_id
             where p.store_id = v_store order by o.created_at desc
             limit least(greatest(coalesce(p_limit, 30), 1), 100)) o), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 7) ADMIN CENTER (P0-10): mọi RPC kiểm tra role admin trên server. Số liệu lấy từ query thật.
-- ---------------------------------------------------------------------
create or replace function public.admin_dashboard(p_from timestamptz default null, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_from timestamptz := coalesce(p_from, now() - interval '30 days');
  v_to timestamptz := coalesce(p_to, now());
begin
  perform public.require_admin();
  return jsonb_build_object(
    'range', jsonb_build_object('from', v_from, 'to', v_to),
    'revenue', (select coalesce(sum(total), 0) from public.orders where status = 'PAID_DEMO' and paid_at between v_from and v_to),
    'orders', (select jsonb_build_object(
        'total', count(*),
        'pending', count(*) filter (where status = 'PENDING'),
        'paid', count(*) filter (where status = 'PAID_DEMO'),
        'cancelled', count(*) filter (where status = 'CANCELLED'),
        'refunded', count(*) filter (where status = 'REFUNDED_DEMO'),
        'waitingPickup', count(*) filter (where status = 'PAID_DEMO' and fulfillment_status = 'WAITING_PICKUP'),
        'shipping', count(*) filter (where status = 'PAID_DEMO' and fulfillment_status = 'SHIPPING'),
        'delivered', count(*) filter (where fulfillment_status = 'DELIVERED'))
      from public.orders where created_at between v_from and v_to),
    'customers', (select count(distinct user_id) from public.orders where created_at between v_from and v_to),
    'users', (select jsonb_build_object('total', count(*), 'buyers', count(*) filter (where role = 'buyer'),
        'sellers', count(*) filter (where role = 'seller'), 'admins', count(*) filter (where role = 'admin')) from public.profiles),
    'bestSellers', coalesce((select jsonb_agg(x order by x.quantity desc, x.revenue desc) from (
        select i.product_id as "productId", max(i.product_name) as name, sum(i.quantity)::int as quantity, sum(i.line_total)::bigint as revenue
          from public.order_items i join public.orders o on o.id = i.order_id
         where o.status = 'PAID_DEMO' and o.paid_at between v_from and v_to
         group by i.product_id order by sum(i.quantity) desc limit 5) x), '[]'::jsonb),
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

create or replace function public.admin_list_orders(p_status text default null, p_fulfillment text default null, p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'total', (select count(*) from public.orders o where (p_status is null or o.status::text = p_status)
                and (p_fulfillment is null or o.fulfillment_status = p_fulfillment)),
    'items', coalesce((select jsonb_agg(public.order_json(o.id) || jsonb_build_object('userId', o.user_id) order by o.created_at desc)
      from (select id, user_id, created_at from public.orders o where (p_status is null or o.status::text = p_status)
              and (p_fulfillment is null or o.fulfillment_status = p_fulfillment)
             order by created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200) offset greatest(coalesce(p_offset, 0), 0)) o), '[]'::jsonb));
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
  for v_hold in select id from public.stock_holds where order_id = p_order_id and status = 'HELD' loop
    perform public.close_hold(v_hold.id, 'RELEASED');
  end loop;
  update public.orders set status = 'CANCELLED', cancelled_at = now(),
         cancel_reason = left(coalesce(nullif(btrim(p_reason), ''), 'Quản trị viên hủy'), 200)
   where id = p_order_id;
  return public.order_json(p_order_id);
end $$;

create or replace function public.admin_list_users(p_q text default null, p_role text default null, p_limit int default 50)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(x order by x."createdAt" desc) from (
    select p.id, u.email, p.full_name as name, p.phone, p.role, p.created_at as "createdAt",
           (select s.name from public.stores s where s.owner_id = p.id) as "storeName",
           (select count(*) from public.orders o where o.user_id = p.id) as "orderCount",
           (select balance from public.coin_wallets w where w.user_id = p.id) as coins
      from public.profiles p join auth.users u on u.id = p.id
     where (p_role is null or p.role::text = p_role)
       and (v_q is null or public.f_unaccent(p.full_name) like '%' || public.f_unaccent(v_q) || '%' or u.email ilike '%' || v_q || '%')
     order by p.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) x), '[]'::jsonb);
end $$;

create or replace function public.admin_set_user_role(p_user_id uuid, p_role public.app_role)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_admin uuid := public.require_admin();
begin
  if p_user_id = v_admin and p_role <> 'admin' then
    perform public.api_error(409, 'CANNOT_DEMOTE_SELF', 'Không thể tự hạ quyền admin của chính mình.');
  end if;
  update public.profiles set role = p_role where id = p_user_id;
  if not found then perform public.api_error(404, 'USER_NOT_FOUND', 'Không tìm thấy người dùng.'); end if;
  return jsonb_build_object('id', p_user_id, 'role', p_role);
end $$;

create or replace function public.admin_list_products(p_q text default null, p_status public.product_status default null, p_limit int default 100)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare v_q text := nullif(btrim(coalesce(p_q, '')), '');
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(public.product_json(p) order by p.updated_at desc) from (
    select * from public.products p where (p_status is null or p.status = p_status)
       and (v_q is null or public.f_unaccent(p.name) like '%' || public.f_unaccent(v_q) || '%' or p.id = v_q)
     order by p.updated_at desc limit least(greatest(coalesce(p_limit, 100), 1), 300)) p), '[]'::jsonb);
end $$;

create or replace function public.admin_update_product(p_id text, p_status public.product_status default null,
  p_retail_price int default null, p_group_price int default null, p_stock int default null, p_category text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_row public.products;
begin
  perform public.require_admin();
  select * into v_row from public.products where id = p_id for update;
  if v_row.id is null then perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.'); end if;
  if coalesce(p_group_price, v_row.group_price) > coalesce(p_retail_price, v_row.retail_price) then
    perform public.api_error(400, 'INVALID_PRICE', 'Giá mua chung phải nhỏ hơn hoặc bằng giá lẻ.');
  end if;
  if p_category is not null and not exists (select 1 from public.categories where id = p_category) then
    perform public.api_error(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.');
  end if;
  update public.products set
    status = coalesce(p_status, status),
    retail_price = coalesce(p_retail_price, retail_price),
    group_price = coalesce(p_group_price, group_price),
    stock_available = coalesce(p_stock, stock_available),
    category_id = coalesce(p_category, category_id),
    published_at = case when coalesce(p_status, status) = 'published' then coalesce(published_at, now()) else published_at end
  where id = p_id returning * into v_row;
  return public.product_json(v_row);
end $$;

create or replace function public.admin_save_category(p_id text, p_name text, p_sort_order int default 0)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_id !~ '^[a-z0-9-]{2,40}$' then perform public.api_error(400, 'INVALID_CATEGORY_ID', 'Mã danh mục chỉ gồm a-z, 0-9, dấu gạch (2–40 ký tự).'); end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then perform public.api_error(400, 'INVALID_NAME', 'Tên danh mục 2–60 ký tự.'); end if;
  insert into public.categories (id, name, sort_order) values (p_id, btrim(p_name), coalesce(p_sort_order, 0))
  on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;
  return public.list_categories();
end $$;

create or replace function public.admin_delete_category(p_id text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if exists (select 1 from public.products where category_id = p_id) then
    perform public.api_error(409, 'CATEGORY_IN_USE', 'Danh mục còn sản phẩm, hãy chuyển sản phẩm trước.');
  end if;
  delete from public.categories where id = p_id;
  return public.list_categories();
end $$;

create or replace function public.voucher_json(v public.vouchers)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('code', v.code, 'description', v.description, 'kind', v.kind, 'value', v.value,
    'maxDiscount', v.max_discount, 'minOrder', v.min_order, 'audience', v.audience, 'startsAt', v.starts_at,
    'endsAt', v.ends_at, 'usageLimit', v.usage_limit, 'usedCount', v.used_count, 'perUserLimit', v.per_user_limit,
    'active', v.active)
$$;

create or replace function public.admin_list_vouchers()
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(public.voucher_json(v) order by v.created_at desc) from public.vouchers v), '[]'::jsonb);
end $$;

create or replace function public.admin_save_voucher(p_voucher jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_voucher ->> 'code', '')));
  v_row public.vouchers;
begin
  perform public.require_admin();
  if v_code !~ '^[A-Z0-9_-]{3,30}$' then perform public.api_error(400, 'INVALID_VOUCHER_CODE', 'Mã 3–30 ký tự A-Z, 0-9, _ hoặc -.'); end if;
  begin
    insert into public.vouchers (code, description, kind, value, max_discount, min_order, audience, starts_at, ends_at,
                                 usage_limit, per_user_limit, active)
    values (v_code, left(coalesce(p_voucher ->> 'description', ''), 200), p_voucher ->> 'kind', (p_voucher ->> 'value')::int,
            nullif(p_voucher ->> 'maxDiscount', '')::int, coalesce(nullif(p_voucher ->> 'minOrder', '')::int, 0),
            coalesce(nullif(p_voucher ->> 'audience', ''), 'all'), coalesce(nullif(p_voucher ->> 'startsAt', '')::timestamptz, now()),
            (p_voucher ->> 'endsAt')::timestamptz, nullif(p_voucher ->> 'usageLimit', '')::int,
            coalesce(nullif(p_voucher ->> 'perUserLimit', '')::int, 1), coalesce((p_voucher ->> 'active')::boolean, true))
    on conflict (code) do update set description = excluded.description, kind = excluded.kind, value = excluded.value,
      max_discount = excluded.max_discount, min_order = excluded.min_order, audience = excluded.audience,
      starts_at = excluded.starts_at, ends_at = excluded.ends_at, usage_limit = excluded.usage_limit,
      per_user_limit = excluded.per_user_limit, active = excluded.active
    returning * into v_row;
  exception when check_violation or not_null_violation or invalid_text_representation or datetime_field_overflow
                 or invalid_datetime_format then
    perform public.api_error(400, 'INVALID_VOUCHER', 'Thông tin voucher không hợp lệ (loại, giá trị, thời hạn, giới hạn lượt).');
  end;
  return public.voucher_json(v_row);
end $$;

create or replace function public.admin_list_groups(p_status text default null, p_limit int default 50)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(public.buying_group_snapshot(g, statement_timestamp())
      || jsonb_build_object('productName', p.name, 'creatorId', g.creator_id) order by g.created_at desc)
    from (select * from public.buying_groups where p_status is null or status = p_status
           order by created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) g
    join public.products p on p.id = g.product_id), '[]'::jsonb);
end $$;

create or replace function public.admin_list_reviews(p_status text default null, p_limit int default 50)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'productId', r.product_id, 'productName', p.name,
      'rating', r.rating, 'content', r.content, 'status', r.status, 'orderId', r.order_id, 'createdAt', r.created_at)
      order by r.created_at desc)
    from (select * from public.product_reviews where p_status is null or status = p_status
           order by created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) r
    join public.products p on p.id = r.product_id), '[]'::jsonb);
end $$;

create or replace function public.admin_set_review_status(p_review_id bigint, p_status text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.require_admin();
  if p_status not in ('visible', 'hidden') then perform public.api_error(400, 'INVALID_STATUS', 'Trạng thái không hợp lệ.'); end if;
  update public.product_reviews set status = p_status where id = p_review_id;
  if not found then perform public.api_error(404, 'REVIEW_NOT_FOUND', 'Không tìm thấy đánh giá.'); end if;
  return jsonb_build_object('id', p_review_id, 'status', p_status);
end $$;

-- ---------------------------------------------------------------------
-- 8) QUYỀN TRUY CẬP cho mọi bảng/hàm mới (giống 0900: bảng chỉ đọc qua RLS, ghi qua RPC)
-- ---------------------------------------------------------------------
revoke all on table public.product_reviews, public.wishlist_items, public.shipping_zones, public.vouchers,
  public.voucher_redemptions, public.coin_checkins, public.game_sessions, public.payment_transactions,
  public.payment_webhook_events, public.payment_provider_secrets
from public, anon, authenticated;
grant select on public.product_reviews, public.shipping_zones to anon, authenticated;
grant select on public.wishlist_items, public.vouchers, public.voucher_redemptions, public.coin_checkins,
  public.game_sessions, public.payment_transactions to authenticated;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in (
         'group_occupied_at', 'product_json', 'search_products', 'list_open_groups', 'get_my_wishlist', 'set_wishlist',
         'merge_wishlist', 'review_eligible_order', 'list_product_reviews', 'save_my_review', 'delete_my_review',
         'require_admin', 'shipping_quote', 'list_shipping_zones', 'voucher_discount_for', 'coin_apply', 'vn_today',
         'checkin_reward', 'coin_checkin_state', 'get_my_wallet', 'claim_daily_checkin', 'start_game_session',
         'finish_game_session', 'checkout_pricing', 'quote_checkout', 'place_order', 'order_json', 'mark_order_paid',
         'create_payment', 'payment_callback', 'get_payment', 'orders_fulfillment_sync', 'orders_release_benefits',
         'update_order_fulfillment', 'seller_list_orders', 'admin_dashboard', 'admin_list_orders', 'admin_cancel_order',
         'admin_list_users', 'admin_set_user_role', 'admin_list_products', 'admin_update_product', 'admin_save_category',
         'admin_delete_category', 'voucher_json', 'admin_list_vouchers', 'admin_save_voucher', 'admin_list_groups',
         'admin_list_reviews', 'admin_set_review_status')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

-- Công khai (khách xem catalog, nhóm mở, đánh giá, bảng phí ship)
grant execute on function
  public.search_products(text, text, int, int, text, int, int, int, int, int, int, text, text),
  public.list_open_groups(text, text, boolean, int, int, text),
  public.list_product_reviews(text, int, int),
  public.list_shipping_zones(),
  public.shipping_quote(text, int)
to anon, authenticated;

-- Người đã đăng nhập (mỗi hàm tự kiểm tra quyền chủ sở hữu / seller / admin bên trong)
grant execute on function
  public.get_my_wishlist(), public.set_wishlist(text, boolean), public.merge_wishlist(text[]),
  public.save_my_review(text, int, text), public.delete_my_review(text),
  public.get_my_wallet(int), public.claim_daily_checkin(), public.start_game_session(text), public.finish_game_session(uuid, int),
  public.quote_checkout(uuid[], text, text, int),
  public.place_order(uuid[], jsonb, uuid, text, int),
  public.create_payment(text), public.get_payment(uuid),
  public.update_order_fulfillment(text, text), public.seller_list_orders(int),
  public.admin_dashboard(timestamptz, timestamptz), public.admin_list_orders(text, text, int, int),
  public.admin_cancel_order(text, text), public.admin_list_users(text, text, int),
  public.admin_set_user_role(uuid, public.app_role), public.admin_list_products(text, public.product_status, int),
  public.admin_update_product(text, public.product_status, int, int, int, text),
  public.admin_save_category(text, text, int), public.admin_delete_category(text),
  public.admin_list_vouchers(), public.admin_save_voucher(jsonb), public.admin_list_groups(text, int),
  public.admin_list_reviews(text, int), public.admin_set_review_status(bigint, text)
to authenticated;

-- Callback cổng thanh toán: CHỈ server (Edge Function dùng service_role)
grant execute on function public.payment_callback(text, text, uuid, int, text, text) to service_role;
grant execute on function public.coin_apply(uuid, text, bigint, text, text) to service_role;
