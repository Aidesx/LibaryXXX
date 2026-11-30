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

test('Locked reader cannot self-renew loan', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const tag = randomUUID().slice(0, 8);
  const reg = await call('/register', 'POST', { hoTen: 'LockR', email: 'lr_' + tag + '@t.local', tenDangNhap: 'lr_' + tag, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  await call('/auth/verify-email', 'POST', { email: 'lr_' + tag + '@t.local', token: reg.body.verificationToken });
  const reader = (await call('/session', 'POST', { username: 'lr_' + tag, password: 'TestPass2026!' })).cookie;
  const [g] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['GLR' + tag]);
  const [w] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['WLR' + tag]);
  const book = 'BLR' + tag.toUpperCase();
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'B', g.insertId, w.insertId]);
  const loan = await call('/loans', 'POST', { sach: [book], maDG: reg.body.maDG, maYeuCau: randomUUID() }, staff);
  assert.equal(loan.status, 201);
  await pool.execute('UPDATE DocGia SET trangThaiThe=?,lyDoKhoa=? WHERE maDG=?', ['KHOA', 'Vi phạm', reg.body.maDG]);
  const r = await call('/reader/loans/' + loan.body.maPhieu + '/renew', 'POST', {}, reader);
  assert.equal(r.status, 403);
  assert.match(String(r.body?.message || ''), /khóa/i);
});
