import { HttpError } from '../../errors.js';
import { code } from '../../validation.js';

export async function reader(db, value, lock = false) {
  const [[card]] = await db.execute(
    'SELECT maDG, maND, tenTrenThe, trangThaiThe FROM DocGia WHERE maDG=?' + (lock ? ' FOR UPDATE' : ''),
    [code(value, 'thẻ')]
  );
  if (!card) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
  return card;
}

export async function lockCard(db, cardId) {
  return reader(db, cardId, true);
}

export function assertActive(card) {
  if (card.trangThaiThe !== 'HOAT_DONG') {
    throw new HttpError(409, 'Thẻ độc giả đang khóa. Vui lòng liên hệ thư viện.');
  }
  return card;
}
