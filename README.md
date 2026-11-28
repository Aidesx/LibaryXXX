# LibaryXXX

Ứng dụng web quản lý thư viện có trang giới thiệu, danh mục sách công khai, cổng độc giả, khu quản trị Admin và quầy mượn–trả. Độc giả tự đăng ký, giữ sách và theo dõi phiếu; Thủ thư lập phiếu tại quầy và xử lý hàng giữ FIFO. Node.js/Express phục vụ giao diện/API; MySQL lưu dữ liệu và phiên.

## Yêu cầu

- Node.js 22.12 trở lên
- MySQL 8.0.16 trở lên
- Database MySQL riêng cho dự án

## Chạy lần đầu

1. Tạo database và user cho ứng dụng trong MySQL.
2. Sao chép .env.example thành .env, rồi điền thông tin kết nối. Đặt `DEMO_PASSWORD` dài tối thiểu 8 ký tự cho tài khoản thủ thư. Có thể đặt `ADMIN_PASSWORD` riêng; nếu để trống, tài khoản Admin ban đầu dùng `DEMO_PASSWORD`.
3. Cài thư viện và tạo bảng cùng dữ liệu demo.

```powershell
npm install
npm run db:setup
npm start
```

Mở http://127.0.0.1:3100 để xem trang giới thiệu và danh mục. Độc giả tạo tài khoản bằng nút **Đăng nhập → Đăng ký**; hệ thống tự cấp mã thẻ. Đăng nhập `thuthu` để vào quầy, hoặc `admin` để quản lý sách, độc giả và tài khoản nhân viên. Seed chỉ tạo tài khoản ban đầu nếu chưa tồn tại; chạy lại không ghi đè mật khẩu hoặc vai trò.

## Kiểm thử

npm test chạy ca API trên database riêng có hậu tố _test. Tạo database kiểm thử đó và cấp quyền cùng user ứng dụng trước khi chạy. Không trỏ TEST_DB_NAME vào database chính.

## Phân quyền

- Admin: quản lý sách, thẻ độc giả và tài khoản Admin/Thủ thư; có thể mở quầy mượn–trả.
- Thủ thư: tra thẻ và sách để lập phiếu, tìm phiếu và nhận trả. API quản trị bị chặn ở máy chủ.
- Độc giả: đăng ký/đăng nhập, tra cứu và xem sách, gửi/hủy yêu cầu giữ, theo dõi phiếu và tiền phạt. Nhận sách tại quầy; không lập phiếu hoặc trả sách trực tuyến.

## Luồng demo

Tài khoản thủ thư đăng nhập, tra thẻ DG01, mượn sách S01 và S02, rồi trả từng cuốn. S03 có tồn ban đầu bằng không để kiểm tra trường hợp sách hết. Dữ liệu này chỉ dành cho demo.

## Cấu trúc chính

- database/ chứa schema, migration và thiết lập dữ liệu demo có thể chạy lặp
- server/config.js, server/validation.js, server/rate-limit.js chứa cấu hình, kiểm tra đầu vào và giới hạn tần suất dùng chung
- server/db/ chứa pool MySQL, giao dịch có retry và hàm ngày nghiệp vụ
- server/modules/auth/ chứa đăng nhập, phiên, mật khẩu và làm sạch phiên hết hạn
- server/modules/public/ chứa danh mục công khai, chi tiết sách, thể loại và đăng ký độc giả
- server/modules/reader-portal/ chứa hồ sơ độc giả, phiếu của độc giả và yêu cầu giữ sách
- server/modules/holds/ chứa trạng thái giữ sách, hàng chờ FIFO, tạo/hủy/từ chối/nhận giữ
- server/modules/catalog/ chứa tra cứu và cập nhật tồn kho theo kết nối giao dịch
- server/modules/loans/ chứa lập phiếu, trả sách, tính phạt và idempotency
- server/modules/readers/ chứa tra thẻ và khóa thẻ trong giao dịch
- server/modules/admin/ chứa tổng quan và CRUD sách, thẻ độc giả, tài khoản nhân viên
- public/ chứa HTML/CSS và JavaScript tách theo vai trò: core, state và views
- tests/ chứa kiểm tra API, giao dịch đồng thời và kiểm tra đơn vị không cần CSDL
- docs/ giữ tài liệu nội bộ của đồ án, trong đó có luồng xử lý đầy đủ
