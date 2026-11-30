import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makePool } from '../server/db/index.js';
import { setup } from '../database/setup.js';
import { expireHolds } from '../server/modules/holds/service.js';
import { cleanupExpiredTokens } from '../server/modules/auth/index.js';

const database = process.env.TEST_DB_NAME || process.env.DB_NAME + '_test';
if (!database.endsWith('_test') || database === process.env.DB_NAME) throw new Error('Cần database kiểm thử riêng có hậu tố _test');
const pool = makePool(database);

before(async () => { await setup(pool, process.env.DEMO_PASSWORD); });
after(async () => { await pool.end(); });

test('expireHolds is idempotent when run twice', async () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  await pool.execute("INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe) VALUES (?,?,'HOAT_DONG')", ['IH' + tag, 'IH']);
  const [g] = await pool.execute('INSERT INTO TheLoai(tenTL) VALUES (?)', ['IHG' + tag]);
  const [a] = await pool.execute('INSERT INTO TacGia(tenTG) VALUES (?)', ['IHA' + tag]);
  const book = 'IHB' + tag;
  await pool.execute('INSERT INTO Sach(maSach,tenSach,maTL,maTG,soLuongTong,soLuongCon) VALUES (?,?,?,?,1,0)', [book, 'IH', g.insertId, a.insertId]);
  const [ins] = await pool.execute(
    "INSERT INTO YeuCauGiuSach(maDG,maSach,trangThai,ngayYeuCau,hanNhanSach) VALUES (?,?,?,?,?)",
    ['IH' + tag, book, 'SAN_SANG', '2026-11-01 00:00:00', '2026-11-03']
  );
  await expireHolds(pool, '2026-11-10');
  await expireHolds(pool, '2026-11-10');
  const [[row]] = await pool.execute('SELECT trangThai FROM YeuCauGiuSach WHERE maYeuCauGiu=?', [ins.insertId]);
  assert.equal(row.trangThai, 'DA_HUY');
});

test('cleanupExpiredTokens is idempotent when run twice', async () => {
  const [u] = await pool.execute("INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro) VALUES (?,?,?,'DOC_GIA')", ['it' + randomUUID().slice(0,8), 'x', 'IT']);
  await pool.execute(
    "INSERT INTO TokenXacThuc(maND,loai,tokenHash,hetHan,daSuDung) VALUES (?,?,?,DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 DAY),0)",
    [u.insertId, 'RESET_MAT_KHAU', randomUUID().replace(/-/g,'').padEnd(64,'0').slice(0,64)]
  );
  await cleanupExpiredTokens(pool);
  await cleanupExpiredTokens(pool);
  const [[c]] = await pool.execute("SELECT COUNT(*) AS c FROM TokenXacThuc WHERE maND=? AND loai='RESET_MAT_KHAU'", [u.insertId]);
  assert.equal(Number(c.c), 0);
});
