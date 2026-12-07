-- TỰ SINH bởi supabase/scripts/build-seed.mjs từ js/catalog-data.js. Đừng sửa tay, hãy chạy lại script.
-- 24 sản phẩm, 6 danh mục. Chạy nhiều lần không tạo bản trùng.
begin;

insert into public.categories (id, name, sort_order) values
  ('balo-tui-vi', 'Balo & túi ví', 1),
  ('ao-thun', 'Áo thun', 2),
  ('thiet-bi-gia-dung', 'Thiết bị gia dụng', 3),
  ('trang-suc', 'Trang sức', 4),
  ('thiet-bi-dien-tu', 'Thiết bị điện tử', 5),
  ('sac-dep', 'Sắc đẹp', 6)
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

insert into public.stores (id, owner_id, name, slug, description) values
  ('00000000-0000-4000-8000-000000000001', null, 'WeBuy Official', 'webuy-official', 'Cửa hàng hệ thống chứa sản phẩm mẫu của WeBuy.')
on conflict (id) do nothing;

insert into public.products (id, slug, store_id, category_id, name, description, retail_price, group_price,
                             min_members, image_path, badge, status, stock_available, published_at) values
  ('1', 'balo-canvas-everyday-1', '00000000-0000-4000-8000-000000000001', 'balo-tui-vi', 'Balo canvas Everyday', 'Balo vải canvas phong cách tối giản, phù hợp mang sách vở và vật dụng hằng ngày.', 299000, 249000, 3, 'images/product-01.webp', 'Được quan tâm', 'published', 50, now()),
  ('2', 'ao-thun-cotton-essential-2', '00000000-0000-4000-8000-000000000001', 'ao-thun', 'Áo thun cotton Essential', 'Áo thun cotton dáng cơ bản, dễ phối đồ và phù hợp nhiều hoạt động thường ngày.', 189000, 149000, 2, 'images/product-02.webp', 'Mới', 'published', 50, now()),
  ('3', 'den-ban-minimal-light-3', '00000000-0000-4000-8000-000000000001', 'thiet-bi-gia-dung', 'Đèn bàn Minimal Light', 'Đèn bàn thiết kế gọn gàng, phù hợp góc học tập và làm việc.', 429000, 349000, 4, 'images/product-03.webp', 'Đề xuất', 'published', 50, now()),
  ('4', 'day-chuyen-hoa-nho-grace-4', '00000000-0000-4000-8000-000000000001', 'trang-suc', 'Dây chuyền hoa nhỏ Grace', 'Dây chuyền họa tiết hoa nhỏ, phong cách thanh lịch, dễ kết hợp trang phục.', 329000, 269000, 3, 'images/product-04.webp', 'Nổi bật', 'published', 50, now()),
  ('5', 'tui-deo-cheo-urban-mini-5', '00000000-0000-4000-8000-000000000001', 'balo-tui-vi', 'Túi đeo chéo Urban Mini', 'Túi đeo chéo kích thước nhỏ gọn, thích hợp đựng đồ dùng cá nhân khi di chuyển.', 379000, 315000, 3, 'images/product-05.webp', 'Được yêu thích', 'published', 50, now()),
  ('6', 'binh-giu-nhiet-sage-500ml-6', '00000000-0000-4000-8000-000000000001', 'thiet-bi-gia-dung', 'Bình giữ nhiệt Sage 500ml', 'Bình giữ nhiệt dung tích 500 ml, thuận tiện mang nước khi học tập hoặc làm việc.', 259000, 209000, 2, 'images/product-06.webp', 'Tiện dụng', 'published', 50, now()),
  ('7', 'tai-nghe-chup-tai-cozy-sound-7', '00000000-0000-4000-8000-000000000001', 'thiet-bi-gia-dung', 'Tai nghe chụp tai Cozy Sound', 'Tai nghe dạng chụp tai với thiết kế thoải mái, thích hợp nghe nhạc và học tập.', 699000, 579000, 4, 'images/product-07.webp', 'Đề xuất', 'published', 50, now()),
  ('8', 'vong-tay-bac-tinh-te-luna-8', '00000000-0000-4000-8000-000000000001', 'trang-suc', 'Vòng tay bạc tinh tế Luna', 'Vòng tay phong cách tối giản, có thể kết hợp cùng trang phục hằng ngày.', 299000, 245000, 3, 'images/product-08.webp', 'Nổi bật', 'published', 50, now()),
  ('9', 'vi-nu-ngan-simple-classic-9', '00000000-0000-4000-8000-000000000001', 'balo-tui-vi', 'Ví nữ ngắn Simple & Classic', 'Ví ngắn gập ba màu vàng champagne, vân da nhẹ, nhiều ngăn đựng thẻ và tiền, gọn trong túi xách.', 259000, 209000, 3, 'images/product-09.webp', 'Mới', 'published', 50, now()),
  ('10', 'balo-tron-daily-mau-kem-10', '00000000-0000-4000-8000-000000000001', 'balo-tui-vi', 'Balo trơn Daily màu kem', 'Balo dáng tối giản màu kem, ngăn chính rộng vừa laptop 14 inch, quai đeo êm vai khi đi học.', 349000, 289000, 3, 'images/product-10.webp', 'Được quan tâm', 'published', 50, now()),
  ('11', 'ao-thun-oversize-phoi-tay-raglan-11', '00000000-0000-4000-8000-000000000001', 'ao-thun', 'Áo thun oversize phối tay raglan', 'Áo thun form rộng màu kem phối tay màu be, vải cotton dày dặn, có tag trang trí ở gấu áo.', 199000, 159000, 3, 'images/product-11.webp', 'Đề xuất', 'published', 50, now()),
  ('12', 'ao-thun-in-hoa-tiet-star-mau-reu-12', '00000000-0000-4000-8000-000000000001', 'ao-thun', 'Áo thun in họa tiết Star màu rêu', 'Áo thun xanh rêu in họa tiết ngôi sao đỏ phong cách vintage, form suông dễ mặc.', 219000, 179000, 2, 'images/product-12.webp', 'Mới', 'published', 50, now()),
  ('13', 'ao-thun-den-in-hinh-metallica-13', '00000000-0000-4000-8000-000000000001', 'ao-thun', 'Áo thun đen in hình Metallica', 'Áo thun đen in hình ban nhạc Metallica, cổ tròn, cotton mềm, hợp phong cách đường phố.', 249000, 199000, 3, 'images/product-13.webp', 'Được yêu thích', 'published', 50, now()),
  ('14', 'quat-dung-5-canh-mau-trang-14', '00000000-0000-4000-8000-000000000001', 'thiet-bi-gia-dung', 'Quạt đứng 5 cánh màu trắng', 'Quạt đứng 5 cánh, chỉnh được độ cao và 3 tốc độ gió, chạy êm, hợp phòng ngủ và góc học tập.', 590000, 499000, 4, 'images/product-14.webp', 'Tiết kiệm', 'published', 50, now()),
  ('15', 'bong-tai-bac-hoa-tra-15', '00000000-0000-4000-8000-000000000001', 'trang-suc', 'Bông tai bạc hoa trà', 'Bông tai bạc tạo hình hoa trà nhiều lớp, đính đá nhỏ lấp lánh, kiểu dáng thanh lịch.', 289000, 239000, 3, 'images/product-15.webp', 'Nổi bật', 'published', 50, now()),
  ('16', 'nhan-doi-bac-tron-infinity-16', '00000000-0000-4000-8000-000000000001', 'trang-suc', 'Nhẫn đôi bạc trơn Infinity', 'Cặp nhẫn bạc trơn bản tròn, bề mặt đánh bóng, phù hợp làm quà tặng cho hai người.', 459000, 389000, 2, 'images/product-16.webp', 'Quà tặng', 'published', 50, now()),
  ('17', 'tai-nghe-khong-day-jbl-hop-sac-man-hinh-17', '00000000-0000-4000-8000-000000000001', 'thiet-bi-dien-tu', 'Tai nghe không dây JBL hộp sạc màn hình', 'Tai nghe true wireless JBL chống ồn, hộp sạc có màn hình cảm ứng để chỉnh nhạc và âm lượng.', 3990000, 3490000, 4, 'images/product-17.webp', 'Đề xuất', 'published', 50, now()),
  ('18', 'loa-bluetooth-mini-momoko-18', '00000000-0000-4000-8000-000000000001', 'thiet-bi-dien-tu', 'Loa bluetooth mini Momoko', 'Loa bluetooth nhỏ bằng lòng bàn tay, âm thanh rõ, pin dùng khoảng 4–5 giờ, dễ mang theo.', 159000, 119000, 4, 'images/product-18.webp', 'Tiết kiệm', 'published', 50, now()),
  ('19', 'loa-bluetooth-heavy-bass-den-led-19', '00000000-0000-4000-8000-000000000001', 'thiet-bi-dien-tu', 'Loa bluetooth Heavy Bass đèn LED', 'Loa bluetooth bass mạnh, đèn LED RGB đổi màu theo nhạc, có quai xách khi đi dã ngoại.', 390000, 329000, 3, 'images/product-19.webp', 'Được quan tâm', 'published', 50, now()),
  ('20', 'ban-phim-bluetooth-mong-mau-trang-20', '00000000-0000-4000-8000-000000000001', 'thiet-bi-dien-tu', 'Bàn phím bluetooth mỏng màu trắng', 'Bàn phím không dây mỏng nhẹ, phím bấm êm, kết nối bluetooth với laptop, máy tính bảng và điện thoại.', 590000, 499000, 3, 'images/product-20.webp', 'Mới', 'published', 50, now()),
  ('21', 'kem-chong-nang-sunplay-skin-aqua-tone-up-21', '00000000-0000-4000-8000-000000000001', 'sac-dep', 'Kem chống nắng Sunplay Skin Aqua Tone Up', 'Tinh chất chống nắng nâng tông SPF50+ PA++++, kết cấu mỏng nhẹ, dùng hằng ngày dưới lớp trang điểm. Tuýp 50 g.', 145000, 115000, 3, 'images/product-21.webp', 'Nổi bật', 'published', 50, now()),
  ('22', 'mieng-dan-mun-derma-angel-ban-ngay-12-mieng-22', '00000000-0000-4000-8000-000000000001', 'sac-dep', 'Miếng dán mụn Derma Angel ban ngày (12 miếng)', 'Miếng dán mụn trong suốt dùng ban ngày, mỏng gần như vô hình, có thể trang điểm đè lên.', 49000, 35000, 5, 'images/product-22.webp', 'Tiết kiệm', 'published', 50, now()),
  ('23', 'kem-che-khuyet-diem-make-up-for-ever-ultra-hd-23', '00000000-0000-4000-8000-000000000001', 'sac-dep', 'Kem che khuyết điểm Make Up For Ever Ultra HD', 'Kem che khuyết điểm dạng lỏng, che phủ tốt, hoàn thiện tự nhiên cho quầng thâm và vết đỏ.', 690000, 590000, 3, 'images/product-23.webp', 'Đề xuất', 'published', 50, now()),
  ('24', 'son-thoi-li-rosy-nude-24', '00000000-0000-4000-8000-000000000001', 'sac-dep', 'Son thỏi lì Rosy Nude', 'Son thỏi chất lì mềm môi, sắc hồng đất tự nhiên, vỏ son màu nâu trầm sang trọng.', 199000, 159000, 3, 'images/product-24.webp', 'Mới', 'published', 50, now())
on conflict (id) do update set
  slug = excluded.slug, category_id = excluded.category_id, name = excluded.name, description = excluded.description,
  retail_price = excluded.retail_price, group_price = excluded.group_price, min_members = excluded.min_members,
  image_path = excluded.image_path, badge = excluded.badge;
-- Lưu ý: khi chạy lại, seed KHÔNG ghi đè trạng thái (status) và tồn kho đang có trên database.

-- Voucher mẫu cho demo (cần migration 20261208000200). Chạy lại không reset lượt đã dùng.
do $$ begin if to_regclass('public.vouchers') is not null then
  insert into public.vouchers (code, description, kind, value, max_discount, min_order, audience, ends_at, usage_limit, per_user_limit) values
    ('WEBUY10', 'Giảm 10% tối đa 30.000đ cho đơn từ 200.000đ', 'percent', 10, 30000, 200000, 'all', now() + interval '180 days', 500, 1),
    ('GIAM20K', 'Giảm 20.000đ cho đơn từ 150.000đ', 'fixed', 20000, null, 150000, 'all', now() + interval '180 days', 300, 2),
    ('BANMOI50K', 'Khách mới: giảm 50.000đ cho đơn từ 300.000đ', 'fixed', 50000, null, 300000, 'new_customer', now() + interval '180 days', 200, 1)
  on conflict (code) do nothing;
end if; end $$;

commit;
