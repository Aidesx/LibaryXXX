// Mã xác nhận: (1) captcha toán học lưu trong session, (2) OTP có hạn dùng & giới hạn số lần thử.
import { randomInt, randomBytes, createHash, timingSafeEqual } from 'node:crypto';

// ---- Captcha ----
export function issueCaptcha(now = Date.now(), ttlMs = 5 * 60_000) {
  const a = randomInt(2, 20), b = randomInt(2, 10);
  const plus = randomInt(0, 2) === 0;
  const question = plus ? `${a} + ${b} = ?` : `${a + b} - ${b} = ?`;
  const answer = String(plus ? a + b : a);
  return { question, record: { answer, expiresAt: now + ttlMs } };
}

// Dùng một lần: gọi xong phải xóa record khỏi session.
export function consumeCaptcha(record, input, now = Date.now()) {
  if (!record || typeof record.answer !== 'string' || now > record.expiresAt) return false;
  return String(input ?? '').trim() === record.answer;
}

// ---- OTP ----
const digest = (salt, code) => createHash('sha256').update(Buffer.concat([salt, Buffer.from(String(code))])).digest();

export class OtpStore {
  constructor({ ttlMs = 5 * 60_000, maxAttempts = 5, length = 6, now = Date.now } = {}) {
    Object.assign(this, { ttlMs, maxAttempts, length, now });
    this.map = new Map();
  }

  issue(key) {
    const code = String(randomInt(0, 10 ** this.length)).padStart(this.length, '0');
    const salt = randomBytes(8);
    this.map.set(key, { salt, hash: digest(salt, code), expiresAt: this.now() + this.ttlMs, attempts: 0 });
    return code; // gửi qua email/SMS; KHÔNG trả về cho client
  }

  verify(key, code) {
    const e = this.map.get(key);
    if (!e) return { ok: false, reason: 'not_found' };
    if (this.now() > e.expiresAt) { this.map.delete(key); return { ok: false, reason: 'expired' }; }
    e.attempts += 1;
    const actual = digest(e.salt, code ?? '');
    if (timingSafeEqual(actual, e.hash)) { this.map.delete(key); return { ok: true }; }
    if (e.attempts >= this.maxAttempts) { this.map.delete(key); return { ok: false, reason: 'too_many_attempts' }; }
    return { ok: false, reason: 'invalid' };
  }
}
