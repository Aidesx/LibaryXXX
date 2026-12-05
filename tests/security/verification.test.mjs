import test from 'node:test';
import assert from 'node:assert/strict';
import { issueCaptcha, consumeCaptcha, OtpStore } from '../../server/security/verification.mjs';

test('captcha: đúng, sai, hết hạn', () => {
  const { record } = issueCaptcha(0, 1000);
  assert.equal(consumeCaptcha(record, record.answer, 500), true);
  assert.equal(consumeCaptcha(record, 'sai', 500), false);
  assert.equal(consumeCaptcha(record, record.answer, 2000), false);
  assert.equal(consumeCaptcha(null, '1'), false);
});
test('OTP: đúng dùng một lần', () => {
  const s = new OtpStore();
  const code = s.issue('a@x.vn');
  assert.match(code, /^\d{6}$/);
  assert.equal(s.verify('a@x.vn', code).ok, true);
  assert.equal(s.verify('a@x.vn', code).reason, 'not_found');
});
test('OTP: hết hạn và quá số lần thử', () => {
  let t = 0;
  const s = new OtpStore({ ttlMs: 1000, maxAttempts: 2, now: () => t });
  const c = s.issue('k');
  t = 1001;
  assert.equal(s.verify('k', c).reason, 'expired');
  t = 0;
  const c2 = s.issue('k');
  const wrong = c2 === '000000' ? '111111' : '000000';
  assert.equal(s.verify('k', wrong).reason, 'invalid');
  assert.equal(s.verify('k', wrong).reason, 'too_many_attempts');
  assert.equal(s.verify('k', c2).ok, false);
});
