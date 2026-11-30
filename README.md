# LibaryXXX

Web quản lý thư viện: trang giới thiệu, danh mục sách công khai, cổng độc giả, quầy mượn–trả và khu Admin.

## Chạy

1. Tạo database MySQL và user ứng dụng (xem `.env.example`).
2. Sao chép `.env.example` → `.env`, điền `DB_PASSWORD` và `DEMO_PASSWORD` (≥8 ký tự). `DEMO_PASSWORD` là mật khẩu cho tài khoản `thuthu` và `admin` sau khi seed.
3. Chạy:

```powershell
npm install
npm run db:setup
npm start
```

Mở http://127.0.0.1:3100. Đăng nhập `thuthu` hoặc `admin` bằng `DEMO_PASSWORD`. Độc giả tự đăng ký.

## Kiểm thử

```powershell
npm test
```

Chạy trên database riêng có hậu tố `_test`.

## Phân quyền

- **Admin**: quản lý sách, thẻ độc giả, tài khoản nhân viên; mở quầy.
- **Thủ thư**: tra thẻ/sách, lập phiếu, nhận trả, xử lý giữ chỗ.
- **Độc giả**: đăng ký, giữ sách, theo dõi phiếu và tiền phạt; nhận sách tại quầy.

## Tài liệu

Kiến trúc xem `ARCHITECTURE.md`. Tài liệu chi tiết và tiến độ trong `docs/` (nội bộ, không commit).