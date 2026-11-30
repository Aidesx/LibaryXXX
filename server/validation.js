import { HttpError } from './errors.js';

export function code(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9_-]{1,20}$/i.test(value.trim())) {
    throw new HttpError(400, 'Mã ' + label + ' không hợp lệ.');
  }
  return value.trim().toUpperCase();
}

export function bookCodes(values) {
  if (!Array.isArray(values) || !values.length) throw new HttpError(400, 'Chọn ít nhất một cuốn sách.');
  const codes = values.map(value => code(value, 'sách')).sort();
  if (new Set(codes).size !== codes.length) throw new HttpError(400, 'Mỗi mã sách chỉ xuất hiện một lần.');
  return codes;
}

export function uuid(value, label = 'mã yêu cầu') {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new HttpError(400, `Mã ${label} không hợp lệ.`);
  }
  return value;
}

export function text(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new HttpError(400, `Kiểm tra ${label}.`);
  }
  return value.trim();
}

export function optionalText(value, max) {
  return value == null || value === '' ? null : text(value, 'thông tin', max);
}

export function searchText(value, max = 100) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function number(value, label, min, max) {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < min || result > max) {
    throw new HttpError(400, `Kiểm tra ${label}.`);
  }
  return result;
}

export function positiveId(value, label) {
  return number(value, `mã ${label}`, 1, Number.MAX_SAFE_INTEGER);
}

export function role(value) {
  if (!['ADMIN', 'THU_THU'].includes(value)) {
    throw new HttpError(400, 'Vai trò chỉ có thể là Admin hoặc Thủ thư.');
  }
  return value;
}

export function readerStatus(value) {
  if (!['HOAT_DONG', 'KHOA'].includes(value)) throw new HttpError(400, 'Trạng thái thẻ không hợp lệ.');
  return value;
}

export function password(value, label = 'mật khẩu') {
  if (typeof value !== 'string' || value.length < 8 || value.length > 256) {
    throw new HttpError(400, `Mật khẩu phải có từ 8 đến 256 ký tự.`);
  }
  return value;
}

export function readerUsername(value) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}._-]{3,64}$/u.test(value.trim())) {
    throw new HttpError(400, 'Tên đăng nhập cần 3–64 chữ cái, chữ số, dấu chấm, gạch ngang hoặc gạch dưới.');
  }
  return value.trim();
}

export function staffUsername(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{3,64}$/.test(value.trim())) {
    throw new HttpError(400, 'Tên đăng nhập dùng 3–64 ký tự chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.');
  }
  return value.trim();
}

export function safeImageUrl(value, max = 255) {
  if (value == null || value === '') return null;
  const v = text(value, 'đường dẫn ảnh', max);
  if (v.startsWith('/uploads/')) return v;
  throw new HttpError(400, 'Chỉ cho phép ảnh đã tải lên từ máy người dùng.');
}
