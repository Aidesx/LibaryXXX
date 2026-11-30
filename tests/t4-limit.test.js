import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { setup } from '../database/setup.js';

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
  assert.ok(cookie, 'cookie must be set');
});

after(async () => { if (server) await new Promise(r => server.close(r)); await pool.end(); });

test('T4: vượt quá 2 quyển trả 422', async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const card = 'T4C' + tag;
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", [card, 'T4']);
  const [g] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['T4G' + tag]);
  const [a] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['T4A' + tag]);
  const b1 = 'T4B1' + tag, b2 = 'T4B2' + tag, b3 = 'T4B3' + tag;
  for (const b of [b1, b2, b3]) await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,1)', [b, 'B', g.insertId, a.insertId]);
  const r1 = await call('/loans', 'POST', { maDG: card, sach: [b1, b2], maYeuCau: randomUUID() });
  assert.equal(r1.status, 201);
  const r2 = await call('/loans', 'POST', { maDG: card, sach: [b3], maYeuCau: randomUUID() });
  assert.equal(r2.status, 422);
});
