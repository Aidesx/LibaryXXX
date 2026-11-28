import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, businessDay } from '../server/db/index.js';
import { createRateLimiter } from '../server/rate-limit.js';
import {
  bookCodes,
  code,
  number,
  password,
  positiveId,
  readerUsername,
  staffUsername,
  uuid
} from '../server/validation.js';

test('chuẩn hóa và kiểm tra mã', () => {
  assert.equal(code(' s01 ', 'sách'), 'S01');
  assert.throws(() => code('mã có dấu cách', 'sách'), error => error.status === 400);
  assert.deepEqual(bookCodes(['b', 'a']), ['A', 'B']);
  assert.throws(() => bookCodes(['a', 'A']), error => error.status === 400);
  assert.throws(() => bookCodes([]), error => error.status === 400);
});

test('kiểm tra UUID, mật khẩu và tên đăng nhập', () => {
  const key = '123e4567-e89b-12d3-a456-426614174000';
  assert.equal(uuid(key), key);
  assert.throws(() => uuid('không-phải-uuid'), error => error.status === 400);
  assert.equal(password('12345678'), '12345678');
  assert.throws(() => password('1234567'), error => error.status === 400);
  assert.equal(readerUsername('nguyen.van_a'), 'nguyen.van_a');
  assert.throws(() => staffUsername('thu thu'), error => error.status === 400);
});

test('kiểm tra số và mã dương', () => {
  assert.equal(number('12', 'số lượng', 1, 20), 12);
  assert.throws(() => number('1.5', 'số lượng', 1, 20), error => error.status === 400);
  assert.throws(() => number('0', 'số lượng', 1, 20), error => error.status === 400);
  assert.equal(positiveId('7', 'phiếu'), 7);
  assert.throws(() => positiveId('0', 'phiếu'), error => error.status === 400);
});

test('cộng ngày qua tháng, năm và năm nhuận', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-11-01', 14), '2026-11-15');
  assert.match(businessDay(), /^\d{4}-\d{2}-\d{2}$/);
});

test('giới hạn tần suất chặn và có thể đặt lại', () => {
  const limit = createRateLimiter({ windowMs: 60000, max: 2, message: 'quá nhiều' });
  limit('a');
  limit('a');
  assert.throws(() => limit('a'), error => error.status === 429 && error.message === 'quá nhiều');
  limit.reset('a');
  limit('a');
});
