import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';
import { expireHolds } from '../server/modules/holds/service.js';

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

async function regReader(prefix) {
  const tag = randomUUID().slice(0, 8);
  const email = `${prefix}_${tag}@test.local`;
  const username = `${prefix}_${tag}`;
  const r = await call('/register', 'POST', { hoTen: prefix, email, tenDangNhap: username, matKhau: 'TestPass2026!' });
  assert.equal(r.status, 201);
  await call('/auth/verify-email', 'POST', { email, token: r.body.verificationToken });
  const s = await call('/session', 'POST', { username, password: 'TestPass2026!' });
  assert.equal(s.status, 200);
  return { cookie: s.cookie, maDG: r.body.maDG, email, username };
}

test('T6: Gia hạn sách có người giữ bị từ chối', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const a = await regReader('t6a');
  const b = await regReader('t6b');
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const book = 'T6B' + tag;
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T6G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T6A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T6 Book', genre.insertId, writer.insertId]);

  day = '2026-11-01';
  const loan = await call('/loans', 'POST', { sach: [book], maDG: a.maDG, maYeuCau: randomUUID() }, staff);
  assert.equal(loan.status, 201);
  const hold = await call('/reader/holds', 'POST', { maSach: book }, b.cookie);
  assert.ok([200,201].includes(hold.status));
  const renew = await call(`/reader/loans/${loan.body.maPhieu}/renew`, 'POST', {}, a.cookie);
  assert.ok([400,409,422].includes(renew.status), `renew should be rejected, got ${renew.status} ${JSON.stringify(renew.body)}`);
});

test('T9: Người đầu hàng không đến nhận -> chuyển người kế tiếp', async () => {
  const a = await regReader('t9a');
  const b = await regReader('t9b');
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const book = 'T9B' + tag;
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T9G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T9A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T9 Book', genre.insertId, writer.insertId]);

  day = '2026-11-01';
  const h1 = await call('/reader/holds', 'POST', { maSach: book }, a.cookie);
  assert.ok([200,201].includes(h1.status));
  assert.equal(h1.body.trangThai, 'SAN_SANG');
  const h2 = await call('/reader/holds', 'POST', { maSach: book }, b.cookie);
  assert.ok([200,201].includes(h2.status));
  assert.equal(h2.body.trangThai, 'CHO_SACH');

  // expire first hold
  day = '2026-11-10';
  await expireHolds(pool, day);
  const holdsA = await call('/reader/holds', 'GET', null, a.cookie);
  const holdsB = await call('/reader/holds', 'GET', null, b.cookie);
  const ha = holdsA.body.find(h => Number(h.maYeuCauGiu) === Number(h1.body.maYeuCauGiu));
  const hb = holdsB.body.find(h => Number(h.maYeuCauGiu) === Number(h2.body.maYeuCauGiu));
  assert.ok(!ha || ['HET_HAN', 'DA_HUY'].includes(ha.trangThai), `h1 should be expired/cancelled, got ${ha?.trangThai}`);
  assert.equal(hb?.trangThai, 'SAN_SANG');
});
