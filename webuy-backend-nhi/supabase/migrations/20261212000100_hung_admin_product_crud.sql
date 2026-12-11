-- =====================================================================
-- BUG-06 (Hưng, 12/12/2026): Admin tạo mới / sửa toàn bộ / lưu trữ sản phẩm.
-- Chạy SAU 20261208000200_qc_checkout_coins_admin.sql. Chạy lại nhiều lần không lỗi.
--  - admin_save_product(p_product jsonb): không có id -> tạo SP mới thuộc cửa hàng WeBuy Official;
--    có id -> sửa tên, mô tả, danh mục, giá, số người, tồn kho, ảnh, nhãn (badge/collection), trạng thái.
--  - Xóa mềm = trạng thái 'hidden' (lưu trữ). Không xóa cứng vì đơn hàng cũ còn tham chiếu sản phẩm.
--  - Ảnh: admin tải lên bucket store-assets, thư mục admin/products/ (policy riêng cho admin),
--    hoặc giữ đường dẫn ảnh có sẵn trong repo (images/...).
-- Mọi hàm tự kiểm tra role admin (require_admin) -> buyer/seller nhận 403.
-- =====================================================================

create or replace function public.check_admin_image_path(p_path text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_path is null or btrim(p_path) = '' then return null; end if;
  if p_path ~ '^images/[A-Za-z0-9._/-]{1,160}\.(jpe?g|png|webp)$' and p_path !~ '\.\.' then return p_path; end if;
  if p_path ~ '^admin/products/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp)$' then return p_path; end if;
  -- Ảnh đã nằm trong thư mục của một cửa hàng (SP do seller đăng): cho giữ nguyên
  if p_path ~ '^[0-9a-f-]{36}/products/[A-Za-z0-9._-]{1,120}\.(jpe?g|png|webp)$' then return p_path; end if;
  perform public.api_error(400, 'INVALID_IMAGE_PATH', 'Ảnh phải là JPG, PNG hoặc WebP trong thư mục admin/products hoặc images/.');
end $$;

create or replace function public.admin_save_product(p_product jsonb)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_id text := nullif(btrim(coalesce(p_product ->> 'id', '')), '');
  v_old public.products;
  v_row public.products;
  v_name text;
  v_desc text;
  v_cat text;
  v_retail int;
  v_group int;
  v_min int;
  v_stock int;
  v_badge text;
  v_status public.product_status;
  v_image text;
  v_store uuid;
begin
  perform public.require_admin();
  if jsonb_typeof(p_product) is distinct from 'object' then
    perform public.api_error(400, 'INVALID_PRODUCT', 'Dữ liệu sản phẩm không hợp lệ.');
  end if;

  if v_id is not null then
    select * into v_old from public.products where id = v_id for update;
    if v_old.id is null then perform public.api_error(404, 'PRODUCT_NOT_FOUND', 'Không tìm thấy sản phẩm.'); end if;
  end if;

  -- Trường không gửi lên thì giữ giá trị cũ (khi sửa)
  v_name   := btrim(coalesce(p_product ->> 'name', v_old.name, ''));
  v_desc   := btrim(coalesce(p_product ->> 'description', v_old.description, ''));
  v_cat    := coalesce(nullif(btrim(p_product ->> 'category'), ''), v_old.category_id);
  v_badge  := btrim(coalesce(p_product ->> 'badge', v_old.badge, ''));
  begin
    v_retail := coalesce((p_product ->> 'retail')::int, v_old.retail_price);
    v_group  := coalesce((p_product ->> 'group')::int, v_old.group_price);
    v_min    := coalesce((p_product ->> 'minMembers')::int, v_old.min_members, 2);
    v_stock  := coalesce((p_product ->> 'stock')::int, v_old.stock_available, 0);
    v_status := coalesce((p_product ->> 'status')::public.product_status, v_old.status, 'draft');
  exception when invalid_text_representation or numeric_value_out_of_range then
    perform public.api_error(400, 'INVALID_NUMBER', 'Giá, số người, tồn kho phải là số nguyên; trạng thái là draft/published/hidden.');
  end;

  if char_length(v_name) not between 2 and 120 then perform public.api_error(400, 'INVALID_NAME', 'Tên sản phẩm từ 2 đến 120 ký tự.'); end if;
  if char_length(v_desc) > 2000 then perform public.api_error(400, 'INVALID_DESCRIPTION', 'Mô tả tối đa 2000 ký tự.'); end if;
  if char_length(v_badge) > 40 then perform public.api_error(400, 'INVALID_BADGE', 'Nhãn/collection tối đa 40 ký tự.'); end if;
  if v_retail is null or v_retail <= 0 or v_retail > 1000000000 then perform public.api_error(400, 'INVALID_RETAIL_PRICE', 'Giá mua lẻ phải lớn hơn 0.'); end if;
  if v_group is null or v_group <= 0 then perform public.api_error(400, 'INVALID_GROUP_PRICE', 'Giá mua chung phải lớn hơn 0.'); end if;
  if v_group > v_retail then perform public.api_error(400, 'GROUP_PRICE_TOO_HIGH', 'Giá mua chung không được cao hơn giá mua lẻ.'); end if;
  if v_min not between 2 and 50 then perform public.api_error(400, 'INVALID_MIN_MEMBERS', 'Số người tối thiểu từ 2 đến 50.'); end if;
  if v_stock < 0 or v_stock > 100000 then perform public.api_error(400, 'INVALID_STOCK', 'Tồn kho từ 0 đến 100.000.'); end if;

  select id into v_cat from public.categories where id = v_cat or public.f_unaccent(name) = public.f_unaccent(v_cat);
  if v_cat is null then perform public.api_error(400, 'INVALID_CATEGORY', 'Danh mục không tồn tại.'); end if;

  if p_product ? 'image' then
    v_image := public.check_admin_image_path(p_product ->> 'image');
  else
    v_image := v_old.image_path;
  end if;

  if v_old.id is null then
    -- SP admin tạo thuộc cửa hàng hệ thống WeBuy Official (owner_id null)
    select id into v_store from public.stores where owner_id is null order by created_at limit 1;
    if v_store is null then perform public.api_error(409, 'NO_SYSTEM_STORE', 'Chưa có cửa hàng hệ thống WeBuy Official (chạy seed.sql).'); end if;
    insert into public.products (id, slug, store_id, category_id, name, description, retail_price, group_price,
                                 min_members, image_path, badge, status, stock_available, published_at)
    values ('a' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 11),
            left(coalesce(nullif(public.slugify(v_name), ''), 'san-pham'), 120) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6),
            v_store, v_cat, v_name, v_desc, v_retail, v_group, v_min, v_image, v_badge, v_status, v_stock,
            case when v_status = 'published' then now() end)
    returning * into v_row;
  else
    update public.products set
      name = v_name, description = v_desc, category_id = v_cat, retail_price = v_retail, group_price = v_group,
      min_members = v_min, stock_available = v_stock, image_path = v_image, badge = v_badge, status = v_status,
      published_at = case when v_status = 'published' then coalesce(published_at, now()) else published_at end
    where id = v_old.id
    returning * into v_row;
  end if;

  return public.product_json(v_row) || jsonb_build_object('description', v_row.description, 'badge', v_row.badge,
    'stockAvailable', v_row.stock_available, 'storeId', v_row.store_id);
end $$;

-- Ảnh do admin tải lên: chỉ thư mục admin/ của bucket store-assets
drop policy if exists store_assets_admin_insert on storage.objects;
create policy store_assets_admin_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'store-assets'
    and (storage.foldername(name))[1] = 'admin'
    and (select public.is_admin())
    and lower(name) ~ '\.(jpe?g|png|webp)$'
  );

revoke all on function public.check_admin_image_path(text) from public, anon, authenticated;
revoke all on function public.admin_save_product(jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_product(jsonb) to authenticated;
