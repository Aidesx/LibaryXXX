import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';

const database = process.env.TEST_DB_NAME || process.env.DB_NAME + '_test';
if (!database.endsWith('_test') || database === process.env.DB_NAME) throw new Error('Cần database kiểm thử riêng có hậu tố _test');
const pool = makePool(database);
let server, base;
const call = async (path, method = 'GET', body, cookie = '') => {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
};

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => '2026-11-01').listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('A2-A3: register returns 6-digit code, verify-email accepts it, wrong code locks after 5 attempts', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a3_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A3', email, tenDangNhap: `a3_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  assert.match(String(reg.body.verificationToken), /^\d{6}$/);

  // wrong attempts
  for (let i = 1; i <= 4; i++) {
    const bad = await call('/auth/verify-email', 'POST', { email, token: '000000' });
    assert.equal(bad.status, 400);
  }
  const fifth = await call('/auth/verify-email', 'POST', { email, token: '000000' });
  assert.equal(fifth.status, 400);
  assert.match(fifth.body.message, /quá nhiều lần|xin mã mới/i);
  const sixth = await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });
  assert.equal(sixth.status, 400);
});

test('A4-A6: forgot password 3-step flow, resend cooldown, no email leak', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a4_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A4', email, tenDangNhap: `a4_${tag}`, matKhau: 'TestPass2026!' });
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });

  // no leak for unknown email
  const unknown = await call('/auth/forgot-password', 'POST', { email: `nobody_${tag}@test.local` });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.body.ok, true);
  assert.equal(unknown.body.token, undefined);

  const forgot = await call('/auth/forgot-password', 'POST', { email });
  assert.equal(forgot.status, 200);
  assert.match(String(forgot.body.token), /^\d{6}$/);

  // resend cooldown
  const resend = await call('/auth/resend-code', 'POST', { email, type: 'RESET_MAT_KHAU' });
  assert.equal(resend.status, 429);

  // verify reset code -> resetToken
  const vr = await call('/auth/verify-reset-code', 'POST', { email, code: forgot.body.token });
  assert.equal(vr.status, 200);
  assert.ok(vr.body.resetToken);

  const reset = await call('/auth/reset-password', 'POST', { resetToken: vr.body.resetToken, matKhauMoi: 'NewPass2026!' });
  assert.equal(reset.status, 200);

  const loginOld = await call('/session', 'POST', { username: `a4_${tag}`, password: 'TestPass2026!' });
  assert.equal(loginOld.status, 401);
  const loginNew = await call('/session', 'POST', { username: `a4_${tag}`, password: 'NewPass2026!' });
  assert.equal(loginNew.status, 200);
});

test('A5-A6 state-order: verify/reset reject invalid or missing state', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a5_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A5', email, tenDangNhap: `a5_${tag}`, matKhau: 'TestPass2026!' });
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });

  const noCode = await call('/auth/verify-reset-code', 'POST', { email, code: '123456' });
  assert.ok([400,404].includes(noCode.status), `expected 400/404 got ${noCode.status}`);

  const badReset = await call('/auth/reset-password', 'POST', { resetToken: 'bogus-token', matKhauMoi: 'NewPass2026!' });
  assert.ok([400,401,404].includes(badReset.status), `expected 400/401/404 got ${badReset.status}`);
});

test('A2-A3: verify-email code is single-use', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a3_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A3', email, tenDangNhap: `a3_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  const code = reg.body.verificationToken;
  const ok = await call('/auth/verify-email', 'POST', { email, token: code });
  assert.equal(ok.status, 200);
  const reuse = await call('/auth/verify-email', 'POST', { email, token: code });
  assert.ok([400,404,409].includes(reuse.status), `reuse verify code should fail, got ${reuse.status}`);
});

test('A2-A3: resend-code enforces 60s cooldown and returns retryAfter', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a3c_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A3C', email, tenDangNhap: `a3c_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  const resend = await call('/auth/resend-code', 'POST', { email, type: 'XAC_THUC_EMAIL' });
  assert.equal(resend.status, 429);
  assert.ok(Number(resend.body?.retryAfter) > 0, 'retryAfter should be present');
});

test('A2-A3: resend invalidates old verification code', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a3r_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A3R', email, tenDangNhap: `a3r_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  const oldCode = reg.body.verificationToken;
  // bypass cooldown for test
  await pool.execute("UPDATE TokenXacThuc t JOIN NguoiDung n ON n.maND=t.maND SET t.taoLuc = DATE_SUB(UTC_TIMESTAMP(), INTERVAL 120 SECOND) WHERE n.email=? AND t.loai='XAC_THUC_EMAIL' AND t.daSuDung=0", [email]);
  const resend = await call('/auth/resend-code', 'POST', { email, type: 'XAC_THUC_EMAIL' });
  assert.equal(resend.status, 200);
  const newCode = resend.body.token;
  assert.ok(newCode && newCode !== oldCode, 'resend should return a new code');
  const oldTry = await call('/auth/verify-email', 'POST', { email, token: oldCode });
  assert.ok([400,404,409].includes(oldTry.status), `old code should be invalid after resend, got ${oldTry.status}`);
  const newTry = await call('/auth/verify-email', 'POST', { email, token: newCode });
  assert.equal(newTry.status, 200);
});

test('A4-A6: old reset code cannot be reused after password reset', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a6b_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A6B', email, tenDangNhap: `a6b_${tag}`, matKhau: 'TestPass2026!' });
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });
  const forgot = await call('/auth/forgot-password', 'POST', { email });
  const code = forgot.body.token;
  const vr = await call('/auth/verify-reset-code', 'POST', { email, code });
  assert.equal(vr.status, 200);
  const reset = await call('/auth/reset-password', 'POST', { resetToken: vr.body.resetToken, matKhauMoi: 'NewPass2026!' });
  assert.equal(reset.status, 200);
  const reuseCode = await call('/auth/verify-reset-code', 'POST', { email, code });
  assert.ok([400,404,409].includes(reuseCode.status), `old reset code should be invalid after reset, got ${reuseCode.status}`);
});

test('A4-A6: reset token is single-use and old token cannot be reused', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `a6_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'A6', email, tenDangNhap: `a6_${tag}`, matKhau: 'TestPass2026!' });
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });
  const forgot = await call('/auth/forgot-password', 'POST', { email });
  assert.equal(forgot.status, 200);
  const code = forgot.body.token;
  const vr = await call('/auth/verify-reset-code', 'POST', { email, code });
  assert.equal(vr.status, 200);
  const resetToken = vr.body.resetToken;
  const r1 = await call('/auth/reset-password', 'POST', { resetToken, matKhauMoi: 'NewPass2026!' });
  assert.equal(r1.status, 200);
  const r2 = await call('/auth/reset-password', 'POST', { resetToken, matKhauMoi: 'AnotherPass2026!' });
  assert.ok([400,401,404].includes(r2.status), `reuse resetToken should fail, got ${r2.status}`);
  const loginOld = await call('/session', 'POST', { username: `a6_${tag}`, password: 'TestPass2026!' });
  assert.ok([401,403].includes(loginOld.status));
  const loginNew = await call('/session', 'POST', { username: `a6_${tag}`, password: 'NewPass2026!' });
  assert.equal(loginNew.status, 200);
});

