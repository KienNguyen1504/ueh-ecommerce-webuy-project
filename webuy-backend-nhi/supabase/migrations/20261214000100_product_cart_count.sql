-- Count distinct current carts, not units or historical purchases.
-- One cart per user. Keep the existing product visibility check and grants.
create or replace function public.get_product(p_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_row public.products;
begin
  select * into v_row from public.products p
   where p.id = p_id
     and (p.status = 'published'
          or p.store_id = public.my_store_id()
          or public.is_admin());
  if v_row.id is null then
    perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.');
  end if;
  return public.product_json(v_row) || jsonb_build_object(
    'cartUserCount', (select count(distinct ci.cart_id)
                      from public.cart_items ci where ci.product_id = v_row.id)
  );
end $$;
