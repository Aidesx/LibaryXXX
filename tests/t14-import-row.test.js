import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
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

test('T14: File/nhập có dòng lỗi báo đúng dòng', async () => {
  const admin = (await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD })).cookie;
  const books = [
    { tenSach: 'OK Book', tenTG: 'TG', tenTL: 'TL', soLuongTong: 1 },
    { tenSach: '', tenTG: 'TG', tenTL: 'TL', soLuongTong: 1 }, // invalid - missing title
    { tenSach: 'OK2', tenTG: 'TG2', tenTL: 'TL2', soLuongTong: 1 },
  ];
  const res = await call('/admin/books/import', 'POST', { books }, admin);
  assert.equal(res.status, 200);
  assert.equal(res.body.created, 2);
  assert.equal(res.body.skipped, 1);
  assert.ok(Array.isArray(res.body.errors) && res.body.errors.length >= 1);
  assert.equal(res.body.errors[0].row, 2);
  assert.ok(res.body.errors[0].message);
});
