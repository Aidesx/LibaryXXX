import test from 'node:test';
import assert from 'node:assert/strict';
import { csrfProtection, csrfToken } from '../../server/security/csrf.mjs';
import { rateLimit } from '../../server/security/rateLimit.mjs';
import { securityHeaders } from '../../server/security/headers.mjs';
import { escapeHtml, normalizeText, isValidUsername, isValidEmail } from '../../server/security/sanitize.mjs';
import { fakeRes } from './helpers.mjs';

test('CSRF: chặn POST thiếu/sai token, cho qua khi đúng, GET bỏ qua', () => {
  const session = {}; const token = csrfToken({ session });
  const mw = csrfProtection();
  const go = (method, h) => { const res = fakeRes(); let ok = false; mw({ method, session, headers: h }, res, () => { ok = true; }); return { res, ok }; };
  assert.equal(go('POST', {}).res.statusCode, 403);
  assert.equal(go('POST', { 'x-csrf-token': 'sai' }).ok, false);
  assert.equal(go('POST', { 'x-csrf-token': token }).ok, true);
  assert.equal(go('GET', {}).ok, true);
});
test('rate limit: quá ngưỡng trả 429, hết cửa sổ thì cho lại', () => {
  let t = 0; const mw = rateLimit({ max: 2, windowMs: 1000, now: () => t });
  const hit = () => { const res = fakeRes(); let ok = false; mw({ ip: '1.1.1.1' }, res, () => { ok = true; }); return { res, ok }; };
  assert.equal(hit().ok, true); assert.equal(hit().ok, true);
  assert.equal(hit().res.statusCode, 429);
  t = 1500; assert.equal(hit().ok, true);
});
test('header bảo mật được đặt', () => {
  const res = fakeRes(); securityHeaders({ hsts: true })({}, res, () => {});
  assert.equal(res.headers['X-Frame-Options'], 'DENY');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.ok(res.headers['Content-Security-Policy'].includes("object-src 'none'"));
  assert.ok(res.headers['Strict-Transport-Security']);
});
test('chống XSS & kiểm tra đầu vào', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.equal(normalizeText('  a\u0000b  '), 'ab');
  assert.equal(normalizeText(123), '');
  assert.equal(isValidUsername("admin' OR '1'='1"), false);
  assert.equal(isValidUsername('doc_gia.01'), true);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail('a@b.vn'), true);
});
