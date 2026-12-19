-- Chỉ công khai trường dùng cho danh mục và trang shop.
revoke select on public.stores from anon,authenticated;
grant select(id,name,slug,description,logo_path,created_at,updated_at) on public.stores to anon,authenticated;
drop policy products_read on public.products;
create policy products_read on public.products for select to anon,authenticated using (status='published' or store_id=(select public.my_store_id()) or (select public.is_admin()));
