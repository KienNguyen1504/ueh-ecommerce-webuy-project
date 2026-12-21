# WeBuy | Website thương mại điện tử mua chung

**Môn học: Phát triển ứng dụng thương mại điện tử**  
Đại học Kinh tế TP. Hồ Chí Minh (UEH)  
Khoa Công nghệ thông tin kinh doanh  
Học phần: **26C1INF50902701** - **Nhóm 07**  
Giảng viên hướng dẫn: **TS. Nguyễn Mạnh Tuấn**

[Truy cập WeBuy](https://ueh-ecommerce-webuy-project.vercel.app/index.html) - [Mã nguồn](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project) - [Hướng dẫn sử dụng](#tai-lieu-su-dung) - [Hướng dẫn chạy dự án](#phat-trien)

## Ý tưởng dự án

WeBuy là nền tảng thương mại điện tử được phát triển theo mô hình mua chung, kết nối những người tiêu dùng có cùng nhu cầu để hình thành nhóm mua hàng, từ đó tận dụng lợi thế về số lượng nhằm tiếp cận mức giá ưu đãi hơn.

Thay vì chỉ mua hàng theo mức giá do người bán đưa ra, WeBuy cho phép người mua chủ động tạo nhóm, tìm kiếm những người có cùng nhu cầu, đề xuất mức giá mong muốn và tiếp nhận báo giá cạnh tranh từ nhiều cửa hàng thông qua cơ chế đấu giá ngược.

Dự án hướng đến xây dựng một hệ sinh thái thương mại điện tử có tính cộng đồng, kết hợp mua sắm, kết nối người dùng, trí tuệ nhân tạo và trò chơi hóa trải nghiệm, đồng thời tạo thêm cơ hội tiếp cận khách hàng và tiêu thụ sản phẩm cho người bán.

## Lý do chọn đề tài

Nhóm lựa chọn phát triển WeBuy xuất phát từ những nhu cầu thực tiễn của thị trường thương mại điện tử và mong muốn xây dựng một giải pháp có giá trị ứng dụng, thay vì chỉ tái hiện mô hình mua bán trực tuyến truyền thống.

**_- Nhu cầu tiết kiệm chi phí:_** Người tiêu dùng ngày càng quan tâm đến giá cả và hiệu quả chi tiêu, đặc biệt là sinh viên, người trẻ và các hộ gia đình.

**_- Khai thác sức mạnh mua chung:_** Việc tập hợp những người có cùng nhu cầu giúp gia tăng khả năng thương lượng về giá và tạo lợi ích cho cả người mua lẫn người bán.

**_- Tăng tính chủ động cho khách hàng:_** Cơ chế đấu giá ngược cho phép người mua đề xuất nhu cầu và mức giá mục tiêu, đồng thời tạo môi trường cạnh tranh giữa các cửa hàng.

**_- Ứng dụng công nghệ vào trải nghiệm mua sắm:_** Smart Group Match, Trợ lý WeBuy và tìm kiếm bằng hình ảnh giúp người dùng tiếp cận sản phẩm và nhóm mua phù hợp thuận tiện hơn.

_**- Tăng tính kết nối và tương tác:**_ Chat nhóm, chia sẻ nhóm mua, chương trình tích Xu, mini game và cộng đồng góp ý giúp nâng cao mức độ gắn kết với nền tảng.

_**- Tính thực tiễn trong phát triển hệ thống:**_ Dự án mô phỏng tương đối đầy đủ quy trình vận hành thương mại điện tử, từ quản lý sản phẩm, tài khoản, nhóm mua đến thanh toán, vận chuyển và quản trị hệ thống.

_**- Vận dụng kiến thức liên ngành:**_ Kết hợp phân tích nghiệp vụ, thiết kế UI/UX, lập trình Front-end, Back-end, cơ sở dữ liệu, tích hợp API và triển khai website.

Thông qua WeBuy, nhóm mong muốn chứng minh rằng thương mại điện tử không chỉ là hoạt động mua bán trực tuyến, mà còn có thể trở thành một nền tảng kết nối nhu cầu, tối ưu chi phí và tạo ra giá trị chung cho cộng đồng người tiêu dùng.

## Mô tả và mục tiêu dự án

### Mô tả

WeBuy là website thương mại điện tử theo mô hình **mua chung** (group buying). Nhiều người mua cùng đặt một sản phẩm để hưởng mức giá nhóm thấp hơn giá lẻ khi nhóm đạt đủ số thành viên trong thời hạn quy định. Nếu hết hạn mà nhóm chưa đủ người, hệ thống hoàn lại số tiền đã thanh toán cho các thành viên.

Hệ thống hỗ trợ hai hình thức mua theo nhóm:

- **Mua chung theo sản phẩm.** Người mua so sánh giá lẻ với giá nhóm, xem số suất còn thiếu và thời hạn của nhóm, sau đó tạo nhóm mới hoặc tham gia nhóm đang mở.
- **Đấu giá ngược.** Người mua đăng yêu cầu gồm sản phẩm cần mua, quy mô nhóm, khu vực nhận hàng, giá mục tiêu và thời hạn nhận báo giá. Các cửa hàng gửi báo giá bằng sản phẩm của mình. Người mua so sánh và chọn một phương án; hệ thống tạo nhóm mua theo giá đã chọn để các thành viên thanh toán.

Hệ thống có ba nhóm người dùng, mỗi nhóm được phân quyền riêng:

| Vai trò | Chức năng chính |
|---|---|
| Người mua | Tìm kiếm và lọc sản phẩm, tạo hoặc tham gia nhóm, đặt hàng, thanh toán, theo dõi đơn, dùng Xu WeBuy và voucher, gửi đánh giá, đặt câu hỏi chính sách, đăng yêu cầu đấu giá ngược |
| Người bán | Quản lý hồ sơ cửa hàng, đăng và cập nhật sản phẩm, theo dõi nhóm mua và đơn hàng của cửa hàng, gửi báo giá cho yêu cầu đấu giá ngược |
| Quản trị viên | Phân quyền tài khoản, quản lý danh mục, sản phẩm, nhóm, đơn hàng, thanh toán, vận chuyển, voucher và Xu, trả lời hỏi đáp, duyệt cảm nhận cộng đồng |

Ngoài các chức năng cốt lõi, WeBuy tích hợp Smart Group Match (gợi ý nhóm theo ngân sách, khu vực và danh mục), Trợ lý WeBuy, tìm kiếm sản phẩm bằng hình ảnh, chat nhóm và chia sẻ nhóm mua.

Về kiến trúc, giao diện được xây dựng bằng HTML, CSS và JavaScript thuần. Dữ liệu, xác thực và phân quyền do Supabase đảm nhiệm (PostgreSQL, Supabase Auth, Storage, chính sách bảo mật theo hàng). Các tác vụ cần bảo mật hoặc kết nối dịch vụ ngoài như tính phí vận chuyển và tạo yêu cầu thanh toán chạy bằng Supabase Edge Functions. Thanh toán dùng VNPAY Sandbox và vận chuyển dùng GHN thử nghiệm, nên không phát sinh giao dịch hay đơn giao hàng thật.

### Mục tiêu

**Mục tiêu tổng quát:** xây dựng một website thương mại điện tử mua chung hoàn chỉnh về quy trình nghiệp vụ, từ tìm sản phẩm, hình thành nhóm, thanh toán, vận chuyển đến quản trị, qua đó vận dụng kiến thức của học phần Phát triển ứng dụng thương mại điện tử vào một sản phẩm cụ thể.

**Mục tiêu cụ thể:**

- Giúp người mua thấy rõ mức tiết kiệm, số suất còn thiếu và điều kiện hưởng giá nhóm trước khi đặt hàng.
- Cho phép người mua chủ động nêu nhu cầu và giá mục tiêu, đồng thời tạo môi trường để nhiều cửa hàng cạnh tranh báo giá.
- Giúp cửa hàng tiếp nhận nhu cầu mua số lượng lớn, báo giá, quản lý sản phẩm và theo dõi đơn thuộc cửa hàng.
- Giúp quản trị viên theo dõi giao dịch, xử lý phản hồi và kiểm soát quyền của từng tài khoản.
- Bảo đảm tính nhất quán của dữ liệu nhóm, suất, tồn kho và đơn hàng bằng ràng buộc cơ sở dữ liệu, hàm PostgreSQL và chính sách bảo mật theo hàng (RLS).
- Xây dựng giao diện responsive, có hỗ trợ điều hướng bằng bàn phím và tùy chọn giảm chuyển động.

**Phạm vi:** dự án phục vụ mục đích học tập. Thanh toán và vận chuyển chạy ở môi trường thử nghiệm nên không phát sinh giao dịch hoặc đơn giao hàng thật.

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

_**Lưu ý:** Bảng phân công chỉ thể hiện nhiệm vụ và phạm vi phụ trách chính của từng thành viên, trong quá trình thực hiện mỗi nhiệm vụ đều có sự phối hợp, hỗ trợ và đóng góp từ các thành viên khác nhằm đảm bảo chất lượng chung của dự án._

## Kiến thức áp dụng

- Phân tích yêu cầu, phân quyền theo vai trò và mô hình hóa quan hệ giữa người dùng, cửa hàng, sản phẩm, nhóm mua và đơn hàng.
- Xử lý sự kiện, kiểm tra biểu mẫu, gọi API bất đồng bộ và cập nhật từng phần giao diện bằng JavaScript.
- Dùng khóa ngoại, ràng buộc dữ liệu, hàm PostgreSQL và chính sách bảo mật theo hàng (RLS) để kiểm soát thao tác với dữ liệu.
- Dùng CSS Grid, Flexbox, media query và hiệu ứng chuyển động có hỗ trợ tùy chọn giảm chuyển động.

## Triển khai

Website đã được triển khai trực tuyến tại **[https://ueh-ecommerce-webuy-project.vercel.app](https://ueh-ecommerce-webuy-project.vercel.app)**. Phần giao diện tĩnh (HTML, CSS, JavaScript) được phục vụ bằng Vercel. Vercel được kết nối trực tiếp với kho mã nguồn GitHub: mỗi khi có commit mới trên nhánh `main`, Vercel tự động triển khai lại, nên website luôn khớp với mã nguồn mới nhất. Dữ liệu và xác thực chạy trên Supabase Cloud.

### Kiến trúc triển khai

| Lớp | Vai trò | Công nghệ |
|---|---|---|
| Giao diện | Hiển thị trang, kiểm tra biểu mẫu, gọi API từ trình duyệt | HTML, CSS, JavaScript, triển khai tự động từ GitHub lên Vercel |
| Xác thực và dữ liệu | Đăng ký, đăng nhập, lưu trữ dữ liệu, phân quyền theo hàng | Supabase Auth, PostgreSQL, Storage, RLS |
| Nghiệp vụ phía máy chủ | Xử lý nhóm, suất, tồn kho, đơn hàng; tính phí vận chuyển; tạo yêu cầu thanh toán; trợ lý WeBy; tìm kiếm bằng hình ảnh | Hàm PostgreSQL (RPC) và Supabase Edge Functions |
| Dịch vụ bên ngoài | Thanh toán, vận chuyển ở môi trường thử nghiệm; mô hình AI cho Trợ lý WeBuy và tìm kiếm bằng hình ảnh | VNPAY Sandbox, GHN thử nghiệm, Google Gemini (dự phòng Groq) |

Luồng hoạt động chung: trình duyệt tải giao diện từ Vercel, sau đó gọi Supabase để xác thực và truy xuất dữ liệu bằng khóa công khai. Các thao tác cần kiểm soát chặt (tham gia nhóm, đặt hàng, thanh toán, vận chuyển) được kiểm tra lại quyền ở phía máy chủ. Khóa API của các dịch vụ AI chỉ lưu trong Supabase secrets, trình duyệt không truy cập được. Mật khẩu, khóa bí mật và thông tin thanh toán thật không được lưu trong mã nguồn.

### Điểm truy cập

| Điểm truy cập | Đối tượng sử dụng | Cách sử dụng |
|---|---|---|
| [Trang chủ](https://ueh-ecommerce-webuy-project.vercel.app/index.html) | Mọi người dùng | Xem bảng tin, danh mục, sản phẩm nổi bật và hướng dẫn mua chung |
| [Sản phẩm](https://ueh-ecommerce-webuy-project.vercel.app/products.html) | Mọi người dùng | Tìm kiếm, lọc, so sánh và mở chi tiết sản phẩm |
| [Nhóm mua](https://ueh-ecommerce-webuy-project.vercel.app/groups.html) | Người mua (cần đăng nhập để tham gia) | Tìm nhóm theo nhu cầu, xem tiến độ, chia sẻ và tham gia nhóm |
| [Đấu giá ngược](https://ueh-ecommerce-webuy-project.vercel.app/reverse-bidding.html) | Người mua và người bán | Người mua tạo yêu cầu và chọn báo giá; người bán gửi báo giá |
| [Kênh người bán](https://ueh-ecommerce-webuy-project.vercel.app/seller-center.html) | Người bán | Quản lý cửa hàng, sản phẩm, nhóm mua và đơn hàng bằng tài khoản người bán |
| [Trang quản trị](https://ueh-ecommerce-webuy-project.vercel.app/admin.html) | Quản trị viên | Đăng nhập bằng tài khoản có quyền quản trị |

**Lưu ý:** VNPAY Sandbox và GHN thử nghiệm chỉ phục vụ minh họa trong đồ án, không phát sinh giao dịch hoặc đơn giao hàng thật.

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

**Lưu ý về dữ liệu:** Bản cấu hình trong kho mã nguồn dùng chế độ `supabase` và trỏ tới Supabase Cloud. Chạy giao diện tại localhost vẫn có thể ghi dữ liệu vào dự án chung. Muốn thử nghiệm độc lập, hãy dùng URL và khóa publishable của môi trường thử nghiệm trong bản cấu hình cá nhân. Không chạy lại migration hoặc seed trên dự án chung khi chỉ cần mở giao diện.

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
4. Mở [Đơn hàng](https://ueh-ecommerce-webuy-project.vercel.app/order-payment.html) để xem kết quả thanh toán và theo dõi giao hàng.

### Người bán

Vào **Kênh người bán** để quản lý hồ sơ cửa hàng, đăng sản phẩm, kiểm tra tồn kho và xử lý đơn. Trong **Đấu giá ngược**, chọn yêu cầu còn hạn, xem khu vực và giá mục tiêu, chọn sản phẩm của cửa hàng rồi gửi báo giá.

### Quản trị viên

Vào **Trang quản trị** để xem thống kê, phân quyền người dùng, quản lý danh mục, sản phẩm, nhóm, đơn hàng, thanh toán, vận chuyển, voucher và Xu. Mục **Đấu giá ngược** cho phép xem các yêu cầu gần nhất và đóng yêu cầu đang mở. Mục **Hỏi đáp & cộng đồng** dùng để trả lời, duyệt cảm nhận và cập nhật trạng thái góp ý.

## Kênh truyền thông

- [Bảng tin WeBuy](https://ueh-ecommerce-webuy-project.vercel.app/index.html#ban-tin) giới thiệu các cơ hội mua chung và yêu cầu báo giá.
- [Hỏi đáp – Chính sách](https://ueh-ecommerce-webuy-project.vercel.app/policy.html#hoi-dap) tiếp nhận câu hỏi và hiển thị câu trả lời của WeBuy.

## Liên hệ

- Hotline: [0961 554 122](tel:+84961554122) (Nguyễn Văn Kiên)
- Email: [vankien15042006@gmail.com](mailto:vankien15042006@gmail.com)
- Trang liên hệ trên website: [Liên hệ WeBuy](https://ueh-ecommerce-webuy-project.vercel.app/about.html#lien-he)

## Đóng góp ý kiến

Gửi đề xuất tính năng, bình chọn hoặc liên hệ nhóm tại [Cộng đồng WeBuy](https://ueh-ecommerce-webuy-project.vercel.app/about.html#cong-dong). Khi báo lỗi kỹ thuật qua [GitHub Issues](https://github.com/KienNguyen1504/ueh-ecommerce-webuy-project/issues), vui lòng ghi trang gặp lỗi, thiết bị, các bước thực hiện, kết quả mong đợi và kết quả thực tế. Che thông tin cá nhân trong ảnh chụp màn hình.

## Lời cảm ơn

Nhóm xin chân thành cảm ơn **TS. Nguyễn Mạnh Tuấn** đã tận tình hướng dẫn, góp ý và định hướng cho nhóm trong suốt quá trình thực hiện đề tài WeBuy.

## Hạn chế

- **Thanh toán và hoàn tiền chưa là giao dịch thật.** Hệ thống dùng VNPAY Sandbox nên không thu tiền thật. Khi nhóm hết hạn mà chưa đủ người, đơn đã thanh toán được hoàn mô phỏng: hệ thống ghi nhận trạng thái hoàn, thời điểm hoàn và số tiền hoàn, nhưng không chuyển tiền về cổng thanh toán.
- **Vận chuyển chạy trên GHN thử nghiệm.** Mã vận đơn được tạo trong môi trường thử nghiệm, không có đơn giao hàng thật.
- **Mỗi suất chỉ mua một sản phẩm.** Một tài khoản có tối đa một suất hoạt động trong mỗi nhóm, mỗi suất tương ứng một đơn vị sản phẩm. Suất đang giữ chỗ chỉ có hiệu lực tối đa 10 phút nếu chưa chốt.
- **Trợ lý WeBuy và tìm kiếm bằng hình ảnh phụ thuộc dịch vụ AI bên ngoài.** Hai chức năng này dùng gói miễn phí của Google Gemini (dự phòng Groq) nên có thể chậm hoặc bị từ chối khi vượt hạn mức. Trợ lý còn giới hạn 20 câu hỏi cho khách và 40 câu hỏi cho người dùng đã đăng nhập trong mỗi 10 phút.
- **Ảnh tải lên bị giới hạn.** Ảnh sản phẩm và ảnh cửa hàng chỉ nhận JPG, PNG, WebP, tối đa 2 MB.
- **Thông báo chỉ hiển thị trong website.** Hệ thống chưa gửi email hoặc tin nhắn SMS khi có thông báo.
- **Dữ liệu chưa cập nhật tức thời.** Hệ thống chưa dùng Supabase Realtime. Một số màn hình, ví dụ trạng thái vận đơn, tự làm mới theo chu kỳ 15 giây.
- **Chưa kiểm thử tải đồng thời nhiều kết nối.** Bộ kiểm thử cơ sở dữ liệu chạy trên PGlite chỉ có một kết nối. Việc chống tranh chấp suất mua dựa vào khóa hàng, advisory lock và ràng buộc duy nhất, chưa được thử với nhiều người dùng cùng lúc ở quy mô lớn.
- **Dữ liệu minh họa.** Sản phẩm, cửa hàng và đơn hàng do nhóm nhập để trình bày đồ án, chưa có người bán hoặc giao dịch thật.
