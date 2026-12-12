# BUG-03 và P2-04..05

Chạy từ thư mục gốc của dự án với Node.js 22 trở lên. Các lệnh dùng PGlite trong bộ nhớ và jsdom với API mô phỏng. Không cần khóa, không kết nối đến dữ liệu thật.

```sh
npm install --prefix tests/thang --no-save --package-lock=false @electric-sql/pglite@0.6.3 jsdom@26.1.0
node tests/thang/db.mjs
node tests/thang/ui.mjs
```

Trước khi đưa lên web, đối chiếu cấu trúc Supabase với các migration hiện có. Chỉ áp dụng migration mới 20261213000100_thang_reverse_bidding.sql nếu dự án chưa có bảng cùng tên. Không chạy tệp giả lập trong tests trên Supabase. Kiểm tra bằng hai tài khoản riêng (người mua và người bán có cửa hàng). Mở lại tab so sánh để tải báo giá mới. Chốt báo giá khóa yêu cầu, không tạo đơn thanh toán.

Ví sử dụng RPC có sẵn. Gom nhóm dùng memory (0–8 nhóm), Vịt bay dùng catch (0–30 kệ). Máy chủ giới hạn điểm và lượt, chưa xác minh diễn biến chơi. Không nhập số dư demo vào ví thật.
