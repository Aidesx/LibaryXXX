// Nghiệp vụ xác thực. `users` là repository: findByUsername(name), create(data).
import { hashPassword, verifyPassword, validatePasswordStrength, MAX_PASSWORD_LENGTH } from './password.mjs';
import { LoginLimiter } from './loginLimiter.mjs';
import { normalizeText, isValidUsername, isValidEmail } from './sanitize.mjs';
import { ROLES } from './rbac.mjs';

export function createAuthService({
  users,
  userLimiter = new LoginLimiter({ maxAttempts: 5 }),
  ipLimiter = new LoginLimiter({ maxAttempts: 30 }),
  captchaAfter = 3,
}) {
  // Băm giả để thời gian phản hồi không lộ tài khoản có tồn tại hay không.
  const dummyHash = hashPassword('dummy-password-0');
  const ukey = (name) => `user:${name.toLowerCase()}`;

  return {
    captchaRequired(username) {
      const name = normalizeText(username, 64);
      return userLimiter.status(ukey(name)).failures >= captchaAfter;
    },

    async login({ username, password, ip = 'unknown' }) {
      const name = normalizeText(username, 64);
      const uk = ukey(name), ik = `ip:${ip}`;
      const us = userLimiter.status(uk), is = ipLimiter.status(ik);
      if (us.locked || is.locked) {
        return { ok: false, code: 'LOCKED', retryAfterSec: Math.ceil(Math.max(us.retryAfterMs, is.retryAfterMs) / 1000) };
      }
      const validInput = isValidUsername(name) && typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH;
      const user = validInput ? await users.findByUsername(name) : null;
      const matched = await verifyPassword(validInput ? password : '', user?.passwordHash ?? (await dummyHash));
      if (!user || !matched) {
        userLimiter.recordFailure(uk);
        ipLimiter.recordFailure(ik);
        return { ok: false, code: 'INVALID_CREDENTIALS' };
      }
      userLimiter.recordSuccess(uk);
      ipLimiter.recordSuccess(ik);
      return { ok: true, user: { id: user.id, username: user.username, role: user.role } };
    },

    // Role luôn do server gán (độc giả); không bao giờ nhận từ client (chống mass-assignment).
    async register({ username, password, email, fullName }) {
      const name = normalizeText(username, 64);
      const errors = [];
      if (!isValidUsername(name)) errors.push('Tên đăng nhập 3-32 ký tự: chữ, số, _ . -');
      if (!isValidEmail(email)) errors.push('Email không hợp lệ');
      errors.push(...validatePasswordStrength(password, { username: name }).errors);
      if (errors.length) return { ok: false, code: 'VALIDATION', errors };
      if (await users.findByUsername(name)) return { ok: false, code: 'USERNAME_TAKEN' };
      try {
        const passwordHash = await hashPassword(password);
        const created = await users.create({
          username: name, email, fullName: normalizeText(fullName, 100), passwordHash, role: ROLES.READER,
        });
        return { ok: true, user: { id: created.id, username: name, role: ROLES.READER } };
      } catch (err) {
        if (err?.code === 'ER_DUP_ENTRY') return { ok: false, code: 'USERNAME_TAKEN' };
        throw err;
      }
    },
  };
}
