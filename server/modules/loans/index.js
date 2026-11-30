import { randomUUID } from 'node:crypto';
import { config } from '../../config.js';
import { recordEvent } from '../../shared/events/outbox.js';
import { addDays, transaction } from '../../db/index.js';
import { getSystemConfig } from '../../shared/config/system.js';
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

export async function rules(pool, day) {
  const cfg = await getSystemConfig(pool);
  return { ngayMuon: day, ngayHenTra: addDays(day, cfg.loanDays), mucPhatNgay: cfg.dailyFine };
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
  const cfg = await getSystemConfig(db);
  const ids = bookCodes(input.sach);
  const card = code(input.maDG, 'thẻ');
  const key = uuid(input.maYeuCau);
  const owner = await reader(db, card, true);
  const previous = await replay(db, key, who, card, ids);
  if (previous) return previous;
  if (owner.trangThaiThe !== 'HOAT_DONG') throw new HttpError(409, 'Thẻ độc giả đã khóa.');
  // T4: không cho mượn nếu trong 3 tháng gần nhất còn sách chưa trả
  const [[unreturned]] = await db.execute(
    `SELECT COUNT(*) AS total
     FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
     WHERE p.maDG=? AND c.ngayTra IS NULL
       AND p.ngayMuon >= DATE_SUB(?, INTERVAL 3 MONTH)
       AND p.ngayHenTra < ?`,
    [card, day, day]
  );
  if (Number(unreturned.total) > 0) {
    throw new HttpError(422, 'Độc giả còn sách chưa trả (quá hạn) trong 3 tháng gần nhất, không thể mượn thêm.');
  }
  // T4: tối đa 2 quyển đang mượn/chờ xử lý
  const [[openBooks]] = await db.execute(
    `SELECT COUNT(*) AS total
     FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
     WHERE p.maDG=? AND p.trangThaiPhieu IN ('CHO_DUYET','DA_DUYET','DANG_MUON','QUA_HAN')
       AND c.ngayTra IS NULL`,
    [card]
  );
  if (Number(openBooks.total) + ids.length > 2) {
    throw new HttpError(422, 'Vượt quá số sách mượn tối đa (2 quyển).');
  }
  const [result] = await db.execute(
    'INSERT INTO PhieuMuon(maDG,maThuThuLap,maYeuCau,ngayMuon,ngayHenTra,mucPhatNgay,trangThaiPhieu) VALUES (?,?,?,?,?,?,?)',
    [card, who, key, day, addDays(day, cfg.loanDays), cfg.dailyFine, pending ? 'CHO_DUYET' : 'DANG_MUON']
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

export async function renewLoan(pool, who, id, day, ownerUserId = null) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG,ngayHenTra,soLanGiaHan,trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (ownerUserId != null) {
      const [[owner]] = await db.execute('SELECT maND,trangThaiThe FROM DocGia WHERE maDG=?', [loan.maDG]);
      if (!owner || Number(owner.maND) !== Number(ownerUserId)) throw new HttpError(403, 'Phiếu này không thuộc bạn.');
      if (owner.trangThaiThe !== 'HOAT_DONG') throw new HttpError(403, 'Thẻ độc giả đang bị khóa.');
    }
    if (loan.trangThaiPhieu !== 'DANG_MUON') throw new HttpError(409, 'Chỉ gia hạn phiếu đang mượn.');
    if (day > loan.ngayHenTra) throw new HttpError(409, 'Phiếu đã quá hạn, không thể gia hạn.');
    const cfg = await getSystemConfig(pool);
    if (loan.soLanGiaHan >= cfg.maxRenewals) throw new HttpError(409, 'Đã hết lượt gia hạn.');
    const [items] = await db.execute('SELECT maSach FROM ChiTietPhieuMuon WHERE maPhieu=?', [id]);
    for (const row of items) {
      const [[r]] = await db.execute("SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai IN ('CHO_SACH','SAN_SANG')", [row.maSach]);
      if (Number(r.total) > 0) throw new HttpError(409, 'Có người đặt trước sách này, không thể gia hạn.');
    }
    const newDue = addDays(loan.ngayHenTra, cfg.loanDays);
    await db.execute('UPDATE PhieuMuon SET ngayHenTra=?,soLanGiaHan=soLanGiaHan+1 WHERE maPhieu=?', [newDue, id]);
    await recordEvent(db, { type: 'LoanRenewed', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id), newDue } });
    return { maPhieu: String(id), ngayHenTra: newDue, soLanGiaHan: loan.soLanGiaHan + 1 };
  });
}

export async function cancelLoanByReader(pool, userId, id) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG,trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    const [[owner]] = await db.execute('SELECT maND FROM DocGia WHERE maDG=?', [loan.maDG]);
    if (!owner || Number(owner.maND) !== Number(userId)) throw new HttpError(403, 'Phiếu này không thuộc bạn.');
    if (loan.trangThaiPhieu !== 'CHO_DUYET') throw new HttpError(409, 'Chỉ hủy phiếu chờ duyệt.');
    await db.execute('UPDATE PhieuMuon SET trangThaiPhieu=? WHERE maPhieu=?', ['DA_HUY', id]);
    await recordEvent(db, { type: 'LoanCancelledByReader', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id) } });
    return { maPhieu: String(id), trangThaiPhieu: 'DA_HUY' };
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

export async function listFines(pool) {
  const [loans] = await pool.execute('SELECT p.maPhieu,d.tenTrenThe FROM PhieuMuon p JOIN DocGia d USING(maDG)');
  const result = [];
  for (const loan of loans) {
    const [items] = await pool.execute(
      `SELECT c.ngayTra, GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,CURDATE()),p.ngayHenTra)) AS soNgayTre, p.mucPhatNgay
       FROM ChiTietPhieuMuon c JOIN PhieuMuon p USING(maPhieu) WHERE c.maPhieu=?`,
      [loan.maPhieu]
    );
    const tongPhat = items.reduce((sum, i) => sum + (i.ngayTra ? Number(i.soNgayTre) * Number(i.mucPhatNgay) : 0), 0);
    if (tongPhat <= 0) continue;
    const [payments] = await pool.execute('SELECT COALESCE(SUM(soTien),0) AS total FROM ThanhToanPhat WHERE maPhieu=?', [loan.maPhieu]);
    const daThanhToan = Number(payments[0].total);
    result.push({ maPhieu: loan.maPhieu, tenTrenThe: loan.tenTrenThe, tongPhat, daThanhToan, conLai: tongPhat - daThanhToan });
  }
  return result;
}

export async function payFine(pool, who, id, amount, day, ownerUserId = null) {
  const value = Number(amount);
  await transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG,ngayHenTra,mucPhatNgay FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (ownerUserId != null) {
      const [[owner]] = await db.execute('SELECT maND FROM DocGia WHERE maDG=?', [loan.maDG]);
      if (!owner || Number(owner.maND) !== Number(ownerUserId)) throw new HttpError(403, 'Phiếu này không thuộc bạn.');
    }
    if (!Number.isSafeInteger(value) || value <= 0) throw new HttpError(400, 'Số tiền không hợp lệ.');
    const [items] = await db.execute(
      'SELECT GREATEST(0,DATEDIFF(COALESCE(ngayTra,?),?)) AS soNgayTre, ngayTra FROM ChiTietPhieuMuon WHERE maPhieu=?',
      [day, loan.ngayHenTra, id]
    );
    const tongPhat = items.reduce((sum, i) => sum + (i.ngayTra ? Number(i.soNgayTre) * Number(loan.mucPhatNgay) : 0), 0);
    const [[paidRow]] = await db.execute('SELECT COALESCE(SUM(soTien),0) AS daThanhToan FROM ThanhToanPhat WHERE maPhieu=? FOR UPDATE', [id]);
    const daThanhToan = Number(paidRow.daThanhToan || 0);
    const conLai = tongPhat - daThanhToan;
    if (conLai <= 0) throw new HttpError(409, 'Khoản phạt này đã được thanh toán.');
    if (value > conLai) throw new HttpError(409, `Số tiền vượt quá khoản còn lại (${conLai}).`);
    await db.execute('INSERT INTO ThanhToanPhat(maPhieu,soTien,ngayThanhToan,maThuThuNhan) VALUES (?,?,?,?)', [id, value, day, who]);
  });
  return { maPhieu: String(id), soTien: value };
}

export async function reportLost(pool, who, id, input, day, ownerUserId = null) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG,trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (ownerUserId != null) {
      const [[owner]] = await db.execute('SELECT maND FROM DocGia WHERE maDG=?', [loan.maDG]);
      if (!owner || Number(owner.maND) !== Number(ownerUserId)) throw new HttpError(403, 'Phiếu này không thuộc bạn.');
    }
    const bookId = code(input?.maSach, 'sách');
    const [[item]] = await db.execute('SELECT maBanSao,tinhTrangSach FROM ChiTietPhieuMuon WHERE maPhieu=? AND maSach=?', [id, bookId]);
    if (!item) throw new HttpError(404, 'Sách không thuộc phiếu này.');
    const type = input?.loai === 'HONG' ? 'HONG' : 'MAT';
    const condition = type === 'HONG' ? 'HU_HONG' : 'MAT';
    const compensation = Number(input?.tienDenBu ?? 0);
    if (!Number.isFinite(compensation) || compensation < 0) throw new HttpError(400, 'Tiền đền bù không hợp lệ.');
    if (item.maBanSao) {
      await db.execute('UPDATE BanSao SET tinhTrang=?,trangThai=? WHERE maBanSao=?', [condition, 'THANH_LY', item.maBanSao]);
    }
    await db.execute("UPDATE ChiTietPhieuMuon SET tinhTrangSach=? WHERE maPhieu=? AND maSach=?", [type, id, bookId]);
    await db.execute(
      'INSERT INTO BaoCaoMatHong(maPhieu,maSach,maBanSao,loai,moTa,tienDenBu,ngayBaoCao,maThuThu) VALUES (?,?,?,?,?,?,?,?)',
      [id, bookId, item.maBanSao, type, input?.moTa || null, compensation, day, who]
    );
    await db.execute("UPDATE DocGia SET trangThaiThe='KHOA' WHERE maDG=?", [loan.maDG]);
    const [remaining] = await db.execute("SELECT COUNT(*) AS total FROM ChiTietPhieuMuon WHERE maPhieu=? AND tinhTrangSach='DANG_MUON'", [id]);
    const [lost] = await db.execute("SELECT COUNT(*) AS total FROM ChiTietPhieuMuon WHERE maPhieu=? AND tinhTrangSach IN ('MAT','HONG')", [id]);
    if (Number(remaining[0].total) === 0 && Number(lost[0].total) > 0) {
      await db.execute("UPDATE PhieuMuon SET trangThaiPhieu='MAT_SACH',tienDenBu=? WHERE maPhieu=?", [compensation, id]);
    }
    await recordEvent(db, { type: 'BookLostReported', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id), maSach: bookId, loai: type } });
    return { maPhieu: String(id), maSach: bookId, loai: type, tienDenBu: compensation };
  });
}

export async function lockOverdueReaders(pool, day) {
  return transaction(pool, async db => {
    const [rows] = await db.execute(
      "SELECT DISTINCT p.maDG FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu) WHERE p.trangThaiPhieu='DANG_MUON' AND p.ngayHenTra < ? AND c.ngayTra IS NULL",
      [day]
    );
    for (const row of rows) {
      await db.execute("UPDATE DocGia SET trangThaiThe='KHOA' WHERE maDG=?", [row.maDG]);
    }
    await db.execute("UPDATE PhieuMuon SET trangThaiPhieu='QUA_HAN' WHERE trangThaiPhieu='DANG_MUON' AND ngayHenTra < ?", [day]);
    await recordEvent(db, { type: 'OverdueLocked', aggregateType: 'Loan', aggregateId: 0, payload: { day, count: rows.length } });
    return { locked: rows.length };
  });
}

export async function verifyLostReport(pool, who, id, input, day) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG,trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    const bookId = code(input?.maSach, 'sách');
    const [[report]] = await db.execute(
      "SELECT maBaoCao,maBanSao,loai FROM BaoCaoMatHong WHERE maPhieu=? AND maSach=? AND trangThai='CHO_XAC_MINH' ORDER BY maBaoCao DESC LIMIT 1 FOR UPDATE",
      [id, bookId]
    );
    if (!report) throw new HttpError(404, 'Không tìm thấy báo cáo chờ xác minh.');
    const type = report.loai;
    const condition = type === 'HONG' ? 'HU_HONG' : 'MAT';
    const compensation = Number(input?.tienDenBu ?? 0);
    if (!Number.isFinite(compensation) || compensation < 0) throw new HttpError(400, 'Tiền đền bù không hợp lệ.');
    if (report.maBanSao) {
      await db.execute('UPDATE BanSao SET tinhTrang=?,trangThai=? WHERE maBanSao=?', [condition, 'THANH_LY', report.maBanSao]);
    }
    await db.execute("UPDATE ChiTietPhieuMuon SET tinhTrangSach=? WHERE maPhieu=? AND maSach=?", [type, id, bookId]);
    await db.execute("UPDATE DocGia SET trangThaiThe='KHOA' WHERE maDG=?", [loan.maDG]);
    await db.execute(
      "UPDATE BaoCaoMatHong SET trangThai='DA_XAC_MINH',tienDenBu=?,maThuThu=?,ngayXacMinh=? WHERE maBaoCao=?",
      [compensation, who, day, report.maBaoCao]
    );
    const [remaining] = await db.execute("SELECT COUNT(*) AS total FROM ChiTietPhieuMuon WHERE maPhieu=? AND tinhTrangSach='DANG_MUON'", [id]);
    const [lost] = await db.execute("SELECT COUNT(*) AS total FROM ChiTietPhieuMuon WHERE maPhieu=? AND tinhTrangSach IN ('MAT','HONG')", [id]);
    if (Number(remaining[0].total) === 0 && Number(lost[0].total) > 0) {
      await db.execute("UPDATE PhieuMuon SET trangThaiPhieu='MAT_SACH',tienDenBu=? WHERE maPhieu=?", [compensation, id]);
    }
    await recordEvent(db, { type: 'LostReportVerified', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id), maSach: bookId, loai: type } });
    return { maPhieu: String(id), maSach: bookId, loai: type, tienDenBu: compensation, trangThai: 'DA_XAC_MINH' };
  });
}

export async function resolveLost(pool, who, id, amount) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT maDG FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    const value = Number(amount || 0);
    if (!Number.isSafeInteger(value) || value < 0) throw new HttpError(400, 'Tiền đền bù không hợp lệ.');
    await db.execute('UPDATE BaoCaoMatHong SET tienDenBu=? WHERE maPhieu=?', [value, id]);
    await db.execute("UPDATE DocGia SET trangThaiThe='HOAT_DONG' WHERE maDG=?", [loan.maDG]);
    await recordEvent(db, { type: 'LostResolved', aggregateType: 'Loan', aggregateId: id, payload: { maPhieu: String(id), tienDenBu: value } });
    return { maPhieu: String(id), tienDenBu: value };
  });
}

export async function returnBooks(pool, who, id, selected, day) {
  return transaction(pool, async db => {
    const [[loan]] = await db.execute('SELECT ngayMuon FROM PhieuMuon WHERE maPhieu=? FOR UPDATE', [id]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    const ids = bookCodes(selected);
    if (day < loan.ngayMuon) throw new HttpError(409, 'Ngày trả phải từ ngày mượn trở đi.');
    for (const book of ids) {
      const [[detail]] = await db.execute(
        'SELECT maBanSao FROM ChiTietPhieuMuon WHERE maPhieu=? AND maSach=? AND ngayTra IS NULL',
        [id, book]
      );
      const [changed] = await db.execute(
        'UPDATE ChiTietPhieuMuon SET ngayTra=?,maThuThuNhan=?,tinhTrangSach=? WHERE maPhieu=? AND maSach=? AND ngayTra IS NULL',
        [day, who, 'DA_TRA', id, book]
      );
      if (!changed.affectedRows) throw new HttpError(409, 'Sách ' + book + ' đã trả hoặc không thuộc phiếu.');
      await restoreCopy(db, book, detail?.maBanSao, day);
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
