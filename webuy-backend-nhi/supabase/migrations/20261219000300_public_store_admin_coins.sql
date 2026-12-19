begin;

CREATE OR REPLACE FUNCTION public.admin_grant_coins(p_user_id uuid, p_amount integer, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ begin perform public.require_admin(); if p_user_id is null or p_user_id=auth.uid() or not exists(select 1 from public.profiles where id=p_user_id) then perform public.api_error(400,'INVALID_USER','Chọn tài khoản khác hợp lệ.'); end if; if p_amount is null or p_amount not between 1 and 100000 or p_request_id is null or nullif(btrim(p_reason),'') is null or length(p_reason)>100 then perform public.api_error(400,'INVALID_GRANT','Nhập 1 đến 100000 Xu và lý do tối đa 100 ký tự.'); end if; return public.coin_apply(p_user_id,'admin_grant:'||auth.uid()::text||':'||p_request_id::text,p_amount,'Admin '||auth.uid()::text||': '||p_reason); end $function$;

CREATE OR REPLACE FUNCTION public.get_public_store(p_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ select jsonb_build_object('id',s.id,'name',s.name,'description',s.description,'logo',s.logo_path,'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'image',p.image_path,'group',p.group_price,'minMembers',p.min_members) order by p.updated_at desc,p.id) from public.products p where p.store_id=s.id and p.status='published'),'[]'::jsonb)) from public.stores s where s.id::text=p_id $function$;

revoke all on function public.admin_grant_coins(uuid, integer, text, uuid), public.get_public_store(text) from public, anon, authenticated, service_role;
grant execute on function public.admin_grant_coins(uuid, integer, text, uuid) to authenticated;
grant execute on function public.get_public_store(text) to anon, authenticated;

commit;
