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

test('T2: dùng lại mã khôi phục/reset token đã dùng bị từ chối', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `t2_${tag}@test.local`;
  const reg = await call('/register', 'POST', { hoTen: 'T2', email, tenDangNhap: `t2_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });

  const forgot = await call('/auth/forgot-password', 'POST', { email });
  assert.equal(forgot.status, 200);
  const vr = await call('/auth/verify-reset-code', 'POST', { email, code: forgot.body.token });
  assert.equal(vr.status, 200);
  const reset1 = await call('/auth/reset-password', 'POST', { resetToken: vr.body.resetToken, matKhauMoi: 'NewPass2026!' });
  assert.equal(reset1.status, 200);
  const reset2 = await call('/auth/reset-password', 'POST', { resetToken: vr.body.resetToken, matKhauMoi: 'Another2026!' });
  assert.ok([400, 401, 409].includes(reset2.status), `reuse should be rejected, got ${reset2.status}`);
});

test('T10: ghi nộp một khoản hai lần - lần hai bị chặn', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const card = 'T10C' + tag;
  const book = 'T10B' + tag;
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", [card, 'T10 Reader']);
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T10G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T10A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T10 Book', genre.insertId, writer.insertId]);

  day = '2026-11-01';
  const loan = await call('/loans', 'POST', { sach: [book], maDG: card, maYeuCau: randomUUID() }, staff);
  assert.equal(loan.status, 201);
  const id = loan.body.maPhieu;
  day = '2026-11-20'; // overdue
  await call('/loans/' + id + '/returns', 'POST', { sach: [book] }, staff); // creates fine
  const [[f]] = await pool.execute("SELECT COALESCE(SUM(GREATEST(0,DATEDIFF(c.ngayTra,p.ngayHenTra))*p.mucPhatNgay),0) AS fine FROM ChiTietPhieuMuon c JOIN PhieuMuon p USING(maPhieu) WHERE c.maPhieu=? AND c.ngayTra IS NOT NULL", [id]);
  const fine = Number(f.fine);
  assert.ok(fine > 0, 'should have fine');

  const pay1 = await call('/fines/' + id + '/pay', 'POST', { soTien: fine }, staff);
  assert.equal(pay1.status, 200);
  const pay2 = await call('/fines/' + id + '/pay', 'POST', { soTien: fine }, staff);
  assert.ok([400, 409].includes(pay2.status), `second pay should be blocked, got ${pay2.status} ${JSON.stringify(pay2.body)}`);
});

test('T15: xóa sách đang được mượn bị chặn', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const admin = (await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD })).cookie;
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const card = 'T15C' + tag;
  const book = 'T15B' + tag;
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", [card, 'T15 Reader']);
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T15G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T15A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T15 Book', genre.insertId, writer.insertId]);

  day = '2026-11-01';
  const loan = await call('/loans', 'POST', { sach: [book], maDG: card, maYeuCau: randomUUID() }, staff);
  assert.equal(loan.status, 201);

  const del = await call('/admin/books/' + book, 'DELETE', null, admin);
  assert.ok([400, 409].includes(del.status), `delete borrowed book should be blocked, got ${del.status} ${JSON.stringify(del.body)}`);
});
