# Kiểm tra đơn đã thanh toán nhưng chưa có mã GHN

## Tra cứu đơn

Trong Admin WeBuy, chọn **Vận chuyển → Bỏ lọc**, tìm theo tên người nhận rồi đối chiếu thời gian và tổng đơn. Mã WB là mã đơn WeBuy. GHN cấp một mã khác sau khi nhận yêu cầu tạo vận đơn.

Quản trị viên cơ sở dữ liệu có thể dùng [truy vấn chỉ đọc](../webuy-backend-nhi/supabase/tests/pglite/ghn-pending.sql) để xem 50 đơn đã thanh toán gần nhất có thông tin GHN và còn thiếu mã. Không cần biết trước mã WB. Không gửi thông tin khách hoặc khóa API để báo lỗi.

| Kết quả | Cách xử lý |
| --- | --- |
| WAITING_GROUP | Chờ đủ thành viên thanh toán ở tất cả nhóm trong đơn. |
| WAYBILL_BUSY | Đợi lần xử lý đang chạy kết thúc. Khóa tạo mã có hạn 60 giây. |
| NO_ATTEMPT_RECORDED | Xem nhật ký vnpay-gateway hoặc payment-sandbox và create-shipment theo thời điểm trả tiền. |
| INVALID_ADDRESS, CHECK_ADDRESS, INVALID_PARCEL | Kiểm tra địa chỉ nhận, kho gửi hoặc thông số kiện hàng đã lưu khi đặt đơn. |
| GHN_AUTH, STAGING_REQUIRED | Quản trị viên kiểm tra cấu hình GHN thử nghiệm của hàm tạo vận đơn. |
| GHN_REJECTED, GHN_UNAVAILABLE | Kiểm tra phản hồi từ hãng. Dùng nút kiểm tra vận đơn khi dịch vụ hoạt động lại. |
| SAVE_FAILED, INVALID_SHIPMENT, CLAIM_FAILED | Đối chiếu mã WB với GHN và kiểm tra nhật ký ghi nhận mã trước khi xử lý tiếp. |
| CHECK_MANUAL_TRANSITION | Đơn đã qua bước chờ lấy hàng. Đối soát thủ công với hãng trước khi xử lý. |

Đơn giao theo vùng không có địa chỉ GHN dùng quy trình giao nội bộ. Đơn có địa chỉ GHN vẫn đi qua bước tạo vận đơn kể cả khi báo giá dùng phí dự phòng. Không thu lại tiền để lấy mã.

## Chuyển trạng thái

WeBuy tự ghi nhận thanh toán đã xác minh và yêu cầu tạo mã khi đủ điều kiện. Sau khi có mã, shop hoặc Admin xác nhận từng bước giao trong WeBuy, hoặc người có quyền bấm **Đồng bộ GHN** để đọc trạng thái hãng. Khi trang đang hiển thị, giao diện kiểm tra thay đổi trong WeBuy mỗi 15 giây. Hệ thống không tự đánh dấu đã giao theo thời gian.

## Phạm vi phát hành

GitHub Pages phục vụ giao diện. Hai hàm `create-shipment`, `ghn-shipping` và [migration kiểm tra mã trước khi giao](../webuy-backend-nhi/supabase/migrations/20261214000200_guard_ghn_dispatch.sql) có quy trình triển khai Supabase riêng. Migration không sửa đơn cũ. Bộ thử P1-10 dùng cơ sở dữ liệu trong bộ nhớ và dịch vụ giả lập trên máy cục bộ.

Tài liệu GHN về [tạo đơn](https://developer.ghn.vn/vi/docs/order/create), [tra theo mã shop](https://developer.ghn.vn/vi/docs/order/info-by-client-code) và [đọc trạng thái](https://developer.ghn.vn/vi/docs/order/info).
