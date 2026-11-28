import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { HttpError } from '../../errors.js';
import { createRateLimiter } from '../../rate-limit.js';

const derive = promisify(scrypt);
const hashToken = token => createHash('sha256').update(token).digest('hex');
const cookie = 'phienThuVien';
const options = {
  httpOnly: true,
  sameSite: 'lax',
  secure: config.isProduction,
  path: '/'
};
const sessionMaxAge = config.sessionHours * 3600000;

const loginLimiter = createRateLimiter({
  windowMs: config.loginWindowMinutes * 60 * 1000,
  max: config.loginMaxAttempts,
  message: 'Bạn đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau.'
});

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt, 64);
  return salt + ':' + key.toString('hex');
}

function tokenFrom(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)phienThuVien=([0-9a-f]{64})(?:;|$)/)?.[1];
}

export async function cleanupExpiredSessions(pool) {
  const [result] = await pool.execute('DELETE FROM PhienDangNhap WHERE hetHan <= UTC_TIMESTAMP()');
  return result.affectedRows;
}

export function registerAuth(api, pool) {
  api.post('/session', async (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = req.body?.password;
    if (!username || username.length > 64 || typeof password !== 'string' || password.length > 256) {
      throw new HttpError(400, 'Kiểm tra tên đăng nhập và mật khẩu.');
    }
    const limiterKey = `${req.ip || 'unknown'}|${username.toLowerCase()}`;
    loginLimiter(limiterKey);

    const [[user]] = await pool.execute(
      'SELECT maND, hoTen, vaiTro, matKhauBam FROM NguoiDung WHERE tenDangNhap=?',
      [username]
    );
    const [salt, hash] = user?.matKhauBam?.split(':') ?? ['unknown', '00'.repeat(64)];
    const key = await derive(password, salt, 64);
    const stored = Buffer.from(hash, 'hex');
    if (!user || stored.length !== key.length || !timingSafeEqual(stored, key)) {
      throw new HttpError(401, 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
    }
    if (!['ADMIN', 'THU_THU', 'DOC_GIA'].includes(user.vaiTro)) {
      throw new HttpError(403, 'Tài khoản này không có quyền truy cập.');
    }
    loginLimiter.reset(limiterKey);

    const token = randomBytes(32).toString('hex');
    await pool.execute('DELETE FROM PhienDangNhap WHERE hetHan <= UTC_TIMESTAMP()');
    await pool.execute(
      `INSERT INTO PhienDangNhap VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${config.sessionHours} HOUR))`,
      [hashToken(token), user.maND]
    );
    res.cookie(cookie, token, { ...options, maxAge: sessionMaxAge }).json({
      maND: user.maND,
      hoTen: user.hoTen,
      vaiTro: user.vaiTro
    });
  });

  api.use(async (req, res, next) => {
    const token = tokenFrom(req);
    if (!token) throw new HttpError(401, 'Vui lòng đăng nhập.');
    const [[user]] = await pool.execute(
      'SELECT n.maND,n.hoTen,n.vaiTro FROM PhienDangNhap p JOIN NguoiDung n USING(maND) WHERE maBam=? AND hetHan>UTC_TIMESTAMP()',
      [hashToken(token)]
    );
    if (!user) throw new HttpError(401, 'Phiên đã hết hạn. Vui lòng đăng nhập lại.');
    if (!['ADMIN', 'THU_THU', 'DOC_GIA'].includes(user.vaiTro)) {
      throw new HttpError(403, 'Tài khoản này không có quyền truy cập.');
    }
    req.user = user;
    next();
  });

  api.get('/session', (req, res) => res.json(req.user));
  api.delete('/session', async (req, res) => {
    await pool.execute('DELETE FROM PhienDangNhap WHERE maBam=?', [hashToken(tokenFrom(req))]);
    res.clearCookie(cookie, options).sendStatus(204);
  });
}
