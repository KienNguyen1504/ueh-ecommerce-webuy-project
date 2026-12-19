-- Kiểm tra thời hạn suất ngay lúc cấp quyền chat, không chờ job dọn dữ liệu.
create or replace function public.is_group_member(p_group_id uuid, p_user uuid)
returns boolean language sql stable security definer set search_path to '' as $f$
  select p_user is not null and exists (
    select 1 from public.buying_groups g
    where g.id=p_group_id and (
      g.creator_id=p_user
      or exists (
        select 1 from public.group_reservations r
        where r.group_id=g.id and r.user_id=p_user and (
          r.status='ORDERED'
          or (r.status in ('HOLD','CONFIRMED') and g.ends_at>statement_timestamp()
              and (g.locked_at is not null or r.hold_expires_at>statement_timestamp()))
        )
      )
    )
  )
$f$;
revoke all on function public.is_group_member(uuid,uuid) from public,anon,authenticated;
