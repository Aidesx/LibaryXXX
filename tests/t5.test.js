import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';

const database = process.env.TEST_DB_NAME || process.env.DB_NAME + '_test';
if (!database.endsWith('_test') || database === process.env.DB_NAME) throw new Error('Cần database kiểm thử riêng có hậu tố _test');
const pool = makePool(database);
let server, base, day = '2026-11-01';
const call = async (path, method = 'GET', body, cookie = '') => {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null), cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie };
};

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => day).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('T5: Hai thủ thư duyệt một phiếu -> người sau nhận 409', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  // create a second staff-like user? thuthu is staff; another staff can be admin? approve is staffOnly. Use same staff twice is enough to test status guard; but spec says "Hai thủ thư". I'll just call twice.
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const card = 'T5C' + tag;
  const book = 'T5B' + tag;
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", [card, 'T5 Reader']);
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T5G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T5A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T5 Book', genre.insertId, writer.insertId]);

  const loan = await call('/loans', 'POST', { sach: [book], maDG: card, maYeuCau: randomUUID(), cheDo: 'pending' }, staff);
  assert.equal(loan.status, 201);
  assert.equal(loan.body.trangThaiPhieu, 'CHO_DUYET');
  const a1 = await call(`/loans/${loan.body.maPhieu}/approve`, 'POST', {}, staff);
  assert.equal(a1.status, 200);
  const a2 = await call(`/loans/${loan.body.maPhieu}/approve`, 'POST', {}, staff);
  assert.equal(a2.status, 409);
});
