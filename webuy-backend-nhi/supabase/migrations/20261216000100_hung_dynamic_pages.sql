-- =====================================================================
-- Hưng, 16/12/2026: Trang Chính sách và Giới thiệu chuyển từ tĩnh sang động.
--  - Chính sách: hỏi đáp (người dùng hỏi, "tôi cũng hỏi", admin trả lời, có thông báo),
--    đánh giá hữu ích 👍 👎 cho từng mục chính sách và từng câu trả lời.
--  - Giới thiệu: số liệu lấy thật từ database, form liên hệ (admin phản hồi),
--    góp ý tính năng có bình chọn, đánh giá về WeBuy (chỉ người đã mua, admin duyệt).
-- Mọi bảng bật RLS và không cấp quyền đọc/ghi trực tiếp: trình duyệt chỉ đi qua các hàm bên dưới.
-- Chạy SAU các migration hiện có. Chạy lại nhiều lần không lỗi.
-- =====================================================================

create table if not exists public.policy_questions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  question text not null check (char_length(question) between 5 and 500),
  answer text check (answer is null or char_length(answer) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','answered','hidden')),
  answered_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  answered_at timestamptz
);
create index if not exists policy_questions_user_created on public.policy_questions (user_id, created_at);

create table if not exists public.policy_question_votes (
  question_id bigint not null references public.policy_questions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (question_id, user_id)
);

-- target: 'section:<mục chính sách>' hoặc 'question:<id câu hỏi>'. Mỗi người một phiếu cho mỗi mục.
create table if not exists public.content_feedback (
  target text not null check (target ~ '^(section|question):[a-z0-9-]{1,40}$'),
  user_id uuid not null references public.profiles(id) on delete cascade,
  helpful boolean not null,
  updated_at timestamptz not null default now(),
  primary key (target, user_id)
);

create table if not exists public.contact_messages (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  name text not null check (char_length(name) between 2 and 80),
  email text not null check (char_length(email) <= 120 and email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  message text not null check (char_length(message) between 10 and 1000),
  status text not null default 'new' check (status in ('new','replied','closed')),
  reply text check (reply is null or char_length(reply) between 1 and 2000),
  created_at timestamptz not null default now(),
  replied_at timestamptz
);
create index if not exists contact_messages_created on public.contact_messages (created_at desc);

create table if not exists public.feature_ideas (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(content) between 5 and 300),
  status text not null default 'reviewing' check (status in ('reviewing','building','done','hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.idea_votes (
  idea_id bigint not null references public.feature_ideas(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, user_id)
);

create table if not exists public.site_reviews (
  id bigint generated always as identity primary key,
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  rating int not null check (rating between 1 and 5),
  content text not null check (char_length(content) between 10 and 500),
  status text not null default 'pending' check (status in ('pending','approved','hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['policy_questions','policy_question_votes','content_feedback','contact_messages',
                           'feature_ideas','idea_votes','site_reviews'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- Tên hiển thị công khai: chỉ lấy tên gọi (chữ cuối của họ tên), không lộ họ tên đầy đủ.
create or replace function public.wb_public_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(regexp_replace(btrim(coalesce(p.full_name, '')), '^.*[[:space:]]', ''), '')
                     from public.profiles p where p.id = p_user), 'Thành viên WeBuy')
$$;

-- Từ khóa tìm kiếm an toàn cho ILIKE (bỏ ký tự đại diện).
create or replace function public.wb_search_term(p_q text)
returns text language sql immutable set search_path = '' as $$
  select nullif(btrim(left(translate(coalesce(p_q, ''), '%_\', '   '), 80)), '')
$$;

-- ========================= CHÍNH SÁCH: HỎI ĐÁP =========================

create or replace function public.list_policy_questions(p_sort text default 'popular', p_q text default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_q text := public.wb_search_term(p_q);
  v_items jsonb;
begin
  select coalesce(jsonb_agg(x.item order by
           case when p_sort = 'newest' then 0 else x.votes end desc, x.created_at desc), '[]'::jsonb)
    into v_items
    from (
      select q.created_at, v.votes,
             jsonb_build_object(
               'id', q.id, 'question', q.question, 'answer', q.answer, 'status', q.status,
               'createdAt', q.created_at, 'answeredAt', q.answered_at,
               'votes', v.votes,
               'voted', exists (select 1 from public.policy_question_votes w where w.question_id = q.id and w.user_id = u),
               'mine', u is not null and q.user_id = u,
               'helpful', (select count(*) from public.content_feedback f where f.target = 'question:' || q.id and f.helpful),
               'unhelpful', (select count(*) from public.content_feedback f where f.target = 'question:' || q.id and not f.helpful),
               'myRating', (select f.helpful from public.content_feedback f where f.target = 'question:' || q.id and f.user_id = u)
             ) as item
        from public.policy_questions q
        cross join lateral (select count(*) as votes from public.policy_question_votes w where w.question_id = q.id) v
       where (q.status in ('pending','answered') or v_admin)
         and (v_q is null or q.question ilike '%' || v_q || '%' or q.answer ilike '%' || v_q || '%')
       order by q.created_at desc
       limit 200
    ) x;
  return jsonb_build_object('items', v_items, 'isAdmin', v_admin);
end $$;

create or replace function public.ask_policy_question(p_question text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v text := btrim(coalesce(p_question, ''));
  v_id bigint;
begin
  if char_length(v) not between 5 and 500 then
    perform public.api_error(400, 'INVALID_QUESTION', 'Câu hỏi cần từ 5 đến 500 ký tự.');
  end if;
  if (select count(*) from public.policy_questions
       where user_id = u and created_at > now() - interval '1 day') >= 5 then
    perform public.api_error(429, 'TOO_MANY_QUESTIONS', 'Bạn đã gửi 5 câu hỏi trong 24 giờ qua. Vui lòng thử lại sau.');
  end if;
  insert into public.policy_questions (user_id, question) values (u, v) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.toggle_policy_question_vote(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v_owner uuid;
  v_voted boolean;
begin
  select user_id into v_owner from public.policy_questions where id = p_id and status in ('pending','answered');
  if not found then
    perform public.api_error(404, 'QUESTION_NOT_FOUND', 'Không tìm thấy câu hỏi.');
  end if;
  if v_owner = u then
    perform public.api_error(409, 'OWN_QUESTION', 'Đây là câu hỏi của bạn.');
  end if;
  delete from public.policy_question_votes where question_id = p_id and user_id = u;
  v_voted := not found;
  if v_voted then
    insert into public.policy_question_votes (question_id, user_id) values (p_id, u) on conflict do nothing;
  end if;
  return jsonb_build_object('voted', v_voted,
    'votes', (select count(*) from public.policy_question_votes where question_id = p_id));
end $$;

create or replace function public.answer_policy_question(p_id bigint, p_answer text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v text := btrim(coalesce(p_answer, ''));
  q public.policy_questions;
  v_user uuid;
begin
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được trả lời câu hỏi.');
  end if;
  if char_length(v) not between 1 and 2000 then
    perform public.api_error(400, 'INVALID_ANSWER', 'Câu trả lời cần từ 1 đến 2000 ký tự.');
  end if;
  update public.policy_questions
     set answer = v, status = 'answered', answered_by = u, answered_at = now()
   where id = p_id
  returning * into q;
  if not found then
    perform public.api_error(404, 'QUESTION_NOT_FOUND', 'Không tìm thấy câu hỏi.');
  end if;
  -- Báo cho người hỏi và những người bấm "Tôi cũng hỏi câu này" (mỗi người một lần).
  for v_user in
    select q.user_id union select w.user_id from public.policy_question_votes w where w.question_id = p_id
  loop
    perform public.notify(v_user, 'policy-q:' || p_id || ':answered', 'system',
      'Câu hỏi về chính sách đã có trả lời', left(q.question, 300), 'policy.html#hoi-dap');
  end loop;
  return jsonb_build_object('id', q.id, 'status', q.status);
end $$;

create or replace function public.hide_policy_question(p_id bigint, p_hidden boolean default true)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  perform public.require_user();
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được ẩn câu hỏi.');
  end if;
  update public.policy_questions
     set status = case when p_hidden then 'hidden' when answer is not null then 'answered' else 'pending' end
   where id = p_id
  returning status into v_status;
  if not found then
    perform public.api_error(404, 'QUESTION_NOT_FOUND', 'Không tìm thấy câu hỏi.');
  end if;
  return jsonb_build_object('id', p_id, 'status', v_status);
end $$;

-- ===================== CHÍNH SÁCH: 👍 👎 HỮU ÍCH =====================

create or replace function public.content_feedback_counts(p_target text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'up', count(*) filter (where helpful),
    'down', count(*) filter (where not helpful),
    'mine', (select f.helpful from public.content_feedback f where f.target = p_target and f.user_id = auth.uid()))
  from public.content_feedback where target = p_target
$$;

create or replace function public.list_content_feedback(p_targets text[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(t, public.content_feedback_counts(t)), '{}'::jsonb)
    from (select distinct t from unnest(coalesce(p_targets, '{}'::text[])) t limit 60) s
   where t ~ '^(section|question):[a-z0-9-]{1,40}$'
$$;

-- Bấm lại đúng nút đã chọn thì bỏ phiếu; bấm nút kia thì đổi phiếu.
create or replace function public.rate_content(p_target text, p_helpful boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.require_user();
begin
  if p_target is null or not (
       p_target in ('section:nhom','section:xu','section:vanchuyen','section:voucher','section:thanhtoan',
                    'section:danhgia','section:seller','section:dulieu','section:lienhe')
       or (p_target ~ '^question:[0-9]{1,18}$' and exists (
             select 1 from public.policy_questions q
              where q.id = substr(p_target, 10)::bigint and q.status = 'answered'))) then
    perform public.api_error(400, 'INVALID_TARGET', 'Mục đánh giá không hợp lệ.');
  end if;
  if p_helpful is null or exists (select 1 from public.content_feedback
                                   where target = p_target and user_id = u and helpful = p_helpful) then
    delete from public.content_feedback where target = p_target and user_id = u;
  else
    insert into public.content_feedback (target, user_id, helpful) values (p_target, u, p_helpful)
    on conflict (target, user_id) do update set helpful = excluded.helpful, updated_at = now();
  end if;
  return public.content_feedback_counts(p_target);
end $$;

-- ========================= GIỚI THIỆU =========================

create or replace function public.site_stats()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'products', (select count(*) from public.products where status = 'published'),
    'openGroups', (select count(*) from public.buying_groups where status in ('OPEN','FULL') and ends_at > now()),
    'paidOrders', (select count(*) from public.orders where status = 'PAID_DEMO'),
    'members', (select count(*) from public.profiles),
    'maxSaving', (select coalesce(max(round((retail_price - group_price) * 100.0 / nullif(retail_price, 0))), 0)
                    from public.products where status = 'published'),
    'avgRating', (select round(avg(rating)::numeric, 1) from public.site_reviews where status = 'approved'),
    'reviews', (select count(*) from public.site_reviews where status = 'approved'))
$$;

-- Liên hệ: khách chưa đăng nhập cũng gửi được. Chống spam: 3 tin/ngày mỗi tài khoản, 30 tin/giờ cho khách.
create or replace function public.submit_contact_message(p_name text, p_email text, p_message text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_message text := btrim(coalesce(p_message, ''));
  v_id bigint;
begin
  if char_length(v_name) not between 2 and 80 then
    perform public.api_error(400, 'INVALID_NAME', 'Tên cần từ 2 đến 80 ký tự.');
  end if;
  if char_length(v_email) > 120 or v_email !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    perform public.api_error(400, 'INVALID_EMAIL', 'Email chưa đúng định dạng.');
  end if;
  if char_length(v_message) not between 10 and 1000 then
    perform public.api_error(400, 'INVALID_MESSAGE', 'Nội dung cần từ 10 đến 1000 ký tự.');
  end if;
  if u is not null and (select count(*) from public.contact_messages
                         where user_id = u and created_at > now() - interval '1 day') >= 3 then
    perform public.api_error(429, 'TOO_MANY_MESSAGES', 'Bạn đã gửi 3 tin trong 24 giờ qua. Vui lòng chờ phản hồi.');
  end if;
  if u is null and (select count(*) from public.contact_messages
                     where user_id is null and created_at > now() - interval '1 hour') >= 30 then
    perform public.api_error(429, 'TOO_MANY_MESSAGES', 'Hệ thống đang nhận quá nhiều tin. Vui lòng thử lại sau.');
  end if;
  insert into public.contact_messages (user_id, name, email, message)
  values (u, v_name, v_email, v_message) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.list_my_contact_messages()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'message', c.message, 'status', c.status,
           'reply', c.reply, 'createdAt', c.created_at, 'repliedAt', c.replied_at) order by c.created_at desc), '[]'::jsonb)
    from (select * from public.contact_messages where user_id = public.require_user()
           order by created_at desc limit 20) c
$$;

create or replace function public.admin_list_contact_messages()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_user();
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được xem hộp thư liên hệ.');
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email,
            'message', c.message, 'status', c.status, 'reply', c.reply, 'hasAccount', c.user_id is not null,
            'createdAt', c.created_at, 'repliedAt', c.replied_at)
            order by (c.status = 'new') desc, c.created_at desc), '[]'::jsonb)
            from (select * from public.contact_messages order by created_at desc limit 100) c);
end $$;

create or replace function public.admin_reply_contact_message(p_id bigint, p_reply text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v text := btrim(coalesce(p_reply, ''));
  c public.contact_messages;
begin
  perform public.require_user();
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được phản hồi liên hệ.');
  end if;
  if char_length(v) not between 1 and 2000 then
    perform public.api_error(400, 'INVALID_REPLY', 'Phản hồi cần từ 1 đến 2000 ký tự.');
  end if;
  update public.contact_messages set reply = v, status = 'replied', replied_at = now()
   where id = p_id returning * into c;
  if not found then
    perform public.api_error(404, 'MESSAGE_NOT_FOUND', 'Không tìm thấy tin liên hệ.');
  end if;
  if c.user_id is not null then
    perform public.notify(c.user_id, 'contact:' || p_id || ':replied', 'system',
      'WeBuy đã phản hồi tin liên hệ của bạn', left(v, 300), 'about.html#cong-dong');
  end if;
  return jsonb_build_object('id', c.id, 'status', c.status);
end $$;

-- Góp ý tính năng có bình chọn.
create or replace function public.list_feature_ideas(p_sort text default 'popular')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_items jsonb;
begin
  select coalesce(jsonb_agg(x.item order by
           case when p_sort = 'newest' then 0 else x.votes end desc, x.created_at desc), '[]'::jsonb)
    into v_items
    from (
      select i.created_at, v.votes,
             jsonb_build_object('id', i.id, 'content', i.content, 'status', i.status,
               'author', public.wb_public_name(i.user_id), 'createdAt', i.created_at, 'votes', v.votes,
               'voted', exists (select 1 from public.idea_votes w where w.idea_id = i.id and w.user_id = u),
               'mine', u is not null and i.user_id = u) as item
        from public.feature_ideas i
        cross join lateral (select count(*) as votes from public.idea_votes w where w.idea_id = i.id) v
       where i.status <> 'hidden' or v_admin
       order by i.created_at desc
       limit 100
    ) x;
  return jsonb_build_object('items', v_items, 'isAdmin', v_admin);
end $$;

create or replace function public.submit_feature_idea(p_content text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v text := btrim(coalesce(p_content, ''));
  v_id bigint;
begin
  if char_length(v) not between 5 and 300 then
    perform public.api_error(400, 'INVALID_IDEA', 'Góp ý cần từ 5 đến 300 ký tự.');
  end if;
  if (select count(*) from public.feature_ideas
       where user_id = u and created_at > now() - interval '1 day') >= 3 then
    perform public.api_error(429, 'TOO_MANY_IDEAS', 'Bạn đã gửi 3 góp ý trong 24 giờ qua. Vui lòng thử lại sau.');
  end if;
  insert into public.feature_ideas (user_id, content) values (u, v) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

create or replace function public.toggle_idea_vote(p_id bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v_owner uuid;
  v_voted boolean;
begin
  select user_id into v_owner from public.feature_ideas where id = p_id and status <> 'hidden';
  if not found then
    perform public.api_error(404, 'IDEA_NOT_FOUND', 'Không tìm thấy góp ý.');
  end if;
  if v_owner = u then
    perform public.api_error(409, 'OWN_IDEA', 'Đây là góp ý của bạn.');
  end if;
  delete from public.idea_votes where idea_id = p_id and user_id = u;
  v_voted := not found;
  if v_voted then
    insert into public.idea_votes (idea_id, user_id) values (p_id, u) on conflict do nothing;
  end if;
  return jsonb_build_object('voted', v_voted, 'votes', (select count(*) from public.idea_votes where idea_id = p_id));
end $$;

create or replace function public.admin_set_idea_status(p_id bigint, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare i public.feature_ideas;
begin
  perform public.require_user();
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được đổi trạng thái góp ý.');
  end if;
  if p_status is null or p_status not in ('reviewing','building','done','hidden') then
    perform public.api_error(400, 'INVALID_STATUS', 'Trạng thái không hợp lệ.');
  end if;
  update public.feature_ideas set status = p_status, updated_at = now() where id = p_id returning * into i;
  if not found then
    perform public.api_error(404, 'IDEA_NOT_FOUND', 'Không tìm thấy góp ý.');
  end if;
  if p_status in ('building','done') then
    perform public.notify(i.user_id, 'idea:' || p_id || ':' || p_status, 'system',
      case p_status when 'building' then 'Góp ý của bạn đang được thực hiện' else 'Góp ý của bạn đã có trên WeBuy' end,
      left(i.content, 300), 'about.html#cong-dong');
  end if;
  return jsonb_build_object('id', i.id, 'status', i.status);
end $$;

-- Đánh giá về WeBuy: chỉ người đã có đơn thanh toán thành công; mỗi người một đánh giá, sửa thì chờ duyệt lại.
create or replace function public.list_site_reviews()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  v_admin boolean := public.is_admin();
begin
  return jsonb_build_object(
    'isAdmin', v_admin,
    'canReview', u is not null and exists (select 1 from public.orders o where o.user_id = u and o.status = 'PAID_DEMO'),
    'average', (select round(avg(rating)::numeric, 1) from public.site_reviews where status = 'approved'),
    'count', (select count(*) from public.site_reviews where status = 'approved'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', public.wb_public_name(r.user_id),
                'rating', r.rating, 'content', r.content, 'status', r.status, 'createdAt', r.created_at,
                'mine', u is not null and r.user_id = u)
                order by (r.status = 'pending') desc, r.updated_at desc), '[]'::jsonb)
                from (select * from public.site_reviews
                       where status = 'approved' or v_admin or (u is not null and user_id = u)
                       order by updated_at desc limit 60) r));
end $$;

create or replace function public.save_site_review(p_rating int, p_content text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.require_user();
  v text := btrim(coalesce(p_content, ''));
  v_id bigint;
begin
  if not exists (select 1 from public.orders o where o.user_id = u and o.status = 'PAID_DEMO') then
    perform public.api_error(403, 'PURCHASE_REQUIRED', 'Bạn cần có ít nhất một đơn đã thanh toán để đánh giá WeBuy.');
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    perform public.api_error(400, 'INVALID_RATING', 'Số sao từ 1 đến 5.');
  end if;
  if char_length(v) not between 10 and 500 then
    perform public.api_error(400, 'INVALID_CONTENT', 'Cảm nhận cần từ 10 đến 500 ký tự.');
  end if;
  insert into public.site_reviews (user_id, rating, content) values (u, p_rating, v)
  on conflict (user_id) do update
    set rating = excluded.rating, content = excluded.content, status = 'pending', updated_at = now()
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'pending');
end $$;

create or replace function public.admin_set_site_review_status(p_id bigint, p_status text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  perform public.require_user();
  if not public.is_admin() then
    perform public.api_error(403, 'FORBIDDEN', 'Chỉ admin được duyệt đánh giá.');
  end if;
  if p_status is null or p_status not in ('pending','approved','hidden') then
    perform public.api_error(400, 'INVALID_STATUS', 'Trạng thái không hợp lệ.');
  end if;
  update public.site_reviews set status = p_status, updated_at = now() where id = p_id returning status into v_status;
  if not found then
    perform public.api_error(404, 'REVIEW_NOT_FOUND', 'Không tìm thấy đánh giá.');
  end if;
  return jsonb_build_object('id', p_id, 'status', v_status);
end $$;

-- ========================= QUYỀN GỌI HÀM =========================
revoke all on function public.wb_public_name(uuid) from public, anon, authenticated;
revoke all on function public.wb_search_term(text) from public, anon, authenticated;
revoke all on function public.content_feedback_counts(text) from public, anon, authenticated;

do $$
declare f text;
begin
  -- Ai cũng gọi được (kể cả khách chưa đăng nhập)
  foreach f in array array[
    'public.list_policy_questions(text, text)', 'public.list_content_feedback(text[])', 'public.site_stats()',
    'public.submit_contact_message(text, text, text)', 'public.list_feature_ideas(text)', 'public.list_site_reviews()'] loop
    execute 'revoke all on function ' || f || ' from public';
    execute 'grant execute on function ' || f || ' to anon, authenticated';
  end loop;
  -- Cần đăng nhập (hàm admin tự kiểm tra is_admin bên trong)
  foreach f in array array[
    'public.ask_policy_question(text)', 'public.toggle_policy_question_vote(bigint)',
    'public.answer_policy_question(bigint, text)', 'public.hide_policy_question(bigint, boolean)',
    'public.rate_content(text, boolean)', 'public.list_my_contact_messages()',
    'public.admin_list_contact_messages()', 'public.admin_reply_contact_message(bigint, text)',
    'public.submit_feature_idea(text)', 'public.toggle_idea_vote(bigint)', 'public.admin_set_idea_status(bigint, text)',
    'public.save_site_review(int, text)', 'public.admin_set_site_review_status(bigint, text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
