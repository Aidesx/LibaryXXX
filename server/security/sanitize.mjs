// Làm sạch & kiểm tra dữ liệu đầu vào (chống XSS, dữ liệu rác).
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export function normalizeText(value, max = 255) {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL, '').normalize('NFC').trim().slice(0, max);
}

const HTML_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"'`]/g, (c) => HTML_MAP[c]);
}

export const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,32}$/;
export const isValidUsername = (v) => typeof v === 'string' && USERNAME_RE.test(v);
export const isValidEmail = (v) =>
  typeof v === 'string' && v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
