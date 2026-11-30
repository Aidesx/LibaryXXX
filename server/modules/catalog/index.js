import { HttpError } from '../../errors.js';
import { allocateNextHold, countReserved } from '../holds/service.js';

export async function books(db, query) {
  const [rows] = await db.execute(
    `SELECT s.maSach,s.tenSach,s.soLuongCon-COALESCE(g.soLuongGiu,0) AS soLuongCon,t.tenTG,s.viTriKe
     FROM Sach s JOIN TacGia t USING(maTG) JOIN TheLoai l USING(maTL)
     LEFT JOIN (SELECT maSach,COUNT(*) AS soLuongGiu FROM YeuCauGiuSach WHERE trangThai='SAN_SANG' GROUP BY maSach) g USING(maSach)
     WHERE LOCATE(?,CONCAT_WS(' ',s.maSach,s.tenSach,t.tenTG,l.tenTL))>0 OR ?=''
     ORDER BY s.maSach LIMIT 100`,
    [query, query]
  );
  return rows;
}

export async function borrowCopy(db, id) {
  const [[book]] = await db.execute('SELECT tenSach,soLuongCon FROM Sach WHERE maSach=? FOR UPDATE', [id]);
  if (!book) throw new HttpError(404, 'Không tìm thấy sách ' + id + '.');
  const reserved = await countReserved(db, id);
  if (Number(book.soLuongCon) - reserved <= 0) {
    throw new HttpError(409, 'Đã hết sách khả dụng: ' + book.tenSach + '.');
  }
  const [[copy]] = await db.execute(
    "SELECT maBanSao FROM BanSao WHERE maSach=? AND trangThai='SAN_CO' LIMIT 1 FOR UPDATE",
    [id]
  );
  let copyId = null;
  if (copy) {
    await db.execute("UPDATE BanSao SET trangThai='DANG_MUON' WHERE maBanSao=?", [copy.maBanSao]);
    copyId = copy.maBanSao;
  }
  await db.execute('UPDATE Sach SET soLuongCon=soLuongCon-1 WHERE maSach=?', [id]);
  return copyId;
}

export async function restoreCopy(db, id, copyId = null, day = null) {
  if (copyId) {
    await db.execute("UPDATE BanSao SET trangThai='SAN_CO', tinhTrang=IF(tinhTrang='MAT','MAT',tinhTrang) WHERE maBanSao=?", [copyId]);
  }
  await db.execute('UPDATE Sach SET soLuongCon=soLuongCon+1 WHERE maSach=?', [id]);
  await allocateNextHold(db, id, day || new Date().toISOString().slice(0,10));
}
