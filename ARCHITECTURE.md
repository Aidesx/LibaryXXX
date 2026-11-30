# Architecture

## Stack

- Node.js 22 + Express (HTTP/API) + MySQL 8 (InnoDB)
- Frontend: vanilla JS (public/) + React prototype (apps/web, chưa dùng)
- Auth: cookie phiên, scrypt hash, token 6 số (email verify/reset)

## Cấu trúc

- `server/` — app, routes, modules (auth, public, reader-portal, holds, loans, admin, uploads)
- `server/shared/` — audit, config, events (outbox), maintenance
- `database/` — schema SQL + setup/migrate
- `public/` — HTML/CSS/JS theo vai trò (core, views)
- `tests/` — API, transaction, concurrency, unit

## Luồng chính

- Khách → danh mục/chi tiết sách → đăng ký/đăng nhập
- Độc giả → giữ sách FIFO, theo dõi phiếu/phạt, đánh giá, đề xuất mua
- Thủ thư → lập phiếu, duyệt, giao/nhận trả, xử lý giữ chỗ, kiểm kê
- Admin → CRUD sách/tác giả/thể loại/NXB/bản sao/độc giả/nhân viên, báo cáo, nhật ký, tin tức, cài đặt, backup

## Dữ liệu

MySQL InnoDB, giao dịch cho lập phiếu/trả/giữ chỗ. Bảng chính: NguoiDung, DocGia, Sach, TacGia, TheLoai, NhaXuatBan, BanSao, PhieuMuon, ChiTietPhieuMuon, YeuCauGiuSach, ThanhToanPhat, DanhGia, DeXuatMua, TinTuc, NhatKyThaoTac, CauHinh, TokenXacThuc.

## Kiểm thử

`npm test` — 49 ca, chạy tuần tự (concurrency=1) trên DB riêng `_test`.