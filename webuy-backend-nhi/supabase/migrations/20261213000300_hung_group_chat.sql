-- =====================================================================
-- P2-08 (Hưng, 13/12/2026): Chat nhóm mua trên Supabase (thay chat localStorage/Wi-Fi).
-- Chạy SAU các migration nhóm mua (20261129001000..., 20261212000300...). Chạy lại nhiều lần không lỗi.
--  - Bảng group_messages: không cấp quyền đọc/ghi trực tiếp, chỉ qua RPC security definer.
--  - Thành viên = người tạo nhóm hoặc người có suất HOLD/CONFIRMED/ORDERED trong nhóm.
--  - Đọc: thành viên. Gửi: thành viên, nhóm chưa hủy/hết hạn, tối đa 20 tin/phút, 1..1000 ký tự.
--  - Gửi lại cùng p_request_id không tạo tin trùng (mạng chập chờn).
--  - Tên hiển thị che bớt (N***n), không lộ email.
-- =====================================================================

create table if not exists public.group_messages (
  id bigint generated always as identity primary key,
  group_id uuid not null references public.buying_groups (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  body text not null check (char_length(body) between 1 and 1000),
  request_id uuid not null,
  created_at timestamptz not null default now(),
  unique (user_id, request_id)
);
create index if not exists group_messages_group_idx on public.group_messages (group_id, id);
alter table public.group_messages enable row level security;
revoke all on table public.group_messages from public, anon, authenticated;

create or replace function public.is_group_member(p_group_id uuid, p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select p_user is not null and (
    exists (select 1 from public.buying_groups g where g.id = p_group_id and g.creator_id = p_user)
    or exists (select 1 from public.group_reservations r where r.group_id = p_group_id and r.user_id = p_user
                 and r.status in ('HOLD','CONFIRMED','ORDERED')))
$$;
revoke all on function public.is_group_member(uuid, uuid) from public, anon, authenticated;

create or replace function public.group_chat_name(p_name text)
returns text
language sql immutable
set search_path = ''
as $$
  select case when char_length(btrim(coalesce(p_name, ''))) >= 2
              then left(btrim(p_name), 1) || '***' || right(btrim(p_name), 1)
              else 'Thành viên' end
$$;

create or replace function public.list_group_messages(p_group_id uuid, p_after_id bigint default 0, p_limit int default 100)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_group public.buying_groups;
begin
  select * into v_group from public.buying_groups where id = p_group_id;
  if v_group.id is null then perform public.api_error(404, 'GROUP_NOT_FOUND', 'Không tìm thấy nhóm.'); end if;
  if not public.is_group_member(p_group_id, v_uid) then
    perform public.api_error(403, 'NOT_GROUP_MEMBER', 'Hãy tham gia nhóm để xem cuộc trò chuyện.');
  end if;
  return jsonb_build_object(
    'groupId', v_group.id, 'productId', v_group.product_id, 'status', v_group.status,
    'canSend', v_group.status in ('OPEN','FULL','COMPLETED'),
    'members', (select count(distinct r.user_id) from public.group_reservations r
                 where r.group_id = p_group_id and r.status in ('HOLD','CONFIRMED','ORDERED')),
    'capacity', v_group.capacity, 'endsAt', v_group.ends_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'text', m.body, 'createdAt', m.created_at, 'mine', m.user_id = v_uid,
        'name', case when m.user_id = v_uid then 'Bạn' else public.group_chat_name(pr.full_name) end,
        'creator', m.user_id = v_group.creator_id) order by m.id)
      from (select * from public.group_messages
             where group_id = p_group_id and id > greatest(coalesce(p_after_id, 0), 0)
             order by id limit least(greatest(coalesce(p_limit, 100), 1), 200)) m
      join public.profiles pr on pr.id = m.user_id), '[]'::jsonb));
end $$;

create or replace function public.send_group_message(p_group_id uuid, p_body text, p_request_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := public.require_user();
  v_status text;
  v_body text := btrim(regexp_replace(coalesce(p_body, ''), '[\x00-\x08\x0B\x0C\x0E-\x1F]', '', 'g'));
  v_id bigint;
begin
  if p_request_id is null then perform public.api_error(400, 'REQUEST_ID_REQUIRED', 'Thiếu mã yêu cầu.'); end if;
  select id into v_id from public.group_messages where user_id = v_uid and request_id = p_request_id;
  if v_id is not null then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  select status into v_status from public.buying_groups where id = p_group_id;
  if v_status is null then perform public.api_error(404, 'GROUP_NOT_FOUND', 'Không tìm thấy nhóm.'); end if;
  if not public.is_group_member(p_group_id, v_uid) then
    perform public.api_error(403, 'NOT_GROUP_MEMBER', 'Chỉ thành viên nhóm mới nhắn được.');
  end if;
  if v_status not in ('OPEN','FULL','COMPLETED') then
    perform public.api_error(409, 'GROUP_CLOSED', 'Nhóm đã hủy hoặc hết hạn, không gửi thêm tin nhắn.');
  end if;
  if char_length(v_body) = 0 then perform public.api_error(400, 'EMPTY_MESSAGE', 'Hãy nhập nội dung tin nhắn.'); end if;
  if char_length(v_body) > 1000 then perform public.api_error(400, 'MESSAGE_TOO_LONG', 'Tin nhắn tối đa 1000 ký tự.'); end if;
  perform public.enforce_rate_limit('group_chat', 20, 60);
  insert into public.group_messages (group_id, user_id, body, request_id)
  values (p_group_id, v_uid, v_body, p_request_id)
  on conflict (user_id, request_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.group_messages where user_id = v_uid and request_id = p_request_id;
    return jsonb_build_object('id', v_id, 'duplicate', true);
  end if;
  return jsonb_build_object('id', v_id, 'duplicate', false);
end $$;

revoke all on function public.list_group_messages(uuid, bigint, int) from public, anon;
revoke all on function public.send_group_message(uuid, text, uuid) from public, anon;
grant execute on function public.list_group_messages(uuid, bigint, int) to authenticated;
grant execute on function public.send_group_message(uuid, text, uuid) to authenticated;
