import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, verifyPassword, validatePasswordStrength } from '../../server/security/password.mjs';

test('hash khác nhau mỗi lần và verify đúng', async () => {
  const a = await hashPassword('Matkhau123'), b = await hashPassword('Matkhau123');
  assert.notEqual(a, b);
  assert.ok(await verifyPassword('Matkhau123', a));
});
test('sai mật khẩu / hash hỏng bị từ chối', async () => {
  const h = await hashPassword('Matkhau123');
  assert.equal(await verifyPassword('matkhau123', h), false);
  assert.equal(await verifyPassword('x', 'rac'), false);
  assert.equal(await verifyPassword('x', null), false);
});
test('hash không chứa mật khẩu gốc', async () => {
  assert.ok(!(await hashPassword('Matkhau123')).includes('Matkhau123'));
});
test('chính sách mật khẩu', () => {
  assert.equal(validatePasswordStrength('abc').ok, false);
  assert.equal(validatePasswordStrength('abcdefgh').ok, false);
  assert.equal(validatePasswordStrength('admin123').ok, false);
  assert.equal(validatePasswordStrength('thuthu2024x', { username: 'thuthu' }).ok, false);
  assert.equal(validatePasswordStrength('a'.repeat(200) + '1').ok, false);
  assert.equal(validatePasswordStrength('Thuvien2024').ok, true);
});
