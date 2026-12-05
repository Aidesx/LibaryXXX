// Băm & kiểm tra mật khẩu bằng scrypt (có sẵn trong Node, không cần thư viện ngoài).
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const N = 16384, R = 8, P = 1, KEYLEN = 64;
export const MAX_PASSWORD_LENGTH = 128; // chặn DoS bằng mật khẩu cực dài

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    throw new TypeError('Mật khẩu không hợp lệ');
  }
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  if (password.length > MAX_PASSWORD_LENGTH) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const salt = Buffer.from(saltB64, 'base64');
  const expected = Buffer.from(keyB64, 'base64');
  try {
    const actual = await scryptAsync(password, salt, expected.length, { N: +n, r: +r, p: +p });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

const COMMON = new Set(['12345678', 'password', 'password1', 'qwerty123', '11111111', 'abc12345', 'matkhau123', 'admin123']);

export function validatePasswordStrength(password, { username = '' } = {}) {
  const errors = [];
  if (typeof password !== 'string') return { ok: false, errors: ['Mật khẩu không hợp lệ'] };
  if (password.length < 8) errors.push('Mật khẩu tối thiểu 8 ký tự');
  if (password.length > MAX_PASSWORD_LENGTH) errors.push(`Mật khẩu tối đa ${MAX_PASSWORD_LENGTH} ký tự`);
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.push('Mật khẩu phải có cả chữ và số');
  if (COMMON.has(password.toLowerCase())) errors.push('Mật khẩu quá phổ biến');
  if (username && password.toLowerCase().includes(String(username).toLowerCase())) {
    errors.push('Mật khẩu không được chứa tên đăng nhập');
  }
  return { ok: errors.length === 0, errors };
}
