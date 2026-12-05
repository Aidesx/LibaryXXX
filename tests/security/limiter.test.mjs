import test from 'node:test';
import assert from 'node:assert/strict';
import { LoginLimiter } from '../../server/security/loginLimiter.mjs';

test('khóa sau đủ số lần sai và tự mở khi hết hạn', () => {
  let t = 0;
  const l = new LoginLimiter({ maxAttempts: 3, lockMs: 1000, now: () => t });
  l.recordFailure('a'); l.recordFailure('a');
  assert.equal(l.status('a').locked, false);
  l.recordFailure('a');
  assert.equal(l.status('a').locked, true);
  t = 1001;
  assert.equal(l.status('a').locked, false);
});
test('thành công thì xóa bộ đếm; các key độc lập', () => {
  const l = new LoginLimiter({ maxAttempts: 3 });
  l.recordFailure('a'); l.recordFailure('b');
  l.recordSuccess('a');
  assert.equal(l.status('a').failures, 0);
  assert.equal(l.status('b').failures, 1);
});
test('hết cửa sổ thời gian thì đếm lại', () => {
  let t = 0;
  const l = new LoginLimiter({ maxAttempts: 3, windowMs: 100, now: () => t });
  l.recordFailure('a'); t = 200;
  assert.equal(l.status('a').failures, 0);
});
