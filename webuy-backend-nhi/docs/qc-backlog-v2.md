# WeBuy – Bổ sung theo QC Backlog (v2)

Tài liệu mô tả phần đã bổ sung theo file `WeBuy_QC_Backlog_Phat_Trien.docx` và cách triển khai.

## 1. Thứ tự chạy migration trên Supabase

1. 8 migration cũ (`20261129000100` … `20261129001200`).
2. `20261208000100_qc_catalog_groups_social.sql` – catalog nâng cao, Group Hub cloud, wishlist, đánh giá.
3. `20261208000200_qc_checkout_coins_admin.sql` – vận chuyển, voucher, ví Xu/ledger, điểm danh + game chống gian lận, checkout server, thanh toán sandbox, fulfillment, Admin RPC.
4. `seed.sql` (sinh lại bằng `node supabase/scripts/build-seed.mjs`): 24 sản phẩm / 6 danh mục + 3 voucher mẫu `WEBUY10`, `GIAM20K`, `BANMOI50K`.

```bash
supabase db push            # hoặc dán từng file vào SQL Editor theo thứ tự trên
psql "$DB_URL" -f supabase/seed.sql
```

## 2. Edge Function thanh toán sandbox

```bash
supabase secrets set WEBUY_PAYMENT_SECRET=<chuoi-ngau-nhien-dai>
supabase functions deploy payment-sandbox
```

Lưu cùng secret vào DB (bảng không cấp quyền cho client):

```sql
insert into public.payment_provider_secrets(provider, secret)
values ('sandbox', '<chuoi-ngau-nhien-dai>')
on conflict (provider) do update set secret = excluded.secret;
```

Luồng: `place_order` → `create_payment` → trang `payment-sandbox.html` → Edge Function ký HMAC-SHA256 `event_id|payment_id|amount|status` → `payment_callback` (chỉ service_role) kiểm tra chữ ký, chống replay, khớp số tiền → `mark_order_paid`.

## 3. Tạo tài khoản Admin

```sql
update public.profiles set role = 'admin' where id = '<uuid-user>';
```

Sau đó mở `admin.html`. Ở chế độ mock (không cấu hình Supabase), Admin Center chạy trên dữ liệu localStorage và hiện nhãn DEMO.

## 4. Trang / file mới

| File | Nội dung |
| --- | --- |
| `admin.html`, `js/admin.js` | Admin Center: dashboard, đơn, sản phẩm, danh mục, voucher, nhóm, người dùng, đánh giá |
| `payment-sandbox.html`, `js/payment-sandbox.js` | Cổng thanh toán sandbox |
| `js/commerce-extras.js` | Phí ship theo vùng, voucher local, đã xem gần đây, đã mua, gợi ý trong giỏ, đánh giá trên trang chi tiết |
| `js/groups-hub.js` | Group Hub đọc từ cloud + Smart Group Match (top 3 kèm giải thích) |
| `css/qc-v2.css` | Giao diện cho các khối mới |
| `supabase/functions/payment-sandbox/index.ts` | Edge Function ký callback |
| `supabase/tests/pglite/` | 98 kiểm thử backend chạy trên Postgres nhúng |

## 5. Quy tắc tính giá

Tiền hàng → trừ voucher → trừ Xu (1 Xu = 100đ, tối thiểu 10 Xu, tối đa 10% tiền hàng) → cộng phí ship theo vùng (miễn phí khi tiền hàng sau giảm đạt ngưỡng). Hủy/hoàn đơn tự hoàn Xu (`order-refund:<id>`, chỉ một lần) và trả lượt voucher.

## 6. Chạy kiểm thử backend

```bash
cd webuy-backend-nhi/supabase/tests/pglite
npm install
npm test        # 98 kiểm thử RPC
npm run rerun   # chạy migration 2 lần để kiểm tra idempotent
```

## 7. Giới hạn còn lại

- Chưa deploy lên project Supabase thật và chưa chạy E2E trên staging (cần URL/anon key của nhóm).
- Cổng thanh toán thật (VNPay/MoMo sandbox) cần GV duyệt; hiện dùng sandbox nội bộ có ký HMAC.
- Kiểm thử đồng thời (nhiều kết nối) chưa chạy được vì PGlite chỉ có 1 kết nối; đã dùng khóa hàng, advisory lock và unique key để chặn race.
- Rate limit nên đặt ở gateway (Supabase/Cloudflare), vì giới hạn trong transaction bị rollback cùng lỗi.
