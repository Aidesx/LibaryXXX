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
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] || cookie };
};

async function registerAndLogin(name) {
  const tag = randomUUID().slice(0, 8);
  const email = `${name}_${tag}@test.local`;
  const username = `${name}_${tag}`;
  const password = 'TestPass2026!';
  const reg = await call('/register', 'POST', { hoTen: name, email, tenDangNhap: username, matKhau: password });
  assert.equal(reg.status, 201);
  const verify = await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });
  assert.equal(verify.status, 200);
  const login = await call('/session', 'POST', { username, password });
  assert.equal(login.status, 200);
  return { cookie: login.cookie, maDG: reg.body.maDG, maND: reg.body.maND, email, username };
}

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => day).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});

after(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
  await pool.end();
});

test('Reader IDOR: cannot access/mutate another reader resources', async () => {
  const adminLogin = await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD });
  assert.equal(adminLogin.status, 200);
  const admin = adminLogin.cookie;

  const a = await registerAndLogin('Alice');
  const b = await registerAndLogin('Bob');

  // create book and loan for A
  const tag = randomUUID().slice(0, 6);
  const [genre] = await pool.execute("INSERT INTO TheLoai(tenTL) VALUES (?)", ['IDOR Genre ' + tag]);
  const [writer] = await pool.execute("INSERT INTO TacGia(tenTG) VALUES (?)", ['IDOR Author ' + tag]);
  const bookId = 'IDOR' + randomUUID().slice(0, 6).toUpperCase();
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [bookId, 'IDOR Book', genre.insertId, writer.insertId]);

  const loanRes = await call('/loans', 'POST', { sach: [bookId], maDG: a.maDG, maYeuCau: randomUUID() }, admin);
  assert.equal(loanRes.status, 201);
  const loanId = loanRes.body.maPhieu;

  // create hold for A on another book
  const book2 = 'ID2' + randomUUID().slice(0, 6).toUpperCase();
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,0)', [book2, 'IDOR Book 2', genre.insertId, writer.insertId]);
  const holdRes = await call('/reader/holds', 'POST', { maSach: book2 }, a.cookie);
  assert.equal(holdRes.status, 201);
  const holdId = holdRes.body.maYeuCauGiu;

  // create review by A
  const revRes = await call('/reader/reviews', 'POST', { maSach: bookId, diem: 5, noiDung: 'hay' }, a.cookie);
  assert.equal(revRes.status, 201);
  const [[rev]] = await pool.execute('SELECT maDanhGia FROM DanhGia WHERE maDG=? AND maSach=?', [a.maDG, bookId]);

  // B cannot act on A's loan
  for (const [name, p, m, body] of [
    ['renew', `/reader/loans/${loanId}/renew`, 'POST', {}],
    ['cancel', `/reader/loans/${loanId}/cancel`, 'POST', {}],
    ['report-lost', `/reader/loans/${loanId}/report-lost`, 'POST', { maSach: bookId, loai: 'MAT' }],
    ['pay-fine', `/reader/fines/${loanId}/pay`, 'POST', { soTien: 1000 }],
    ['detail', `/reader/loans/${loanId}`, 'GET', null],
  ]) {
    const r = await call(p, m, body, b.cookie);
    assert.ok([403, 404].includes(r.status), `${name} should be 403/404, got ${r.status} ${JSON.stringify(r.body)}`);
  }

  // B cannot delete A's hold
  const delHold = await call('/reader/holds/' + holdId, 'DELETE', null, b.cookie);
  assert.ok([403, 404].includes(delHold.status), `delete hold got ${delHold.status}`);

  // B cannot edit/delete A's review
  const editRev = await call('/reader/reviews/' + rev.maDanhGia, 'PUT', { diem: 1, noiDung: 'xau' }, b.cookie);
  assert.ok([403, 404].includes(editRev.status), `edit review got ${editRev.status}`);
  const delRev = await call('/reader/reviews/' + rev.maDanhGia, 'DELETE', null, b.cookie);
  assert.ok([403, 404].includes(delRev.status), `delete review got ${delRev.status}`);

  // B's own lists should not include A's resources
  const bLoans = await call('/reader/loans', 'GET', null, b.cookie);
  assert.equal(bLoans.status, 200);
  assert.ok(!bLoans.body.some(x => String(x.maPhieu) === String(loanId)), 'B should not see A loan');

  const bHolds = await call('/reader/holds', 'GET', null, b.cookie);
  assert.equal(bHolds.status, 200);
  assert.ok(!bHolds.body.some(x => String(x.maYeuCauGiu) === String(holdId)), 'B should not see A hold');

  const bNotifs = await call('/reader/notifications', 'GET', null, b.cookie);
  assert.equal(bNotifs.status, 200);
  assert.ok(!bNotifs.body.some(x => String(x.maPhieu) === String(loanId)), 'B should not see A loan notifications');

  // admin/staff cannot use reader endpoints
  for (const [p,m] of [['/reader/me','GET'],['/reader/loans','GET'],['/reader/holds','GET'],['/reader/fines','GET'],['/reader/notifications','GET']]) {
    const r = await call(p,m,null,admin);
    assert.equal(r.status, 403, `staff should be 403 on ${p}`);
  }
});
