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
  return { status: response.status, body: response.status === 204 ? null : await response.json().catch(() => null), cookie: response.headers.get('set-cookie')?.split(';')[0] || session };
};

before(async () => {
  await setup(pool, process.env.DEMO_PASSWORD);
  server = createApp(pool, () => day).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = 'http://127.0.0.1:' + server.address().port + '/api';
  const signed = await call('/session', 'POST', { username: 'thuthu', password: process.env.DEMO_PASSWORD });
  assert.equal(signed.status, 200);
  cookie = signed.cookie;
});

after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('T8: chạy tác vụ quá hạn hai lần không nhân đôi phí/trạng thái', async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const card = 'T8C' + tag;
  const book = 'T8B' + tag;
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", [card, 'T8 Reader']);
  const [genre] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T8G' + tag]);
  const [writer] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T8A' + tag]);
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [book, 'T8 Book', genre.insertId, writer.insertId]);

  day = '2026-11-01';
  const loan = await call('/loans', 'POST', { sach: [book], maDG: card, maYeuCau: randomUUID() });
  assert.equal(loan.status, 201);
  const id = loan.body.maPhieu;

  day = '2026-12-01'; // past due
  const r1 = await call('/loans/lock-overdue', 'POST', {});
  assert.equal(r1.status, 200);
  const r2 = await call('/loans/lock-overdue', 'POST', {});
  assert.equal(r2.status, 200);

  const [[loanRow]] = await pool.execute('SELECT trangThaiPhieu FROM PhieuMuon WHERE maPhieu=?', [id]);
  assert.equal(loanRow.trangThaiPhieu, 'QUA_HAN');
  const [[cardRow]] = await pool.execute('SELECT trangThaiThe FROM DocGia WHERE maDG=?', [card]);
  assert.equal(cardRow.trangThaiThe, 'KHOA');

  // check fine not duplicated - fines are computed, not stored as multiple records by this job
  const [[fineCount]] = await pool.execute('SELECT COUNT(*) AS c FROM ThanhToanPhat WHERE maPhieu=?', [id]);
  assert.equal(Number(fineCount.c), 0);
  const detail = await call('/loans/' + id, 'GET');
  assert.equal(detail.status, 200);
  const item = detail.body.items?.[0];
  assert.ok(item);
  const fine1 = item.tienPhat;
  const detail2 = await call('/loans/' + id, 'GET');
  assert.equal(detail2.body.items[0].tienPhat, fine1);
});
