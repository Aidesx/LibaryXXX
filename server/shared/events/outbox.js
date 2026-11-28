import { HttpError } from '../../errors.js';

export async function recordEvent(db, { type, aggregateType, aggregateId, payload }) {
  if (!type || !aggregateType || aggregateId == null) {
    throw new HttpError(500, 'Sự kiện outbox thiếu thông tin bắt buộc.');
  }
  await db.execute(
    `INSERT INTO OutboxEvent(loaiSuKien,aggregateType,aggregateId,payload,trangThai)
     VALUES (?,?,?,?, 'CHO_XU_LY')`,
    [type, aggregateType, String(aggregateId), JSON.stringify(payload ?? {})]
  );
}

export async function fetchPendingEvents(db, limit = 100) {
  const [rows] = await db.execute(
    `SELECT maSuKien,loaiSuKien,aggregateType,aggregateId,payload
     FROM OutboxEvent
     WHERE trangThai='CHO_XU_LY'
     ORDER BY maSuKien
     LIMIT ?`,
    [limit]
  );
  return rows;
}

export async function markEventProcessed(db, id) {
  await db.execute(
    "UPDATE OutboxEvent SET trangThai='DA_XU_LY', xuLyLuc=UTC_TIMESTAMP(), soLanThu=soLanThu+1 WHERE maSuKien=?",
    [id]
  );
}

export async function markEventFailed(db, id, error) {
  await db.execute(
    "UPDATE OutboxEvent SET trangThai='LOI', xuLyLuc=UTC_TIMESTAMP(), soLanThu=soLanThu+1 WHERE maSuKien=?",
    [id]
  );
  console.error('Outbox event failed:', id, error?.message || error);
}