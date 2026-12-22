-- Cờ ẩn báo giá của đấu giá ngược. Cột này đã có trên Supabase (boolean, mặc định false)
-- nhưng chưa có migration nào tạo; các hàm webuy_bids (17/12) và public_bid_highlights (19/12) dùng nó.
-- "if not exists": chạy trên cơ sở dữ liệu đang có cột thì không thay đổi gì.
alter table public.seller_offers add column if not exists hidden boolean not null default false;
