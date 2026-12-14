-- Policy 2.4. No historical guesses: old links contained no sender.
create schema wb_invites;
revoke all on schema wb_invites from public,anon,authenticated;
create table wb_invites.members(
  uid uuid primary key references public.profiles on delete cascade,
  code text unique not null default upper(left(replace(gen_random_uuid()::text,'-',''),14)),
  sponsor uuid references public.profiles on delete set null,
  outstanding integer not null default 0 check(outstanding>=0),
  check(uid<>sponsor)
);
insert into wb_invites.members(uid) select id from public.profiles;
create table wb_invites.links(
  token uuid primary key default gen_random_uuid(),
  gid uuid not null references public.buying_groups on delete cascade,
  sender uuid not null references public.profiles on delete cascade,
  issued timestamptz not null default clock_timestamp(),
  unique(gid,sender)
);
create table wb_invites.joins(
  slot uuid primary key references public.group_reservations on delete cascade,
  token uuid not null references wb_invites.links on delete cascade
);
create table wb_invites.awards(
  id uuid primary key default gen_random_uuid(),
  recipient uuid not null references public.profiles on delete cascade,
  friend uuid not null,
  oid text not null,
  gid uuid,
  period date not null,
  kind text not null check(kind in ('group','new','welcome','milestone')),
  amount int not null check(amount>0),
  reversed boolean not null default false,
  unique(oid,recipient,kind,gid)
);
create unique index invite_once on wb_invites.awards(friend,kind) where kind in ('new','welcome');
create unique index invite_group_once on wb_invites.awards(gid,friend) where kind='group';
create unique index invite_milestone on wb_invites.awards(recipient,period,amount) where kind='milestone' and not reversed;
create index invite_limits on wb_invites.awards(recipient,period,kind) where not reversed;
create index invite_order on wb_invites.awards(oid);
revoke all on all tables in schema wb_invites from public,anon,authenticated;

-- Capture immutable attribution at signup, never from later profile edits.
create function wb_invites.register() returns trigger language plpgsql security definer set search_path='' as $$
declare ref text:=upper(btrim(new.raw_user_meta_data->>'webuy_ref')); src uuid;
begin
  select uid into src from wb_invites.members where code=ref;
  if src is null and ref ~ '^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$' then
    select sender into src from wb_invites.links where token=ref::uuid;
  end if;
  insert into wb_invites.members(uid,sponsor) values(new.id,nullif(src,new.id)) on conflict do nothing;
  return new;
end $$;
create trigger zz_webuy_invite_signup after insert on auth.users for each row execute function wb_invites.register();

create function public.webuy_invite_link(p_group_id uuid default null) returns text
language plpgsql security definer set search_path='' as $$
declare u uuid:=public.require_user(); result text;
begin
  if p_group_id is null then
    select code into result from wb_invites.members where uid=u;
    return result;
  end if;
  if not exists(select from public.buying_groups g where g.id=p_group_id and g.status in ('OPEN','FULL')
      and g.ends_at>now() and (g.creator_id=u or exists(select from public.group_reservations r
        where r.group_id=g.id and r.user_id=u and (r.status in ('ORDERED','CONFIRMED')
        or (r.status='HOLD' and r.hold_expires_at>now()))))) then return null; end if;
  insert into wb_invites.links(gid,sender) values(p_group_id,u) on conflict do nothing;
  select token::text into result from wb_invites.links where gid=p_group_id and sender=u;
  return result;
end $$;

-- Join and bind a newly acquired slot in one transaction. Reopening an existing
-- checkout must never overwrite the original referral.
create function public.webuy_invited_checkout(p_group_id uuid,p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=public.require_user(); res jsonb; started timestamptz;
begin
  perform 1 from public.buying_groups where id=p_group_id for update;
  started:=clock_timestamp();
  res:=public.start_group_checkout(p_group_id);
  insert into wb_invites.joins(slot,token)
    select r.id,l.token from public.group_reservations r
    join wb_invites.links l on l.gid=r.group_id and l.token=p_token
    join public.profiles p on p.id=r.user_id
    where r.user_id=u and r.group_id=p_group_id and r.status='HOLD'
      and r.created_at>=started and l.sender<>u and p.created_at<=l.issued
    on conflict do nothing;
  return res;
end $$;
revoke execute on function public.webuy_invite_link(uuid),public.webuy_invited_checkout(uuid,uuid) from public,anon;
grant execute on function public.webuy_invite_link(uuid),public.webuy_invited_checkout(uuid,uuid) to authenticated;

-- Only server-side payment and delivery triggers may change referral balances.
create function wb_invites.credit(u uuid,f uuid,o text,g uuid,m date,k text,n int,label text)
returns void language plpgsql set search_path='' as $$
declare aid uuid; due int;
begin
  select least(outstanding,n) into due from wb_invites.members where uid=u for update;
  insert into wb_invites.awards(recipient,friend,oid,gid,period,kind,amount)
    values(u,f,o,g,m,k,n) on conflict do nothing returning id into aid;
  if aid is null then return; end if;
  perform public.coin_apply(u,'invite:'||aid,n,label,o);
  if due>0 then
    perform public.coin_apply(u,'invite-offset:'||aid,-due,'Bù Xu giới thiệu của đơn đã hoàn',o);
    update wb_invites.members set outstanding=outstanding-due where uid=u;
  end if;
end $$;

create function wb_invites.revoke_award(a wb_invites.awards) returns void
language plpgsql set search_path='' as $$
declare debit int;
begin
  perform 1 from wb_invites.members where uid=a.recipient for update;
  update wb_invites.awards set reversed=true where id=a.id and not reversed;
  if not found then return; end if;
  select least(balance,a.amount) into debit from public.coin_wallets where user_id=a.recipient for update;
  if debit>0 then
    perform public.coin_apply(a.recipient,'invite-reversal:'||a.id,-debit,'Thu hồi Xu giới thiệu do hủy hoặc hoàn đơn',a.oid);
  end if;
  update wb_invites.members set outstanding=outstanding+a.amount-coalesce(debit,0) where uid=a.recipient;
end $$;

create function wb_invites.settle() returns trigger language plpgsql security definer set search_path='' as $$
declare
  m date; u uuid; n int; a wb_invites.awards; bonus wb_invites.awards;
  goods int:=new.subtotal-coalesce(new.voucher_discount,0)-coalesce(new.coin_discount,0);
begin
  if new.status in ('CANCELLED','REFUNDED_DEMO') or new.refunded_at is not null or new.cancelled_at is not null then
    for a in select * from wb_invites.awards where oid=new.id and not reversed and kind<>'milestone' order by recipient loop
      perform wb_invites.revoke_award(a);
      if a.kind='new' then
        select count(*) into n from wb_invites.awards where recipient=a.recipient and period=a.period and kind='new' and not reversed;
        for bonus in select * from wb_invites.awards where recipient=a.recipient and period=a.period
          and kind='milestone' and not reversed and n<case amount when 50 then 3 when 100 then 5 else 10 end
        loop perform wb_invites.revoke_award(bonus); end loop;
      end if;
    end loop;
    return new;
  end if;
  if new.status<>'PAID_DEMO' or new.paid_at is null or public.delivery_state(new) is distinct from 'DELIVERED'
    or goods<100000 or public.delivery_state(old)='DELIVERED' then return new; end if;
  m:=date_trunc('month',coalesce(new.delivered_at,now()) at time zone 'Asia/Ho_Chi_Minh')::date;
  if goods>=200000 then
    select r.sponsor into u from wb_invites.members r join public.profiles p on p.id=r.uid
     where r.uid=new.user_id and new.created_at<=p.created_at+interval '30 days'
       and not exists(select from public.orders x where x.user_id=new.user_id and x.status<>'DRAFT'
                       and (x.created_at,x.id)<(new.created_at,new.id));
    if u is not null then
      perform 1 from wb_invites.members where uid in (u,new.user_id) order by uid for update;
      perform wb_invites.credit(new.user_id,new.user_id,new.id,null,m,'welcome',50,'Bạn mới hoàn thành đơn đầu tiên');
      select count(*) into n from wb_invites.awards where recipient=u and period=m and kind='new' and not reversed;
      if n<10 then
        perform wb_invites.credit(u,new.user_id,new.id,null,m,'new',100,'Mời bạn mới mua hàng thành công');
        if n+1 in (3,5,10) then
          perform wb_invites.credit(u,new.user_id,new.id,null,m,'milestone',
            case n+1 when 3 then 50 when 5 then 100 else 200 end,'Mốc mời thành công '||(n+1)||' bạn trong tháng');
        end if;
      end if;
    end if;
  end if;
  return new;
end $$;

-- Pay all eligible referred members together on the last payment. FULL alone
-- includes unpaid holds. Only COMPLETED represents all confirmed payments.
create function wb_invites.group_paid() returns trigger language plpgsql security definer set search_path='' as $$
declare entry record; m date:=date_trunc('month',now() at time zone 'Asia/Ho_Chi_Minh')::date;
begin
  for entry in
    select l.sender,l.gid,r.user_id,o.id as oid from public.group_reservations r
    join wb_invites.joins j on j.slot=r.id
    join wb_invites.links l on l.token=j.token and l.gid=r.group_id
    join public.orders o on o.id=r.order_id and o.user_id=r.user_id
    where r.group_id=new.id and r.status='ORDERED' and l.sender<>r.user_id
      and o.status='PAID_DEMO' and o.cancelled_at is null and o.refunded_at is null
      and o.subtotal-coalesce(o.voucher_discount,0)-coalesce(o.coin_discount,0)>=100000
    order by l.sender,o.paid_at,r.confirmed_at,r.id
  loop
    perform 1 from wb_invites.members where uid=entry.sender for update;
    if (select count(*) from wb_invites.awards where recipient=entry.sender and gid=entry.gid and kind='group' and not reversed)<5
      and (select count(*) from wb_invites.awards where recipient=entry.sender and period=m and kind='group' and not reversed)<20 then
      perform wb_invites.credit(entry.sender,entry.user_id,entry.oid,entry.gid,m,'group',10,'Mời bạn vào nhóm '||upper(right(entry.gid::text,6))||' thành công');
    end if;
  end loop;
  return new;
end $$;
revoke execute on all functions in schema wb_invites from public,anon,authenticated;
create trigger zz_webuy_invite_reward after update on public.orders for each row
when (new.status in ('CANCELLED','REFUNDED_DEMO') or new.fulfillment_status='DELIVERED')
execute function wb_invites.settle();

create trigger zz_webuy_invite_group after update of status on public.buying_groups for each row
when (new.status='COMPLETED' and old.status is distinct from new.status)
execute function wb_invites.group_paid();
