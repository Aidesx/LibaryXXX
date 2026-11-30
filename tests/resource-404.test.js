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

test('Resource not found returns 404', async () => {
  const adminLogin = await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD });
  assert.equal(adminLogin.status, 200);
  const admin = adminLogin.cookie;
  const staffLogin = await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD });
  assert.equal(staffLogin.status, 200);
  const staff = staffLogin.cookie;

  // public/catalog
  const cat = await call('/catalog/NOPE123', 'GET');
  assert.equal(cat.status, 404);

  // staff loan detail
  const loan = await call('/loans/999999', 'GET', null, staff);
  assert.equal(loan.status, 404);

  // admin resources
  for (const p of ['/admin/readers/NONE', '/admin/books/NONE', '/admin/users/999999', '/admin/news/999999', '/admin/suggestions/999999', '/admin/reviews/999999']) {
    const r = await call(p, 'GET', null, admin);
    assert.ok([404,405].includes(r.status), `${p} should be 404/405, got ${r.status}`);
  }

  // reader accessing nonexistent own-scope resource should be 404 or 403
  const tag = Date.now().toString(36);
  const reg = await call('/register', 'POST', { hoTen: 'R404', email: `r404_${tag}@test.local`, tenDangNhap: `r404_${tag}`, matKhau: 'TestPass2026!' });
  assert.equal(reg.status, 201);
  await call('/auth/verify-email', 'POST', { email: `r404_${tag}@test.local`, token: reg.body.verificationToken });
  const s = await call('/session', 'POST', { username: `r404_${tag}`, password: 'TestPass2026!' });
  const rev404 = await call('/reader/reviews','POST',{maSach:'NOBOOK',diem:5,noiDung:'x'}, s.cookie);
  assert.equal(rev404.status, 404, `review missing book should be 404, got ${rev404.status}`);
  const r1 = await call('/reader/loans/999999', 'GET', null, s.cookie);
  assert.ok([403,404].includes(r1.status), `reader loan 404/403 got ${r1.status}`);

  // deleted resource returns 404
  const bRes = await call('/admin/books', 'POST', { tenSach: 'Del404', tenTG: 'A', tenTL: 'B', soLuongTong: 1 }, admin);
  assert.equal(bRes.status, 201);
  const code = bRes.body.maSach;
  const del = await call('/admin/books/' + code, 'DELETE', null, admin);
  assert.equal(del.status, 204);
  const afterDel = await call('/catalog/' + code, 'GET');
  assert.equal(afterDel.status, 404, `deleted catalog should be 404, got ${afterDel.status}`);
  const afterDelAdmin = await call('/admin/books/' + code, 'GET', null, admin);
  assert.ok([404,405].includes(afterDelAdmin.status), `deleted admin book should be 404/405, got ${afterDelAdmin.status}`);

  // missing mutations/resources
  for (const [p, m, body] of [['/loans/999999/approve','POST',{}], ['/loans/999999/reject','POST',{}], ['/loans/999999/returns','POST',{}], ['/holds/999999/checkout','POST',{}], ['/holds/999999/reject','POST',{}], ['/loans/999999/handover','POST',{}], ['/fines/999999/pay','POST',{}], ['/loans/999999/report-lost','POST',{}], ['/loans/999999/resolve-lost','POST',{}], ['/copies','POST',{maSach:'NOBOOK'}], ['/copies/NONE','PUT',{tinhTrang:'TOT'}], ['/copies/NONE','DELETE',null]]) {
    const r = await call(p, m, body, staff);
    assert.ok([404,400].includes(r.status), `${m} ${p} should be 404/400, got ${r.status}`);
  }
  // missing admin resources on mutation
  for (const [p,m,body] of [['/admin/news/999999','DELETE',null],['/admin/news/999999','PUT',{tieuDe:'T',noiDung:'N',hienThi:false}],['/admin/readers/NONE','DELETE',null],['/admin/authors/999999','PUT',{tenTG:'X'}],['/admin/genres/999999','PUT',{tenTL:'X'}],['/admin/publishers/999999','PUT',{tenNXB:'X'}],['/admin/suggestions/999999','PUT',{trangThai:'DA_DUYET'}],['/admin/users/999999','DELETE',null],['/admin/copies/NONE','DELETE',null],['/admin/copies/NONE','PUT',{tinhTrang:'TOT'}], ['/admin/copies','POST',{maSach:'NOBOOK'}]]) {
    const r = await call(p,m,body,admin);
    assert.ok([404,400].includes(r.status), `${m} ${p} should be 404/400, got ${r.status}`);
  }
  // missing user update should be 404 even with incomplete body (existence checked before validation)
  for (const body of [{}, {tenDangNhap:'missing_user',hoTen:'X',vaiTro:'THU_THU'}]) {
    const r = await call('/admin/users/999999','PUT',body,admin);
    assert.equal(r.status, 404, `PUT /admin/users/999999 should be 404, got ${r.status}`);
  }
  for (const [p,body] of [['/admin/authors/999999',{}],['/admin/genres/999999',{}],['/admin/publishers/999999',{}],['/admin/news/999999',{}],['/admin/suggestions/999999',{}],['/admin/readers/NONE',{}],['/admin/copies/NONE',{}],['/admin/config/NO_SUCH_KEY',{}],['/admin/books/NOBOOK',{}],['/admin/reviews/999999',{}]]) {
    const r = await call(p,'PUT',body,admin);
    assert.equal(r.status, 404, `PUT ${p} empty body should be 404, got ${r.status}`);
  }
  // staff missing book should be 404 even with invalid body (existence checked before validation)
  {
    const r = await call('/stock-check','POST',{maSach:'NOBOOK',soLuongThucTe:-1},staff);
    assert.equal(r.status, 404, `POST /stock-check missing book invalid body should be 404, got ${r.status}`);
  }
  // staff missing loan/fine should be 404 even with invalid body (existence checked before validation)
  for (const [p,body] of [['/fines/999999/pay',{}], ['/fines/999999/pay',{soTien:-1}], ['/loans/999999/returns',{}], ['/loans/999999/returns',{sach:[]}]] ) {
    const r = await call(p,'POST',body,staff);
    assert.equal(r.status, 404, `POST ${p} invalid body should be 404, got ${r.status}`);
  }
  // staff missing copy should be 404 even with invalid body
  {
    const r = await call('/copies/999999','PUT',{viTri:'x'.repeat(100)},staff);
    assert.equal(r.status, 404, `PUT /copies/999999 long body should be 404, got ${r.status}`);
  }

  // reader missing resources
  for (const [p,m,body] of [['/reader/holds/999999','DELETE',null], ['/reader/reviews/999999','DELETE',null], ['/reader/reviews/999999','PUT',{diem:5,noiDung:'x'}], ['/reader/favorites','POST',{maSach:'NOBOOK'}], ['/reader/favorites/NOBOOK','PUT',{maSach:'NOBOOK'}], ['/reader/favorites/NOBOOK','DELETE',null], ['/reader/holds','POST',{maSach:'NOBOOK'}]]) {
    const r = await call(p,m,body,s.cookie);
    assert.ok([404,400].includes(r.status), `reader ${m} ${p} should be 404/400, got ${r.status}`);
  }
  // reader review missing resource should be 404 even with invalid body (existence checked before validation)
  for (const [p,m,body] of [['/reader/reviews/999999','PUT',{}], ['/reader/reviews','POST',{maSach:'NOBOOK',diem:999}]]) {
    const r = await call(p,m,body,s.cookie);
    assert.equal(r.status, 404, `reader ${m} ${p} invalid body should be 404, got ${r.status}`);
  }
});


test('Restore validation returns 400/403/404', async () => {
  const adminLogin = await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD });
  assert.equal(adminLogin.status, 200);
  const admin = adminLogin.cookie;
  const r1 = await call('/admin/restore', 'POST', { filename: 'x.sql', confirm: 'NO' }, admin);
  assert.equal(r1.status, 400);
  const r2 = await call('/admin/restore', 'POST', { filename: '../x.sql', confirm: 'RESTORE' }, admin);
  assert.equal(r2.status, 400);
  const r3 = await call('/admin/restore', 'POST', { filename: 'nope-missing.sql', confirm: 'RESTORE' }, admin);
  assert.equal(r3.status, 404);
  const staffLogin = await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD });
  const r4 = await call('/admin/restore', 'POST', { filename: 'x.sql', confirm: 'RESTORE' }, staffLogin.cookie);
  assert.equal(r4.status, 403);
});
