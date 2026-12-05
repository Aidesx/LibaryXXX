# Bảo mật: xác thực & phân quyền

Phần bàn giao: đăng nhập, mã xác nhận, phân quyền, chống tấn công, Unit Test.

## Cấu trúc
| File | Nhiệm vụ |
|---|---|
| `server/security/password.mjs` | Băm scrypt + salt, kiểm tra độ mạnh mật khẩu |
| `server/security/loginLimiter.mjs` | Khóa tạm sau 5 lần sai (chống brute-force) |
| `server/security/verification.mjs` | Captcha toán học (session) + OTP có hạn dùng, giới hạn lần thử |
| `server/security/rbac.mjs` | `requireAuth`, `requireRole`, `requirePermission`, `isOwnerOrStaff` |
| `server/security/csrf.mjs` | Token CSRF qua header `X-CSRF-Token` |
| `server/security/headers.mjs` | CSP, X-Frame-Options, nosniff, HSTS... |
| `server/security/rateLimit.mjs` | Giới hạn request theo IP |
| `server/security/sanitize.mjs` | Làm sạch input, `escapeHtml`, validate username/email |
| `server/security/authService.mjs` | Nghiệp vụ login/register |
| `server/security/authHandlers.mjs`, `authRoutes.mjs` | API `/api/auth/*` |
| `server/security/userRepo.mjs` | Truy vấn MySQL tham số hóa |
| `server/security/index.mjs` | `applySecurity(app, ...)` gắn mọi thứ vào Express |
| `tests/security/*.test.mjs` | 26 unit test (`node:test`) |

Dùng đuôi `.mjs` để chạy được dù `package.json` là ESM hay CommonJS.

## Tích hợp
```bash
npm i express-session
```
```js
// server/index.js (hoặc file khởi động server của bạn)
import { applySecurity } from './security/index.mjs';
applySecurity(app, { pool, sessionSecret: process.env.SESSION_SECRET });
```
- Thêm vào `.env.example`: `SESSION_SECRET=` (chuỗi ngẫu nhiên ≥ 32 ký tự).
- Bảo vệ route hiện có:
```js
import { requireRole, requirePermission } from './security/rbac.mjs';
app.use('/api/admin', requireRole('admin'));
app.post('/api/loans', requirePermission('loans:manage'), handler);
```
- Frontend: gọi `GET /api/csrf-token` một lần, rồi gửi header `X-CSRF-Token` cho mọi POST/PUT/DELETE. Dùng `GET /api/auth/captcha` để lấy câu hỏi mã xác nhận.
- Đổi `npm test` hoặc thêm script: `"test:security": "node --test \"tests/security/*.test.mjs\""` (Node ≥ 20).

## Cần chỉnh cho khớp dự án
1. `userRepo.mjs`: tên bảng/cột (`users`, `password_hash`, `role`...).
2. `rbac.mjs`: giá trị `ROLES` phải trùng giá trị cột `role` trong DB.
3. Mật khẩu seed hiện có (`thuthu`, `admin`): nếu đang băm bằng thuật toán khác (bcrypt...), cần seed lại bằng `hashPassword()`.
4. `headers.mjs`: nếu dùng Vite dev server, CSP có thể cần nới `script-src` ở môi trường dev.
5. Production: dùng session store bền (vd `express-mysql-session`) và chạy sau HTTPS.

## Danh sách lỗi bảo mật đã xử lý
| Lỗi | Cách sửa |
|---|---|
| Lưu/so sánh mật khẩu yếu | scrypt + salt, so sánh `timingSafeEqual` |
| Brute-force | Khóa theo tài khoản và theo IP, rate limit, captcha sau 3 lần sai |
| Dò tài khoản (user enumeration) | Thông báo lỗi chung, băm giả khi user không tồn tại |
| Session fixation | `session.regenerate()` sau khi đăng nhập |
| Leo thang đặc quyền (mass assignment) | Role do server gán, không nhận từ client |
| Thiếu kiểm tra quyền, IDOR | `requireRole/requirePermission`, `isOwnerOrStaff` |
| SQL injection | Truy vấn `?` tham số hóa + validate username |
| XSS | `escapeHtml`, làm sạch input, CSP |
| CSRF | Token theo session + cookie `sameSite=lax` |
| Clickjacking, MIME sniffing | `X-Frame-Options`, `nosniff`, `frame-ancestors 'none'` |
| DoS bằng body/mật khẩu lớn | `express.json({limit:'100kb'})`, giới hạn 128 ký tự |

## Hạn chế cần biết
- Bộ khóa đăng nhập và rate limit lưu trong RAM: mất khi restart và không chia sẻ giữa nhiều instance (dùng Redis nếu scale).
- Kẻ tấn công có thể cố ý khóa một tài khoản bằng cách nhập sai liên tục (khóa chỉ kéo dài 15 phút).
- Chưa có luồng OTP qua email (có sẵn `OtpStore`, cần nối với dịch vụ gửi mail để dùng cho quên mật khẩu).
