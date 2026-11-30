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

async function registerAndLogin(name) {
  const tag = randomUUID().slice(0, 8);
  const email = `${name}_${tag}@test.local`;
  const username = `${name}_${tag}`;
  const password = 'TestPass2026!';
  const reg = await call('/register', 'POST', { hoTen: name, email, tenDangNhap: username, matKhau: password });
  assert.equal(reg.status, 201);
  await call('/auth/verify-email', 'POST', { email, token: reg.body.verificationToken });
  const login = await call('/session', 'POST', { username, password });
  assert.equal(login.status, 200);
  return { cookie: login.cookie, maDG: reg.body.maDG };
}

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => '2026-11-01').listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
});
after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('Role boundaries: unauth/reader/staff/admin access control', async () => {
  const reader = await registerAndLogin('Rdr');
  const staff = (await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD })).cookie;
  const admin = (await call('/session', 'POST', { username: 'admin', password: process.env.DEMO_PASSWORD })).cookie;

  // unauthenticated
  for (const [p, m, body] of [['/admin/overview','GET',null], ['/loans','GET',null], ['/holds','GET',null], ['/fines','GET',null], ['/stock-check','GET',null], ['/copies','GET',null], ['/reader/me','GET',null], ['/account/password','PUT',{matKhauCu:'x',matKhauMoi:'xxxxxxxx'}]]) {
    const r = await call(p, m, body, '');
    assert.equal(r.status, 401, `unauth ${m} ${p} should be 401, got ${r.status}`);
  }

  // reader cannot access admin or staff circulation
  for (const [p, m, body] of [['/admin/overview','GET',null], ['/admin/users','GET',null], ['/loans','GET',null], ['/loans/1','GET',null], ['/loans','POST',{}], ['/holds','GET',null], ['/holds/1/checkout','POST',{}], ['/holds/1/reject','POST',{}], ['/fines','GET',null], ['/fines/1/pay','POST',{soTien:1000}], ['/stock-check','GET',null], ['/stock-check','POST',{}], ['/copies','GET',null], ['/books','GET',null], ['/readers/ABC','GET',null], ['/rules','GET',null]]) {
    const r = await call(p, m, body, reader.cookie);
    assert.equal(r.status, 403, `reader ${m} ${p} should be 403, got ${r.status}`);
  }

  // staff/admin cannot access reader-only endpoints
  for (const roleCookie of [staff, admin]) {
    for (const [p, m, body] of [
      ['/reader/me','GET',null], ['/reader/me','PUT',{tenTrenThe:'X'}],
      ['/reader/loans','GET',null], ['/reader/loans/1','GET',null],
      ['/reader/loans/1/renew','POST',{}], ['/reader/loans/1/cancel','POST',{}], ['/reader/loans/1/report-lost','POST',{maSach:'X'}],
      ['/reader/holds','GET',null], ['/reader/holds','POST',{maSach:'X'}], ['/reader/holds/1','DELETE',null],
      ['/reader/fines','GET',null], ['/reader/fines/1/pay','POST',{soTien:1000}],
      ['/reader/notifications','GET',null],
      ['/reader/favorites','GET',null], ['/reader/favorites','POST',{maSach:'X'}], ['/reader/favorites/X','DELETE',null],
      ['/reader/reviews','GET',null], ['/reader/reviews','POST',{maSach:'X',diem:5}], ['/reader/reviews/1','PUT',{diem:4}], ['/reader/reviews/1','DELETE',null],
      ['/reader/suggest-purchase','POST',{tenSach:'X'}], ['/reader/suggestions','GET',null],
    ]) {
      const r = await call(p, m, body, roleCookie);
      assert.equal(r.status, 403, `non-reader ${m} ${p} should be 403, got ${r.status}`);
    }
  }

  // staff cannot access admin-only
  for (const [p, m] of [
    ['/admin/overview','GET'], ['/admin/users','GET'], ['/admin/config','GET'], ['/admin/backups','GET'],
    ['/admin/restore','POST'], ['/admin/audit','GET'], ['/admin/suggestions','GET'], ['/admin/reviews','GET'],
    ['/admin/reports/overdue','GET'], ['/admin/reports/top-books','GET'], ['/admin/reports/fines','GET'],
  ]) {
    const r = await call(p, m, m === 'POST' ? { name: 'x' } : null, staff);
    assert.equal(r.status, 403, `staff ${m} ${p} should be 403, got ${r.status}`);
  }

  // reader cannot access admin-only sensitive endpoints
  for (const [p, m] of [['/admin/backups','GET'], ['/admin/restore','POST'], ['/admin/config','GET'], ['/admin/suggestions','GET'], ['/admin/reviews','GET'], ['/admin/authors','GET'], ['/admin/genres','GET'], ['/admin/publishers','GET'], ['/admin/copies','GET'], ['/admin/news','GET'], ['/admin/audit','GET'], ['/admin/reports/overdue','GET'], ['/admin/reports/top-books','GET'], ['/admin/reports/fines','GET'], ['/admin/books/export-xlsx','GET'], ['/admin/books','GET'], ['/admin/readers','GET'], ['/admin/readers/ABC','GET'], ['/admin/users','GET'], ['/admin/overview','GET']]) {
    const r = await call(p, m, m === 'POST' ? { name: 'x' } : null, reader.cookie);
    assert.equal(r.status, 403, `reader ${m} ${p} should be 403, got ${r.status}`);
  }

  // reader cannot access staff circulation endpoints
  for (const [p, m, body] of [
    ['/stock-check','GET',null], ['/copies','GET',null], ['/loans','GET',null],
    ['/loans','POST',{sach:['S1'],maDG:'DG1'}],
    ['/loans/1/approve','POST',{}], ['/loans/1/returns','POST',{sach:['S1']}],
    ['/fines/1/pay','POST',{soTien:1000}],
    ['/holds/1/checkout','POST',{}], ['/holds/1/reject','POST',{}],
  ]) {
    const r = await call(p, m, body, reader.cookie);
    assert.equal(r.status, 403, `reader ${m} ${p} should be 403, got ${r.status}`);
  }

  // staff cannot perform admin-only mutations
  for (const [p, m, body] of [
    ['/admin/books','POST',{tenSach:'X',tenTG:'A',tenTL:'B'}],
    ['/admin/readers','POST',{tenTrenThe:'X'}],
    ['/admin/users','POST',{tenDangNhap:'u1',matKhau:'Password123!',hoTen:'U',vaiTro:'THU_THU'}],
    ['/admin/news','POST',{tieuDe:'T',noiDung:'N',hienThi:true}],
    ['/admin/config/MAX_RENEWALS','PUT',{value:2}],
  ]) {
    const r = await call(p, m, body, staff);
    assert.equal(r.status, 403, `staff ${m} ${p} should be 403, got ${r.status}`);
  }

  // reader cannot perform admin-only mutations
  for (const [p, m, body] of [
    ['/admin/books','POST',{tenSach:'X',tenTG:'A',tenTL:'B'}],
    ['/admin/news','POST',{tieuDe:'T',noiDung:'N',hienThi:true}],
    ['/admin/books/import','POST',[]],
    ['/admin/books/import-xlsx','POST',null],
    ['/admin/readers/ABC','PUT',{tenTrenThe:'X',trangThaiThe:'HOAT_DONG'}],
  ]) {
    const r = await call(p, m, body, reader.cookie);
    assert.equal(r.status, 403, `reader ${m} ${p} should be 403, got ${r.status}`);
  }

  // staff blocked from admin-only GET/mutations/exports
  for (const [p, m, body] of [
    ['/admin/books','GET',null],
    ['/admin/readers','GET',null],
    ['/admin/users','GET',null],
    ['/admin/overview','GET',null],
    ['/admin/copies','GET',null],
    ['/admin/news','GET',null],
    ['/admin/suggestions','GET',null],
    ['/admin/reviews','GET',null],
    ['/admin/authors','GET',null],
    ['/admin/genres','GET',null],
    ['/admin/publishers','GET',null],
    ['/admin/books/ABC','DELETE',null],
    ['/admin/readers/DG1','DELETE',null],
    ['/admin/users/1','DELETE',null],
    ['/admin/news/1','PUT',{tieuDe:'T',noiDung:'N',hienThi:false}],
    ['/admin/news/1','DELETE',null],
    ['/admin/suggestions/1','PUT',{trangThai:'DA_DUYET'}],
    ['/admin/reviews/1','PUT',{trangThai:'DA_DUYET'}],
    ['/admin/books/export','GET',null],
    ['/admin/books/export-xlsx','GET',null],
    ['/admin/books/import','POST',[]],
    ['/admin/books/import-xlsx','POST',null],
    ['/admin/readers/ABC','GET',null],
    ['/admin/readers/ABC','PUT',{tenTrenThe:'X',trangThaiThe:'HOAT_DONG'}],
    ['/admin/authors','POST',{tenTG:'X'}],
    ['/admin/genres','POST',{tenTL:'X'}],
    ['/admin/publishers','POST',{tenNXB:'X'}],
    ['/admin/copies','POST',{maSach:'S1'}],
    ['/admin/authors/1','PUT',{tenTG:'X'}],
    ['/admin/genres/1','PUT',{tenTL:'X'}],
    ['/admin/publishers/1','PUT',{tenNXB:'X'}],
    ['/admin/copies/1','PUT',{maSach:'S1'}],
    ['/admin/authors/1','DELETE',null],
    ['/admin/genres/1','DELETE',null],
    ['/admin/publishers/1','DELETE',null],
    ['/admin/copies/1','DELETE',null],
    ['/admin/books/ABC','PUT',{tenSach:'X',tenTG:'A',tenTL:'B'}],
    ['/admin/readers/DG1','PUT',{tenTrenThe:'X'}],
    ['/admin/users/1','PUT',{tenDangNhap:'u1',hoTen:'U',vaiTro:'THU_THU'}],
    ['/admin/config/MAX_RENEWALS','PUT',{value:2}],
    ['/admin/backup','GET',null],
    ['/admin/backups','GET',null],
    ['/admin/restore','POST',{filename:'x.sql',confirm:'RESTORE'}],
    ['/admin/audit','GET',null],
    ['/admin/reports/overdue','GET',null],
    ['/admin/reports/top-books','GET',null],
    ['/admin/reports/fines','GET',null],
  ]) {
    const r = await call(p, m, body, staff);
    assert.equal(r.status, 403, `staff ${m} ${p} should be 403, got ${r.status}`);
  }

  // reader blocked from staff mutation endpoints
  for (const [p, m, body] of [
    ['/loans','POST',{sach:['S1'],maDG:'DG1',maYeuCau:randomUUID()}],
    ['/loans/1/returns','POST',{sach:['S1']}],
    ['/holds/1/checkout','POST',{}],
    ['/holds/1/reject','POST',{}],
    ['/stock-check','POST',{items:[]}],
    ['/loans/1/report-lost','POST',{maSach:'S1',loai:'MAT'}],
    ['/loans/1/resolve-lost','POST',{maSach:'S1'}],
    ['/loans/1/approve','POST',{}],
    ['/loans/1/reject','POST',{}],
    ['/loans/1/cancel','POST',{}],
    ['/loans/1/handover','POST',{}],
    ['/loans/lock-overdue','POST',{}],
  ]) {
    const r = await call(p, m, body, reader.cookie);
    assert.equal(r.status, 403, `reader ${m} ${p} should be 403, got ${r.status}`);
  }

  // staff can access staff circulation endpoints
  for (const [p, m] of [['/loans','GET'], ['/holds','GET'], ['/fines','GET']]) {
    const r = await call(p, m, null, staff);
    assert.equal(r.status, 200, `staff ${m} ${p} should be 200, got ${r.status}`);
  }

  // admin can access admin endpoints
  const adminOverview = await call('/admin/overview', 'GET', null, admin);
  assert.equal(adminOverview.status, 200);
});
