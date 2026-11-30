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
  return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null), cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie };
};

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => '2026-11-01').listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('Admin can lock/unlock reader with reason (lyDoKhoa)', async () => {
  const admin = (await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD })).cookie;
  const tag = randomUUID().slice(0, 8);
  const reg = await call('/register', 'POST', { hoTen: 'Lock', email: `lock_${tag}@test.local`, tenDangNhap: `lock_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  await call('/auth/verify-email', 'POST', { email: `lock_${tag}@test.local`, token: reg.body.verificationToken });
  const maDG = reg.body.maDG;
  assert.ok(maDG, 'maDG should be returned');
  const lock = await call('/admin/readers/' + maDG, 'PUT', { tenTrenThe: 'Lock', trangThaiThe: 'KHOA', lyDoKhoa: 'Vi phạm quy định' }, admin);
  assert.equal(lock.status, 200);
  assert.equal(lock.body.trangThaiThe, 'KHOA');
  assert.equal(lock.body.lyDoKhoa, 'Vi phạm quy định');
  const detail = await call('/admin/readers/' + maDG, 'GET', null, admin);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.trangThaiThe, 'KHOA');
  assert.equal(detail.body.lyDoKhoa, 'Vi phạm quy định');
  const unlock = await call('/admin/readers/' + maDG, 'PUT', { tenTrenThe: 'Lock', trangThaiThe: 'HOAT_DONG', lyDoKhoa: '' }, admin);
  assert.equal(unlock.status, 200);
  assert.equal(unlock.body.trangThaiThe, 'HOAT_DONG');
});
