import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';
import { hashPassword } from '../server/modules/auth/index.js';

const database = process.env.TEST_DB_NAME || process.env.DB_NAME + '_test';
if (!database.endsWith('_test') || database === process.env.DB_NAME) throw new Error('Cần database kiểm thử riêng có hậu tố _test');
const pool = makePool(database);
let server, base, cookie, day = '2026-11-01';
const call = async (path, method = 'GET', body, session = cookie) => {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: session || '' }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null) };
};

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  // create reader user
  const tag = 'RL' + randomUUID().slice(0,6).toUpperCase();
  const [u] = await pool.execute("INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro,email) VALUES (?,?,?,'DOC_GIA',?)", [tag, await hashPassword(process.env.DEMO_PASSWORD), 'RL', tag+'@t.local']);
  await pool.execute("INSERT INTO DocGia(maDG,maND,tenTrenThe,trangThaiThe) VALUES (?,?,?,'HOAT_DONG')", ['RL'+tag, u.insertId, 'RL']);
  globalThis.__rl = { tag, card: 'RL'+tag, user: tag };
  server = createApp(pool, () => day).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
  const r = await fetch(base + '/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: tag, password: process.env.DEMO_PASSWORD }) });
  const signed = { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie') };
  console.log('READER LOGIN', signed.status, 'set-cookie=', signed.cookie);
  assert.equal(signed.status, 200);
  cookie = signed.cookie ? signed.cookie.split(';')[0] : '';
  globalThis.__rl.cookie = cookie;
  cookie = signed.cookie;
  globalThis.__rl.cookie = signed.cookie;
});
after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('Reader report-lost creates pending request', async () => {
  const { tag, card } = globalThis.__rl;
  const [g] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['RLG'+tag]);
  const [a] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['RLA'+tag]);
  const book = 'RLB'+tag;
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book,'B',g.insertId,a.insertId]);
  // staff creates loan
  const staffCookie = (await (async () => {
    const r = await fetch(base+'/session', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({username:'thuthu',password:process.env.DEMO_PASSWORD}) });
    return r.headers.get('set-cookie')?.split(';')[0];
  })());
  const loan = await call('/loans', 'POST', { maDG: card, sach: [book], maYeuCau: randomUUID() }, staffCookie);
  assert.equal(loan.status, 201);
  // handover to make DANG_MUON
  const me = await call('/reader/me', 'GET', null, globalThis.__rl.cookie);
  console.log('ME', me.status, JSON.stringify(me.body));
  const rep = await call('/reader/loans/'+loan.body.maPhieu+'/report-lost', 'POST', { maSach: book, loai: 'MAT' }, globalThis.__rl.cookie);
  assert.equal(rep.status, 201);
  assert.equal(rep.body.trangThai, 'CHO_XAC_MINH');
  const [[row]] = await pool.execute("SELECT trangThai FROM BaoCaoMatHong WHERE maBaoCao=?", [rep.body.maBaoCao]);
  assert.equal(row.trangThai, 'CHO_XAC_MINH');
});
