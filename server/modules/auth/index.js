import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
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

export async function cleanupExpiredTokens(pool) {
  const [result] = await pool.execute('DELETE FROM TokenXacThuc WHERE hetHan <= UTC_TIMESTAMP() OR daSuDung=1');
  return result.affectedRows;
}

const CODE_TTL_MINUTES = 10;
const CODE_RESEND_SECONDS = 60;
const CODE_MAX_ATTEMPTS = 5;

function generateCode() {
  return String(randomInt(0, 1000000)).padStart(6, '0');
}

export async function sendCode(db, userId, type, emailForLog = '') {
  const [[recent]] = await db.execute(
    `SELECT maToken, GREATEST(0, ${CODE_RESEND_SECONDS} - TIMESTAMPDIFF(SECOND, taoLuc, UTC_TIMESTAMP())) AS waitSeconds
     FROM TokenXacThuc WHERE maND=? AND loai=? AND daSuDung=0 AND hetHan > UTC_TIMESTAMP()
     ORDER BY maToken DESC LIMIT 1`,
    [userId, type]
  );
  if (recent && Number(recent.waitSeconds) > 0) {
    const wait = Number(recent.waitSeconds);
    throw new HttpError(429, `Vui lòng đợi ${wait} giây trước khi gửi lại mã.`, { code: 'RATE_LIMITED', retryAfter: wait });
  }
  await db.execute('UPDATE TokenXacThuc SET daSuDung=1 WHERE maND=? AND loai=? AND daSuDung=0', [userId, type]);
  const raw = generateCode();
  const hash = hashToken(raw);
  await db.execute(
    `INSERT INTO TokenXacThuc(maND,loai,tokenHash,hetHan,soLanSai) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${CODE_TTL_MINUTES} MINUTE),0)`,
    [userId, type, hash]
  );
  console.log(`[sendCode] type=${type} to=${emailForLog || userId} code=${raw} (dev only)`);
  return raw;
}

async function getActiveCodeRow(db, userId, type) {
  const [[row]] = await db.execute(
    'SELECT maToken,tokenHash,soLanSai FROM TokenXacThuc WHERE maND=? AND loai=? AND daSuDung=0 AND hetHan > UTC_TIMESTAMP() ORDER BY maToken DESC LIMIT 1',
    [userId, type]
  );
  return row;
}

export async function verifyCode(db, userId, raw, type, { consume = true } = {}) {
  const code = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Mã xác thực phải gồm 6 chữ số.');
  const row = await getActiveCodeRow(db, userId, type);
  if (!row) throw new HttpError(400, 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
  if (Number(row.soLanSai) >= CODE_MAX_ATTEMPTS) {
    await db.execute('UPDATE TokenXacThuc SET daSuDung=1 WHERE maToken=?', [row.maToken]);
    throw new HttpError(400, 'Bạn đã nhập sai quá nhiều lần. Vui lòng xin mã mới.');
  }
  const hash = hashToken(code);
  const ok = row.tokenHash.length === hash.length && timingSafeEqual(Buffer.from(row.tokenHash), Buffer.from(hash));
  if (!ok) {
    const attempts = Number(row.soLanSai) + 1;
    await db.execute('UPDATE TokenXacThuc SET soLanSai=? WHERE maToken=?', [attempts, row.maToken]);
    if (attempts >= CODE_MAX_ATTEMPTS) {
      await db.execute('UPDATE TokenXacThuc SET daSuDung=1 WHERE maToken=?', [row.maToken]);
      throw new HttpError(400, 'Bạn đã nhập sai quá nhiều lần. Vui lòng xin mã mới.');
    }
    throw new HttpError(400, 'Mã xác thực không đúng.');
  }
  if (consume) await db.execute('UPDATE TokenXacThuc SET daSuDung=1 WHERE maToken=?', [row.maToken]);
  return row;
}

export async function createEmailVerificationToken(db, userId, emailForLog = '') {
  return sendCode(db, userId, 'XAC_THUC_EMAIL', emailForLog);
}

export async function createPasswordResetToken(db, userId, emailForLog = '') {
  return sendCode(db, userId, 'RESET_MAT_KHAU', emailForLog);
}

export async function consumeToken(db, raw, type, userId = null) {
  // Backward compat: accept old 64-hex tokens
  if (typeof raw === 'string' && /^[0-9a-f]{64}$/i.test(raw.trim())) {
    const hash = hashToken(raw.trim());
    const [[row]] = await db.execute(
      'SELECT maToken,maND FROM TokenXacThuc WHERE tokenHash=? AND loai=? AND daSuDung=0 AND hetHan > UTC_TIMESTAMP()',
      [hash, type]
    );
    if (!row) throw new HttpError(400, 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
    await db.execute('UPDATE TokenXacThuc SET daSuDung=1 WHERE maToken=?', [row.maToken]);
    return row.maND;
  }
  if (!userId) throw new HttpError(400, 'Thiếu thông tin xác thực.');
  await verifyCode(db, userId, raw, type, { consume: true });
  return userId;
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
      'SELECT maND, hoTen, vaiTro, matKhauBam FROM NguoiDung WHERE tenDangNhap=? OR LOWER(email)=LOWER(?)',
      [username, username]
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
    // Các endpoint xác thực (đăng nhập, quên mật khẩu, xác thực email, gửi lại email) là công khai.
    if (req.path === '/session' && req.method === 'POST') return next();
    if (req.path.startsWith('/auth/')) return next();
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
  api.put('/account/password', async (req, res) => {
    const oldPassword = req.body?.matKhauCu;
    const newPassword = req.body?.matKhauMoi;
    if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
      throw new HttpError(400, 'Kiểm tra mật khẩu.');
    }
    if (newPassword.length < 8 || newPassword.length > 256) {
      throw new HttpError(400, 'Mật khẩu mới phải có từ 8 đến 256 ký tự.');
    }
    const [[user]] = await pool.execute('SELECT maND, matKhauBam FROM NguoiDung WHERE maND=?', [req.user.maND]);
    const [salt, hash] = user?.matKhauBam?.split(':') ?? ['unknown', '00'.repeat(64)];
    const key = await derive(oldPassword, salt, 64);
    const stored = Buffer.from(hash, 'hex');
    if (!user || stored.length !== key.length || !timingSafeEqual(stored, key)) {
      throw new HttpError(401, 'Mật khẩu hiện tại không đúng.');
    }
    const newHash = await hashPassword(newPassword);
    await pool.execute('UPDATE NguoiDung SET matKhauBam=? WHERE maND=?', [newHash, req.user.maND]);
    res.json({ ok: true });
  });
  function normalizeEmail(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
  }

  api.post('/auth/verify-email', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : (typeof req.body?.code === 'string' ? req.body.code.trim() : '');
    const email = normalizeEmail(req.body?.email);
    if (!token) throw new HttpError(400, 'Mã xác thực không hợp lệ.');
    let userId;
    if (/^\d{6}$/.test(token)) {
      if (!email) throw new HttpError(400, 'Vui lòng cung cấp email.');
      const [[user]] = await pool.execute('SELECT maND FROM NguoiDung WHERE LOWER(email)=?', [email]);
      if (!user) throw new HttpError(400, 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
      await verifyCode(pool, user.maND, token, 'XAC_THUC_EMAIL', { consume: true });
      userId = user.maND;
    } else {
      userId = await consumeToken(pool, token, 'XAC_THUC_EMAIL');
    }
    await pool.execute('UPDATE NguoiDung SET emailDaXacThuc=1 WHERE maND=?', [userId]);
    res.json({ ok: true });
  });

  api.post('/auth/resend-verification', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) throw new HttpError(400, 'Email không hợp lệ.');
    const [[user]] = await pool.execute('SELECT maND,emailDaXacThuc FROM NguoiDung WHERE LOWER(email)=?', [email]);
    if (user && !user.emailDaXacThuc) {
      const code = await createEmailVerificationToken(pool, user.maND, email);
      if (process.env.NODE_ENV !== 'production') return res.json({ ok: true, token: code });
    }
    res.json({ ok: true });
  });

  api.post('/auth/resend-code', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const type = req.body?.type === 'RESET_MAT_KHAU' ? 'RESET_MAT_KHAU' : 'XAC_THUC_EMAIL';
    if (!email) throw new HttpError(400, 'Email không hợp lệ.');
    const [[user]] = await pool.execute('SELECT maND,emailDaXacThuc FROM NguoiDung WHERE LOWER(email)=?', [email]);
    if (user) {
      if (type === 'XAC_THUC_EMAIL' && user.emailDaXacThuc) return res.json({ ok: true });
      const code = await sendCode(pool, user.maND, type, email);
      if (process.env.NODE_ENV !== 'production') return res.json({ ok: true, token: code });
    }
    res.json({ ok: true });
  });

  api.post('/auth/forgot-password', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    if (!email) throw new HttpError(400, 'Email không hợp lệ.');
    const [[user]] = await pool.execute('SELECT maND FROM NguoiDung WHERE LOWER(email)=?', [email]);
    if (user) {
      try {
        const code = await createPasswordResetToken(pool, user.maND, email);
        if (process.env.NODE_ENV !== 'production') return res.json({ ok: true, token: code });
      } catch (e) {
        if (e.status === 429) throw e;
      }
    }
    res.json({ ok: true });
  });

  api.post('/auth/verify-reset-code', async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : (typeof req.body?.token === 'string' ? req.body.token.trim() : '');
    if (!email || !code) throw new HttpError(400, 'Thiếu email hoặc mã xác thực.');
    const [[user]] = await pool.execute('SELECT maND FROM NguoiDung WHERE LOWER(email)=?', [email]);
    if (!user) throw new HttpError(400, 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
    await verifyCode(pool, user.maND, code, 'RESET_MAT_KHAU', { consume: true });
    const resetTicket = randomBytes(32).toString('hex');
    const hash = hashToken(resetTicket);
    await pool.execute(
      "INSERT INTO TokenXacThuc(maND,loai,tokenHash,hetHan,soLanSai) VALUES (?,?,?,DATE_ADD(UTC_TIMESTAMP(), INTERVAL 15 MINUTE),0)",
      [user.maND, 'RESET_TICKET', hash]
    );
    res.json({ ok: true, resetToken: resetTicket });
  });

  api.post('/auth/reset-password', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : (typeof req.body?.resetToken === 'string' ? req.body.resetToken.trim() : '');
    const newPassword = req.body?.matKhauMoi;
    if (!token || typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new HttpError(400, 'Dữ liệu không hợp lệ.');
    }
    let userId;
    if (/^[0-9a-f]{64}$/i.test(token)) {
      userId = await consumeToken(pool, token, 'RESET_TICKET');
    } else {
      // backward compat: old flow where code was used directly
      const email = normalizeEmail(req.body?.email);
      if (!email) throw new HttpError(400, 'Thiếu email hoặc mã đặt lại không hợp lệ.');
      const [[user]] = await pool.execute('SELECT maND FROM NguoiDung WHERE LOWER(email)=?', [email]);
      if (!user) throw new HttpError(400, 'Mã xác thực không hợp lệ hoặc đã hết hạn.');
      await verifyCode(pool, user.maND, token, 'RESET_MAT_KHAU', { consume: true });
      userId = user.maND;
    }
    const hash = await hashPassword(newPassword);
    await pool.execute('UPDATE NguoiDung SET matKhauBam=? WHERE maND=?', [hash, userId]);
    res.json({ ok: true });
  });

  api.delete('/session', async (req, res) => {
    await pool.execute('DELETE FROM PhienDangNhap WHERE maBam=?', [hashToken(tokenFrom(req))]);
    res.clearCookie(cookie, options).sendStatus(204);
  });
}
