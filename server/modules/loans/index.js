import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { recordEvent } from '../../shared/events/outbox.js';
import { addDays, transaction } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { bookCodes, code, positiveId, uuid } from '../../validation.js';
import { reader } from '../readers/index.js';
import { borrowCopy, restoreCopy } from '../catalog/index.js';
import {
  attachLoanToHold,
  findHold,
  lockHold,
  markHoldReceived
} from '../holds/service.js';

const period = config.loanPeriodDays;
const rate = config.dailyFineRate;
const header = `SELECT p.maPhieu,p.maDG,d.tenTrenThe,p.ngayMuon,p.ngayHenTra,p.mucPhatNgay,p.trangThaiPhieu,p.lyDoTuChoi,p.ngayHenNhan,
  n.hoTen AS nguoiLap,COUNT(*) AS soCuon,COUNT(c.ngayTra) AS daTra,
  CASE WHEN COUNT(*)=COUNT(c.ngayTra) THEN 'DA_TRA' WHEN p.ngayHenTra<? THEN 'QUA_HAN'
       ELSE 'DANG_MUON' END AS trangThai
  FROM PhieuMuon p JOIN DocGia d USING(maDG) JOIN NguoiDung n ON n.maND=p.maThuThuLap
  JOIN ChiTietPhieuMuon c USING(maPhieu)`;

export function rules(day) {
  return { ngayMuon: day, ngayHenTra: addDays(day, period), mucPhatNgay: rate };
}

export async function list(db, day, query, status) {
  const [rows] = await db.execute(
    header + " WHERE LOCATE(?, CONCAT_WS(' ',CONCAT('PM',p.maPhieu),p.maDG,d.tenTrenThe))>0 GROUP BY p.maPhieu HAVING (?='' OR trangThai=?) ORDER BY p.maPhieu DESC",
    [day, query, status, status]
  );
  return rows;
}

export async function detail(db, id, day) {
  const [[loan]] = await db.execute(header.replace('COUNT(*) AS soCuon', 'COUNT(*) AS soCuon') + ' WHERE p.maPhieu=? GROUP BY p.maPhieu', [day, id]);
  if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
  const [items] = await db.execute(
    `SELECT c.maSach,s.tenSach,c.ngayTra,n.hoTen AS nguoiNhan,
       GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,?),?)) AS soNgayTre
     FROM ChiTietPhieuMuon c JOIN Sach s USING(maSach)
     LEFT JOIN NguoiDung n ON n.maND=c.maThuThuNhan WHERE c.maPhieu=? ORDER BY c.maSach`,
    [day, loan.ngayHenTra, id]
  );
  for (const item of items) item.tienPhat = item.soNgayTre * loan.mucPhatNgay;
  return {
    ...loan,
    items,
    tongPhat: items.reduce((sum, item) => sum + (item.ngayTra ? item.tienPhat : 0), 0)
  };
}

async function replay(db, key, who, card, ids) {
  const [[existing]] = await db.execute('SELECT maPhieu,maDG,maThuThuLap FROM PhieuMuon WHERE maYeuCau=?', [key]);
  if (!existing) return null;
  const [items] = await db.execute('SELECT maSach FROM ChiTietPhieuMuon WHERE maPhieu=? ORDER BY maSach', [existing.maPhieu]);
  if (existing.maThuThuLap !== who || existing.maDG !== card ||
      JSON.stringify(items.map(row => row.maSach).sort()) !== JSON.stringify(ids)) {
    throw new HttpError(409, 'Mã yêu cầu đã dùng cho một phiếu khác.');
  }
  return { maPhieu: existing.maPhieu, created: false };
}


export async function createLoan(pool, who, input, day) {
  const ids = bookCodes(input.sach);
  const card = code(input.maDG, 'thể');
  const key = uuid(input.maYeuCau);
  const pending = input.cheDo === 'pending';
  try {
    return await transaction(pool, db => createLoanInTransaction(db, who, input, day, pending));
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY' && !pending) {
      const previous = await replay(pool, key, who, card, ids);
      if (previous) return previous;
    }
    throw error;
  }
}

async function createLoanInTransaction(db, who, input, day, pending = false) {
  const ids = bookCodes(input.sach);
  const card = code(input.maDG, 'thẻ');
  const key = uuid(input.maYeuCau);
  const owner = await reader(db, card, true);
  const previous = await replay(db, key, who, card, ids);
  if (previous) return previous;
  if (owner.trangThaiThe !== 'HOAT_DONG') throw new HttpError(409, 'Thẻ độc giả đã khóa.');
  const [result] = await db.execute(
    'INSERT INTO PhieuMuon(maDG,maThuThuLap,maYeuCau,ngayMuon,ngayHenTra,mucPhatNgay,trangThaiPhieu) VALUES (?,?,?,?,?,?,?)',
    [card, who, key, day, addDays(day, period), rate, pending ? 'CHO_DUYET' : 'DANG_MUON']
  );
  for (const id of ids) {
    if (!pending) {
      const copyId = await borrowCopy(db, id);
      await db.execute('INSERT INTO ChiTietPhieuMuon(maPhieu,maSach,maBanSao) VALUES (?,?,?)', [result.insertId, id, copyId]);
    } else {
      await db.execute('INSERT INTO ChiTietPhieuMuon(maPhieu,maSach) VALUES (?,?)', [result.insertId, id]);
    }
  }
  if (!pending) {
    await recordEvent(db, { type: 'LoanCreated', aggregateType: 'Loan', aggregateId: result.insertId, payload: { maPhieu: String(result.insertId), maDG: card, books: ids } });
    for (const id of ids) {
      await recordEvent(db, { type: 'BookAvailabilityChanged', aggregateType: 'Book', aggregateId: id, payload: { maSach: id } });
    }
  } else {
    await recordEvent(db, { type: 'LoanRequested', aggregateType: 'Loan', aggregateId: result.insertId, payload: { maPhieu: String(result.insertId), maDG: card, books: ids } });
  }
  return { maPhieu: String(result.insertId), created: true, trangThaiPhieu: pending ? 'CHO_DUYET' : 'DANG_MUON' };
}

export async function approveLoan(pool, who, id, day) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (loan.trangThaiPhieu !== 'CHO_DUYET') throw new HttpError(409, 'Phiếu không ở trạng thái chờ duyệt.');
    const [items] = await db.execute('SELECT maSach FROM ChiTietPhieuMuon WHERE maPhieu=?', [id]);
    for (const row of items) {
      const copyId = await borrowCopy(db, row.maSach);
      await db.execute('UPDATE ChiTietPhieuMuon SET maBanSao=? WHERE maPhieu=? AND maSach=?', [copyId, id, row.maSach]);
    }
    await db.execute(
      'UPDATE PhieuMuon SET trangThaiPhieu=?,ngayDuyet=?,maThuThuDuyet=?,ngayHenNhan=? WHERE maPhieu=?',
      ['DA_DUYET', day, who, addDays(day, 2), id]
    );
    await recordEvent(db, { type: 'LoanApproved', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id) } });
    return { maPhieu: String(id), trangThaiPhieu: 'DA_DUYET' };
  });
}

export async function rejectLoan(pool, who, id, reason) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (loan.trangThaiPhieu !== 'CHO_DUYET' && loan.trangThaiPhieu !== 'DA_DUYET') throw new HttpError(409, 'Không thể từ chối phiếu này.');
    if (loan.trangThaiPhieu === 'DA_DUYET') {
      const [items] = await db.execute('SELECT maSach,maBanSao FROM ChiTietPhieuMuon WHERE maPhieu=?', [id]);
      for (const row of items) await restoreCopy(db, row.maSach, row.maBanSao);
    }
    await db.execute(
      'UPDATE PhieuMuon SET trangThaiPhieu=?,lyDoTuChoi=? WHERE maPhieu=?',
      ['TU_CHOI', reason || null, id]
    );
    await recordEvent(db, { type: 'LoanRejected', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id), reason } });
    return { maPhieu: String(id), trangThaiPhieu: 'TU_CHOI' };
  });
}

export async function cancelLoan(pool, who, id) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT trangThaiPhieu,maDG FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (!['CHO_DUYET','DA_DUYET'].includes(loan.trangThaiPhieu)) throw new HttpError(409, 'Không thể hủy phiếu này.');
    if (loan.trangThaiPhieu === 'DA_DUYET') {
      const [items] = await db.execute('SELECT maSach,maBanSao FROM ChiTietPhieuMuon WHERE maPhieu=?', [id]);
      for (const row of items) await restoreCopy(db, row.maSach, row.maBanSao);
    }
    await db.execute('UPDATE PhieuMuon SET trangThaiPhieu=? WHERE maPhieu=?', ['DA_HUY', id]);
    await recordEvent(db, { type: 'LoanCancelled', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id) } });
    return { maPhieu: String(id), trangThaiPhieu: 'DA_HUY' };
  });
}

export async function handoverLoan(pool, who, id, day) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (loan.trangThaiPhieu !== 'DA_DUYET') throw new HttpError(409, 'Phiếu chưa được duyệt hoặc đã giao.');
    await db.execute('UPDATE PhieuMuon SET trangThaiPhieu=?,ngayNhan=?,maThuThuGiao=? WHERE maPhieu=?', ['DANG_MUON', day, who, id]);
    await recordEvent(db, { type: 'LoanHandedOver', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id) } });
    return { maPhieu: String(id), trangThaiPhieu: 'DANG_MUON' };
  });
}

export async function createLoanFromHold(pool, who, holdId, day) {
  const id = positiveId(holdId, 'yêu cầu giữ sách');
  return transaction(pool, async db => {
    const identity = await findHold(db, id);
    const owner = await reader(db, identity.maDG, true);
    if (owner.trangThaiThe !== 'HOAT_DONG') throw new HttpError(409, 'Thẻ độc giả đã khóa.');
    await db.execute('SELECT maSach FROM Sach WHERE maSach=? FOR UPDATE', [identity.maSach]);
    const hold = await lockHold(db, id);
    if (hold.trangThai !== 'SAN_SANG') {
      throw new HttpError(409, 'Yêu cầu này chưa có sách sẵn sàng để giao.');
    }
    await markHoldReceived(db, id);
    const receipt = await createLoanInTransaction(
      db,
      who,
      { maDG: identity.maDG, sach: [identity.maSach], maYeuCau: randomUUID() },
      day
    );
    await attachLoanToHold(db, id, receipt.maPhieu);
    await recordEvent(db, {
      type: 'HoldReceived',
      aggregateType: 'Hold',
      aggregateId: id,
      payload: { maYeuCauGiu: String(id), maPhieu: String(receipt.maPhieu) }
    });
    await recordEvent(db, {
      type: 'BookAvailabilityChanged',
      aggregateType: 'Book',
      aggregateId: identity.maSach,
      payload: { maSach: identity.maSach }
    });
    return { ...receipt, maYeuCauGiu: String(id) };
  });
}

export async function returnBooks(pool, who, id, selected, day) {
  const ids = bookCodes(selected);
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT ngayMuon FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (day < loan.ngayMuon) throw new HttpError(409, 'Ngày trả phải từ ngày mượn trở đi.');
    for (const book of ids) {
      const [[detail]] = await db.execute(
        'SELECT maBanSao FROM ChiTietPhieuMuon WHERE maPhieu=? AND maSach=? AND ngayTra IS NULL',
        [id, book]
      );
      const [changed] = await db.execute(
        'UPDATE ChiTietPhieuMuon SET ngayTra=?,maThuThuNhan=? WHERE maPhieu=? AND maSach=? AND ngayTra IS NULL',
        [day, who, id, book]
      );
      if (!changed.affectedRows) throw new HttpError(409, 'Sách ' + book + ' đã trả hoặc không thuộc phiếu.');
      await restoreCopy(db, book, detail?.maBanSao);
      await recordEvent(db, {
        type: 'BookAvailabilityChanged',
        aggregateType: 'Book',
        aggregateId: book,
        payload: { maSach: book }
      });
    }
    const receipt = await detail(db, id, day);
    await recordEvent(db, {
      type: 'LoanReturned',
      aggregateType: 'Loan',
      aggregateId: id,
      payload: { maPhieu: String(id), books: ids }
    });
    const phiLanNay = receipt.items
      .filter(item => ids.includes(item.maSach))
      .reduce((sum, item) => sum + item.tienPhat, 0);
    return { ...receipt, phiLanNay };
  });
}
