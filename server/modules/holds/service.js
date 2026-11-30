import { HttpError } from '../../errors.js';
import { code } from '../../validation.js';
import { assertActive, lockCard } from '../readers/index.js';
import { addDays } from '../../db/index.js';
import { recordEvent } from '../../shared/events/outbox.js';

export const HOLD_STATUS_LABELS = Object.freeze({
  CHO_SACH: 'Đang chờ sách',
  SAN_SANG: 'Sẵn sàng nhận',
  DA_NHAN: 'Đã lập phiếu mượn',
  DA_HUY: 'Đã hủy',
  TU_CHOI: 'Đã từ chối'
});

export const ACTIVE_HOLD_STATUSES = Object.freeze(['CHO_SACH', 'SAN_SANG']);
export const ACTIVE_HOLD_SQL = "('CHO_SACH','SAN_SANG')";

export async function countReserved(db, bookId) {
  const [[row]] = await db.execute(
    "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai='SAN_SANG'",
    [bookId]
  );
  return Number(row.total);
}

/**
 * Cấp bản đang rảnh cho yêu cầu chờ cũ nhất. Hàm này chỉ được gọi sau khi
 * một bản đã thực sự trở lại kho (trả sách, hủy hoặc từ chối giữ).
 */
export async function allocateNextHold(db, bookId, day) {
  while (true) {
    const [[book]] = await db.execute('SELECT soLuongCon FROM Sach WHERE maSach=? FOR UPDATE', [bookId]);
    if (!book) return;
    const reserved = await countReserved(db, bookId);
    if (Number(book.soLuongCon) - reserved <= 0) return;
    const [[next]] = await db.execute(
      `SELECT maYeuCauGiu FROM YeuCauGiuSach
       WHERE maSach=? AND trangThai='CHO_SACH'
       ORDER BY ngayYeuCau, maYeuCauGiu LIMIT 1 FOR UPDATE`,
      [bookId]
    );
    if (!next) return;
    await db.execute("UPDATE YeuCauGiuSach SET trangThai='SAN_SANG', hanNhanSach=? WHERE maYeuCauGiu=?", [addDays(day, 2), next.maYeuCauGiu]);
  }
}

export async function createHoldInTransaction(db, card, bookId, day) {
  assertActive(card);
  const id = code(bookId, 'sách');
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new HttpError(500, 'Ngày nghiệp vụ của máy chủ không hợp lệ.');
  }
  const [[book]] = await db.execute('SELECT maSach,soLuongCon FROM Sach WHERE maSach=? FOR UPDATE', [id]);
  if (!book) throw new HttpError(404, 'Không tìm thấy sách.');
  const [[existing]] = await db.execute(
    `SELECT maYeuCauGiu FROM YeuCauGiuSach
     WHERE maDG=? AND maSach=? AND trangThai IN ${ACTIVE_HOLD_SQL} LIMIT 1`,
    [card.maDG, id]
  );
  if (existing) {
    throw new HttpError(409, 'Bạn đã có yêu cầu đang chờ hoặc sẵn sàng nhận quyển sách này.');
  }
  const reserved = await countReserved(db, id);
  const status = Number(book.soLuongCon) > reserved ? 'SAN_SANG' : 'CHO_SACH';
  const [created] = await db.execute(
    'INSERT INTO YeuCauGiuSach(maDG,maSach,trangThai,ngayYeuCau,hanNhanSach) VALUES(?,?,?,?,?)',
    [card.maDG, id, status, `${day} 00:00:00`, status === 'SAN_SANG' ? addDays(day, 2) : null]
  );
  await recordEvent(db, {
    type: 'HoldCreated',
    aggregateType: 'Hold',
    aggregateId: created.insertId,
    payload: { maYeuCauGiu: String(created.insertId), maDG: card.maDG, maSach: id, trangThai: status }
  });
  await recordEvent(db, {
    type: 'BookAvailabilityChanged',
    aggregateType: 'Book',
    aggregateId: id,
    payload: { maSach: id }
  });
  return {
    maYeuCauGiu: String(created.insertId),
    maSach: id,
    trangThai: status,
    trangThaiText: HOLD_STATUS_LABELS[status]
  };
}

export async function cancelHoldInTransaction(db, holdId, cardId, day) {
  const [[identity]] = await db.execute(
    'SELECT maSach FROM YeuCauGiuSach WHERE maYeuCauGiu=? AND maDG=?',
    [holdId, cardId]
  );
  if (!identity) throw new HttpError(404, 'Không tìm thấy yêu cầu giữ sách.');
  await db.execute('SELECT maSach FROM Sach WHERE maSach=? FOR UPDATE', [identity.maSach]);
  const [[hold]] = await db.execute(
    'SELECT trangThai FROM YeuCauGiuSach WHERE maYeuCauGiu=? AND maDG=? FOR UPDATE',
    [holdId, cardId]
  );
  if (!ACTIVE_HOLD_STATUSES.includes(hold.trangThai)) {
    throw new HttpError(409, 'Yêu cầu này đã kết thúc, không thể hủy.');
  }
  const freed = hold.trangThai === 'SAN_SANG';
  await db.execute("UPDATE YeuCauGiuSach SET trangThai='DA_HUY' WHERE maYeuCauGiu=?", [holdId]);
  await recordEvent(db, {
    type: 'HoldCancelled',
    aggregateType: 'Hold',
    aggregateId: holdId,
    payload: { maYeuCauGiu: String(holdId), maSach: identity.maSach }
  });
  if (freed) {
    await allocateNextHold(db, identity.maSach);
    await recordEvent(db, {
      type: 'BookAvailabilityChanged',
      aggregateType: 'Book',
      aggregateId: identity.maSach,
      payload: { maSach: identity.maSach }
    });
  }
}

export async function rejectHoldInTransaction(db, holdId, day) {
  const [[identity]] = await db.execute(
    'SELECT maDG,maSach FROM YeuCauGiuSach WHERE maYeuCauGiu=?',
    [holdId]
  );
  if (!identity) throw new HttpError(404, 'Không tìm thấy yêu cầu giữ sách.');
  await lockCard(db, identity.maDG);
  await db.execute('SELECT maSach FROM Sach WHERE maSach=? FOR UPDATE', [identity.maSach]);
  const [[hold]] = await db.execute(
    'SELECT trangThai FROM YeuCauGiuSach WHERE maYeuCauGiu=? FOR UPDATE',
    [holdId]
  );
  if (!ACTIVE_HOLD_STATUSES.includes(hold.trangThai)) {
    throw new HttpError(409, 'Yêu cầu này đã kết thúc.');
  }
  const freed = hold.trangThai === 'SAN_SANG';
  await db.execute("UPDATE YeuCauGiuSach SET trangThai='TU_CHOI' WHERE maYeuCauGiu=?", [holdId]);
  await recordEvent(db, {
    type: 'HoldRejected',
    aggregateType: 'Hold',
    aggregateId: holdId,
    payload: { maYeuCauGiu: String(holdId), maSach: identity.maSach }
  });
  if (freed) {
    await allocateNextHold(db, identity.maSach, day);
    await recordEvent(db, {
      type: 'BookAvailabilityChanged',
      aggregateType: 'Book',
      aggregateId: identity.maSach,
      payload: { maSach: identity.maSach }
    });
  }
}

export async function expireHolds(db, day) {
  const [rows] = await db.execute(
    "SELECT maYeuCauGiu,maSach FROM YeuCauGiuSach WHERE trangThai='SAN_SANG' AND hanNhanSach IS NOT NULL AND hanNhanSach < ?",
    [day]
  );
  for (const row of rows) {
    await db.execute("UPDATE YeuCauGiuSach SET trangThai='DA_HUY' WHERE maYeuCauGiu=?", [row.maYeuCauGiu]);
    await allocateNextHold(db, row.maSach, day);
  }
  return rows.length;
}

export async function findHold(db, holdId) {
  const [[hold]] = await db.execute(
    'SELECT maDG,maSach,trangThai,maPhieu FROM YeuCauGiuSach WHERE maYeuCauGiu=?',
    [holdId]
  );
  if (!hold) throw new HttpError(404, 'Không tìm thấy yêu cầu giữ sách.');
  return hold;
}

export async function lockHold(db, holdId) {
  const [[hold]] = await db.execute(
    'SELECT maDG,maSach,trangThai,maPhieu FROM YeuCauGiuSach WHERE maYeuCauGiu=? FOR UPDATE',
    [holdId]
  );
  if (!hold) throw new HttpError(404, 'Không tìm thấy yêu cầu giữ sách.');
  return hold;
}

export async function markHoldReceived(db, holdId) {
  await db.execute("UPDATE YeuCauGiuSach SET trangThai='DA_NHAN' WHERE maYeuCauGiu=?", [holdId]);
}

export async function attachLoanToHold(db, holdId, loanId) {
  await db.execute('UPDATE YeuCauGiuSach SET maPhieu=? WHERE maYeuCauGiu=?', [loanId, holdId]);
}
