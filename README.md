# WeBuy | Website thương mại điện tử mua chung

**Môn Phát triển ứng dụng thương mại điện tử**  
Đại học Kinh tế TP. Hồ Chí Minh (UEH)  
Khoa Công nghệ thông tin kinh doanh  
Học phần **26C1INF50902701** — **Nhóm 07**  
Giảng viên hướng dẫn **TS. Nguyễn Mạnh Tuấn**

[Truy cập WeBuy](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/index.html) · [Mã nguồn](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project) · [Hướng dẫn sử dụng](#tai-lieu-su-dung) · [Hướng dẫn chạy dự án](#phat-trien)

## Lý do chọn đề tài

Một người muốn mua bình giữ nhiệt với giá sỉ thường phải tự tìm người mua cùng, hỏi giá nhiều cửa hàng rồi theo dõi ai đã thanh toán. Khi trao đổi qua nhiều nhóm chat, người mua khó biết nhóm còn bao nhiêu suất và mức giá nào đã được chốt.

WeBuy đưa các bước này lên cùng một website. Người mua có thể tham gia nhóm đã có sản phẩm hoặc nêu nhu cầu để các cửa hàng cạnh tranh bằng báo giá.

## Mô tả và mục tiêu dự án

### Mô tả

WeBuy hỗ trợ hai cách mua theo nhóm.

- **Mua chung theo sản phẩm.** Người mua so sánh giá lẻ với giá nhóm, xem số người còn thiếu và thời hạn, sau đó tạo nhóm hoặc tham gia nhóm đang mở.
- **Đấu giá ngược.** Người mua đưa ra sản phẩm cần mua, quy mô nhóm, khu vực, giá mục tiêu và thời hạn. Người bán chọn sản phẩm của cửa hàng để báo giá. Khi người mua chọn phương án và hệ thống trả về nhóm mua, họ có thể xem nhóm hoặc thanh toán suất của mình.

### Mục tiêu

- Giúp người mua thấy rõ số tiền tiết kiệm và điều kiện hưởng giá nhóm trước khi đặt hàng.
- Giúp cửa hàng tiếp nhận nhu cầu mua số lượng lớn, báo giá và theo dõi đơn thuộc cửa hàng.
- Giúp quản trị viên theo dõi giao dịch, xử lý phản hồi và quản lý quyền của từng tài khoản.

### Tác giả và phân công

| Thành viên | Phạm vi phụ trách chính |
|---|---|
| Cao Thị Tuyết Hoa | Phân tích mô hình mua chung, tạo nhóm, tham gia nhóm và kiểm thử luồng mua chung |
| Phạm Tiến Hưng | Trang chủ, danh mục, tìm kiếm, lọc và sắp xếp sản phẩm |
| Nguyễn Văn Kiên | Chi tiết sản phẩm, giỏ hàng, đặt hàng và quản lý đơn |
| Nguyễn Trần Bảo Nhi | Kiến trúc hệ thống, cơ sở dữ liệu, mô hình xử lý và tích hợp giao diện với máy chủ |
| Lê Hồng Phương | Đăng ký, đăng nhập, hồ sơ, địa chỉ nhận hàng và trải nghiệm khách hàng |
| Phạm Văn Thắng | Kênh người bán, trang quản trị, quản lý cửa hàng, sản phẩm và phân quyền |
| Nguyễn Hiếu Minh Tuệ | Thanh toán, vận chuyển, khuyến mãi, Xu WeBuy, kiểm thử tích hợp và tài liệu sử dụng |

[Xem lịch sử đóng góp trên GitHub](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project/graphs/contributors)

## Kiến thức áp dụng

- Phân tích yêu cầu, phân quyền theo vai trò và mô hình hóa quan hệ giữa người dùng, cửa hàng, sản phẩm, nhóm mua và đơn hàng.
- Xử lý sự kiện, kiểm tra biểu mẫu, gọi API bất đồng bộ và cập nhật từng phần giao diện bằng JavaScript.
- Dùng khóa ngoại, ràng buộc dữ liệu, hàm PostgreSQL và chính sách bảo mật theo hàng (RLS) để kiểm soát thao tác với dữ liệu.
- Dùng CSS Grid, Flexbox, media query và hiệu ứng chuyển động có hỗ trợ tùy chọn giảm chuyển động.

## Triển khai

| Điểm truy cập | Cách sử dụng |
|---|---|
| [Trang chủ](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/index.html) | Xem bảng tin, danh mục, sản phẩm nổi bật và hướng dẫn mua chung |
| [Sản phẩm](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/products.html) | Tìm kiếm, lọc, so sánh và mở chi tiết sản phẩm |
| [Nhóm mua](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/groups.html) | Tìm nhóm theo nhu cầu, xem tiến độ, chia sẻ và tham gia nhóm |
| [Đấu giá ngược](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/reverse-bidding.html) | Tạo yêu cầu, gửi báo giá và chọn phương án |
| [Kênh người bán](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/seller-center.html) | Quản lý cửa hàng bằng tài khoản người bán |
| [Trang quản trị](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/admin.html) | Đăng nhập bằng tài khoản có quyền quản trị |

GitHub Pages phục vụ các tệp giao diện. Trình duyệt kết nối với Supabase để xác thực và truy xuất dữ liệu. Các tác vụ tích hợp như tính phí vận chuyển và tạo yêu cầu thanh toán sử dụng Edge Functions. **VNPAY Sandbox và GHN thử nghiệm phục vụ minh họa trong đồ án.**

## Nền tảng xây dựng

| Thành phần | Công nghệ và mã nguồn |
|---|---|
| Giao diện | HTML, CSS, JavaScript, [bảng màu và kiểu chữ](css/tokens.css) |
| Kết nối dữ liệu | [Cấu hình môi trường](js/api-config.js), [lớp gọi API](js/api-client.js) |
| Dữ liệu và tài khoản | Supabase Auth, PostgreSQL, Storage, [các bản cập nhật cơ sở dữ liệu](webuy-backend-nhi/supabase/migrations/) |
| Dịch vụ tích hợp | [Supabase Edge Functions](webuy-backend-nhi/supabase/functions/) cho vận chuyển, thanh toán, trợ lý WeBy và tìm kiếm bằng hình ảnh |

## Chuẩn lập trình

- Đặt tên tệp theo chức năng. Tách cấu trúc HTML, định dạng CSS và xử lý sự kiện JavaScript.
- Dùng tiếng Việt cho nội dung giao diện, hướng dẫn người dùng và chú thích giải thích nghiệp vụ. Giữ nguyên tên hàm và tham số của các API tích hợp.
- Kiểm tra dữ liệu ở biểu mẫu và kiểm tra lại quyền ở phía máy chủ. Chỉ dùng khóa công khai của Supabase trong trình duyệt.
- Ghi thay đổi cấu trúc dữ liệu bằng migration có thứ tự thời gian. Không đưa mật khẩu, khóa bí mật hoặc thông tin thanh toán thật lên GitHub.

## Tài liệu thiết kế

Báo cáo cuối kỳ trình bày lý do chọn đề tài ở Chương 1, phân tích Pinduoduo, Hotdeal.vn và Groupon ở mục 2.1, mô hình dữ liệu ở phụ lục MR02 và các phần phát triển ở Chương 3 cùng phụ lục MR05.

| Màn hình | Nội dung thiết kế | Giao diện triển khai |
|---|---|---|
| Trang chủ | Banner, danh mục tương tác, bảng tin và sản phẩm nổi bật | [Trang chủ](index.html) |
| Chi tiết sản phẩm | Giá lẻ, giá nhóm, tiến độ và điều kiện tham gia | [Chi tiết](product-detail.html) |
| Giỏ hàng | Số lượng, lựa chọn sản phẩm, nhóm mua và tạm tính | [Giỏ hàng](cart.html) |

<a id="phat-trien"></a>

## Tài liệu cho nhà phát triển

### Chạy giao diện trên máy cá nhân

Cài Git và Python 3, sau đó chạy các lệnh sau trong Terminal.

```bash
git clone https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project.git
cd ueh-ecommerce-webuy-project
python -m http.server 8000 --bind 127.0.0.1
```

Mở [trang chủ trên máy cá nhân](http://127.0.0.1:8000/index.html). Có thể dùng Live Server trong VS Code tại thư mục chứa `index.html`.

**Lưu ý về dữ liệu** — Bản cấu hình trong kho mã nguồn dùng chế độ `supabase` và trỏ tới Supabase Cloud. Chạy giao diện tại localhost vẫn có thể ghi dữ liệu vào dự án chung. Muốn thử nghiệm độc lập, hãy dùng URL và khóa publishable của môi trường thử nghiệm trong bản cấu hình cá nhân. Không chạy lại migration hoặc seed trên dự án chung khi chỉ cần mở giao diện.

### Tra cứu phần mở rộng và cách kiểm tra

| Chức năng | Mã nguồn | Kết quả cần kiểm tra |
|---|---|---|
| Bảng tin và hiệu ứng mở đầu | [Bảng tin](js/home-bulletin.js), [mở đầu](js/entrance.js), [trang chủ](js/home.js) | Mở nội dung từ bảng tin, thử bỏ qua phần mở đầu và bật giảm chuyển động |
| Mua chung | [Nhóm mua](groups.html), [API](js/api-client.js) | Hai tài khoản cùng xem một nhóm, kiểm tra số suất sau khi tham gia |
| Đấu giá ngược | [Luồng báo giá](js/reverse-bidding.js) | So sánh giá khách đề xuất với giá của cửa hàng, kiểm tra đường dẫn thanh toán khi đã có nhóm |
| Hỏi đáp chính sách | [Hỏi đáp](js/policy-qa.js), [quản trị](js/admin.js) | Gửi câu hỏi, trả lời bằng tài khoản quản trị, kiểm tra chuông và tải lại trang |
| Cộng đồng | [Giao diện](js/about-community.js), [bảng và hàm SQL](webuy-backend-nhi/supabase/migrations/20261216000100_hung_dynamic_pages.sql) | Bình chọn góp ý, duyệt cảm nhận, gửi và phản hồi liên hệ |
| Thanh toán và giao hàng | [Đặt hàng](checkout.html), [theo dõi đơn](order-payment.html) | Kiểm tra phí giao hàng và trạng thái đơn sau khi quay về từ cổng thanh toán thử nghiệm |

Mở [trang kiểm thử trình duyệt](tests/test-runner.html) qua máy chủ cục bộ để chạy các ca kiểm thử có sẵn. Kiểm tra riêng các luồng nhiều tài khoản và dịch vụ bên ngoài. [Tài liệu API mua chung](docs/backend-contract.md) mô tả các trạng thái của nhóm.

<a id="tai-lieu-su-dung"></a>

## Tài liệu cho người dùng cuối

### Khách và người mua

1. Mở **Sản phẩm**, chọn danh mục hoặc tìm bằng tên hay hình ảnh. Mở một sản phẩm để xem mức tiết kiệm khi mua chung.
2. Đăng nhập, chọn nhóm còn suất hoặc tạo nhóm mới. Có thể chia sẻ liên kết để mời người khác cùng mua.
3. Kiểm tra địa chỉ nhận hàng, phí vận chuyển, voucher, Xu và tổng tiền trước khi xác nhận.
4. Mở [Đơn hàng](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/order-payment.html) để xem kết quả thanh toán và theo dõi giao hàng.

### Người bán

Vào **Kênh người bán** để quản lý hồ sơ cửa hàng, đăng sản phẩm, kiểm tra tồn kho và xử lý đơn. Trong **Đấu giá ngược**, chọn yêu cầu còn hạn, xem khu vực và giá mục tiêu, chọn sản phẩm của cửa hàng rồi gửi báo giá.

### Quản trị viên

Vào **Trang quản trị** để xem thống kê, phân quyền người dùng, quản lý danh mục, sản phẩm, nhóm, đơn hàng, thanh toán, vận chuyển, voucher và Xu. Mục **Đấu giá ngược** cho phép xem các yêu cầu gần nhất và đóng yêu cầu đang mở. Mục **Hỏi đáp & cộng đồng** dùng để trả lời, duyệt cảm nhận và cập nhật trạng thái góp ý.

## Kênh truyền thông

- [Bảng tin WeBuy](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/index.html#ban-tin) giới thiệu các cơ hội mua chung và yêu cầu báo giá.
- [Hỏi đáp – Chính sách](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/policy.html#hoi-dap) tiếp nhận câu hỏi và hiển thị câu trả lời của WeBuy.

## Đóng góp ý kiến

Gửi đề xuất tính năng, bình chọn hoặc liên hệ nhóm tại [Cộng đồng WeBuy](https://kiennguyen1504.github.io/ueh-ecommerce-webuy-project/about.html#cong-dong). Khi báo lỗi kỹ thuật qua [GitHub Issues](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project/issues), vui lòng ghi trang gặp lỗi, thiết bị, các bước thực hiện, kết quả mong đợi và kết quả thực tế. Che thông tin cá nhân trong ảnh chụp màn hình.

## Lời cảm ơn

Nhóm 07 cảm ơn TS. Nguyễn Mạnh Tuấn đã hướng dẫn nhóm xây dựng và hoàn thiện WeBuy trong học phần Phát triển ứng dụng thương mại điện tử.

## Danh sách lỗi và giới hạn đã biết

| Tình huống | Trạng thái hoặc cách xử lý |
|---|---|
| Không lấy được báo phí GHN | Kiểm tra kết nối dịch vụ thử nghiệm hoặc chọn phương án tính phí theo khu vực nếu có |
| Trang quản trị người dùng | Có thể thay đổi vai trò. Chưa hỗ trợ khóa tài khoản hoặc xem lịch sử hoạt động từng tài khoản |
| Quản lý người bán | Admin có thể duyệt, đình chỉ hoặc mở lại từng shop sau khi áp dụng [migration duyệt gian hàng](webuy-backend-nhi/supabase/migrations/20261219000100_webuy_store_moderation.sql). Script được lưu trong GitHub, chưa áp dụng lên Supabase Cloud. Shop cũ giữ trạng thái hoạt động, shop mới chờ duyệt. Khi được mở lại, shop cần đăng lại sản phẩm đã ẩn. |
| Báo cáo CSV | Admin xuất chỉ số theo kỳ trên trang Tổng quan. Kênh người bán tính tiền hàng trước giảm giá, không gồm vận chuyển, chỉ tính đơn PAID và PAID_DEMO trong tối đa 100 đơn mới nhất. |
| Chạy trên hai tài khoản trong cùng trình duyệt | Dùng hai hồ sơ trình duyệt riêng để tránh dùng chung phiên đăng nhập |

[Hướng dẫn các phiên bản trước và các ca kiểm tra thủ công](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project/blob/53b801b70f184ab9c65a21c96df365dffad71764/README.md)
