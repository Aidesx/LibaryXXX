export async function logAction(db, userId, action, entity, entityId = null, detail = null) {
  try {
    await db.execute(
      'INSERT INTO NhatKyThaoTac(maND,hanhDong,doiTuong,maDoiTuong,chiTiet) VALUES (?,?,?,?,?)',
      [userId || null, action, entity, entityId == null ? null : String(entityId), detail ? JSON.stringify(detail) : null]
    );
  } catch (error) {
    console.error('Audit log error:', error.message);
  }
}