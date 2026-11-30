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

test('T1: Đăng ký email đã có -> 409, không tạo tài khoản', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `t1_${tag}@test.local`;
  const r1 = await call('/register', 'POST', { hoTen: 'T1', email, tenDangNhap: `t1a_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(r1.status, 201);
  const r2 = await call('/register', 'POST', { hoTen: 'T1b', email, tenDangNhap: `t1b_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(r2.status, 409);
  const [[count]] = await pool.execute('SELECT COUNT(*) AS c FROM NguoiDung WHERE LOWER(email)=?', [email]);
  assert.equal(Number(count.c), 1);
});

test('T11: Độc giả sửa ID phiếu của người khác -> 403 hoặc 404', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  async function reg(name) {
    const tag = randomUUID().slice(0, 8);
    const email = `${name}_${tag}@test.local`;
    const r = await call('/register', 'POST', { hoTen: name, email, tenDangNhap: `${name}_${tag}`, matKhau: 'TestPass2026!' });
    await call('/auth/verify-email', 'POST', { email, token: r.body.verificationToken });
    const s = await call('/session', 'POST', { username: `${name}_${tag}`, password: 'TestPass2026!' });
    return { cookie: s.cookie, maDG: r.body.maDG };
  }
  const a = await reg('t11a'); const b = await reg('t11b');
  const [genre] = await pool.execute("INSERT INTO TheLoai(tenTL) VALUES (?)", ['T11G'+randomUUID().slice(0,4)]);
  const [writer] = await pool.execute("INSERT INTO TacGia(tenTG) VALUES (?)", ['T11A'+randomUUID().slice(0,4)]);
  const book = 'T11B' + randomUUID().slice(0, 5).toUpperCase();
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T11 Book', genre.insertId, writer.insertId]);
  const loan = await call('/loans', 'POST', { sach: [book], maDG: a.maDG, maYeuCau: randomUUID() }, staff);
  assert.equal(loan.status, 201);
  const r = await call('/reader/loans/' + loan.body.maPhieu + '/renew', 'POST', {}, b.cookie);
  assert.ok([403, 404].includes(r.status), `got ${r.status}`);
});

test('T12: Độc giả gọi API quầy -> 403', async () => {
  const tag = randomUUID().slice(0, 8);
  const email = `t12_${tag}@test.local`;
  const r = await call('/register', 'POST', { hoTen: 'T12', email, tenDangNhap: `t12_${tag}`, matKhau: 'TestPass2026!' });
  await call('/auth/verify-email', 'POST', { email, token: r.body.verificationToken });
  const s = await call('/session', 'POST', { username: `t12_${tag}`, password: 'TestPass2026!' });
  const res = await call('/loans', 'GET', null, s.cookie);
  assert.equal(res.status, 403);
});

test('T13: Thủ thư gọi API admin -> 403', async () => {
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const res = await call('/admin/users', 'GET', null, staff);
  assert.equal(res.status, 403);
});
