import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthService } from '../../server/security/authService.mjs';
import { createAuthHandlers } from '../../server/security/authHandlers.mjs';
import { hashPassword } from '../../server/security/password.mjs';
import { LoginLimiter } from '../../server/security/loginLimiter.mjs';
import { fakeRes, fakeSession, memoryUsers } from './helpers.mjs';

async function setup() {
  const users = memoryUsers([{ id: 1, username: 'thuthu', passwordHash: await hashPassword('Thuvien2024'), role: 'thuthu' }]);
  const service = createAuthService({ users, userLimiter: new LoginLimiter({ maxAttempts: 5 }) });
  return { users, service, h: createAuthHandlers({ service }) };
}
const req = (session, body) => ({ session, body, ip: '9.9.9.9' });

test('service: đăng nhập đúng/sai, không lộ tài khoản tồn tại hay không', async () => {
  const { service } = await setup();
  const ok = await service.login({ username: 'thuthu', password: 'Thuvien2024' });
  assert.equal(ok.ok, true); assert.equal(ok.user.role, 'thuthu'); assert.equal(ok.user.passwordHash, undefined);
  const a = await service.login({ username: 'thuthu', password: 'sai' });
  const b = await service.login({ username: 'khongco', password: 'sai' });
  assert.deepEqual(a, b);
});
test('service: chống SQL injection ở tên đăng nhập', async () => {
  const { service } = await setup();
  const r = await service.login({ username: "' OR '1'='1", password: 'x' });
  assert.equal(r.code, 'INVALID_CREDENTIALS');
});
test('service: khóa sau 5 lần sai, kể cả khi sau đó nhập đúng', async () => {
  const { service } = await setup();
  for (let i = 0; i < 5; i++) await service.login({ username: 'thuthu', password: 'sai' });
  const r = await service.login({ username: 'thuthu', password: 'Thuvien2024' });
  assert.equal(r.code, 'LOCKED'); assert.ok(r.retryAfterSec > 0);
});
test('service: đăng ký luôn là độc giả dù client gửi role admin', async () => {
  const { service, users } = await setup();
  const r = await service.register({ username: 'bandoc01', password: 'Matkhau2024', email: 'a@b.vn', fullName: 'A', role: 'admin' });
  assert.equal(r.ok, true); assert.equal(r.user.role, 'docgia');
  assert.equal(users.list.at(-1).role, 'docgia');
  assert.notEqual(users.list.at(-1).passwordHash, 'Matkhau2024');
});
test('service: đăng ký bị từ chối khi trùng tên/mật khẩu yếu', async () => {
  const { service } = await setup();
  assert.equal((await service.register({ username: 'thuthu', password: 'Matkhau2024', email: 'a@b.vn' })).code, 'USERNAME_TAKEN');
  assert.equal((await service.register({ username: 'abc', password: '123', email: 'x' })).code, 'VALIDATION');
});
test('handler: đăng nhập tạo session mới + CSRF token', async () => {
  const { h } = await setup();
  const session = fakeSession({ junk: 1 }); const res = fakeRes();
  await h.login(req(session, { username: 'thuthu', password: 'Thuvien2024' }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(session.user.username, 'thuthu');
  assert.equal(session.junk, undefined); // session đã regenerate
  assert.ok(res.body.csrfToken);
});
test('handler: sai 3 lần thì bắt buộc mã xác nhận', async () => {
  const { h } = await setup();
  const session = fakeSession();
  for (let i = 0; i < 3; i++) await h.login(req(session, { username: 'thuthu', password: 'sai' }), fakeRes());
  const noCaptcha = fakeRes();
  await h.login(req(session, { username: 'thuthu', password: 'Thuvien2024' }), noCaptcha);
  assert.equal(noCaptcha.statusCode, 400); assert.equal(noCaptcha.body.code, 'CAPTCHA_INVALID');
  h.captcha(req(session, {}), fakeRes());
  const ans = session.captcha.answer;
  const res = fakeRes();
  await h.login(req(session, { username: 'thuthu', password: 'Thuvien2024', captcha: ans }), res);
  assert.equal(res.statusCode, 200);
});
test('handler: đăng ký cần captcha đúng và chỉ dùng được một lần', async () => {
  const { h } = await setup();
  const session = fakeSession();
  h.captcha(req(session, {}), fakeRes());
  const body = { username: 'bandoc02', password: 'Matkhau2024', email: 'a@b.vn', captcha: session.captcha.answer };
  const r1 = fakeRes(); await h.register(req(session, body), r1);
  assert.equal(r1.statusCode, 201);
  const r2 = fakeRes(); await h.register(req(session, { ...body, username: 'bandoc03' }), r2);
  assert.equal(r2.statusCode, 400);
});
