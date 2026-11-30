import { api, setUnauthorizedHandler } from './js/core/api.js';
import { action, el, notice, on, text, popup } from './js/core/dom.js';
import { money } from './js/core/format.js';
import { state } from './js/state.js';
import { enter, landingScreen, loginScreen } from './js/views/auth.js';
import {
  displayReceipt,
  ledger,
  loadApprovalQueue,
  loadDashboard,
  loadFines,
  loadHoldQueue,
  loadReaderLookup,
  loadStockCheck,
  openLoan,
  picked,
  renderBasket,
  scanBarcode,
  searchBooks,
  startLoan,
  verifyReaderCard
} from './js/views/desk.js';
import {
  loadCatalog,
  openPublicCatalog,
  openReaderView,
  requestCurrentHold
} from './js/views/reader.js';
import {
  editBook,
  editReader,
  editUser,
  openAdminView,
  openMetadataEditor,
  restoreAdminRoute,
  saveBook,
  saveMetadata,
  saveReader,
  saveUser
} from './js/views/admin.js';

setUnauthorizedHandler(loginScreen);
state.showLogin = loginScreen;

for (const control of document.querySelectorAll('[data-admin-view]')) {
  control.addEventListener('click', action(() => openAdminView(control.dataset.adminView)));
}
for (const control of document.querySelectorAll('[data-reader-view]')) {
  control.addEventListener('click', action(() => openReaderView(control.dataset.readerView)));
}

on('enter-system', 'click', async () => {
  if (state.signedInUser) { await enter(state.signedInUser); return; }
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('reader-nav').hidden = true;
  el('login').hidden = false;
  el('username').focus();
});

on('brand-home', 'click', async () => {
  if (state.signedInUser?.vaiTro === 'ADMIN') {
    el('admin').hidden = false;
    el('desk').hidden = true;
    await openAdminView('home');
  } else if (state.signedInUser?.vaiTro === 'THU_THU') {
    el('admin').hidden = true;
    el('desk').hidden = false;
    await ledger();
  } else if (state.signedInUser?.vaiTro === 'DOC_GIA') {
    await openReaderView('home');
  } else {
    landingScreen();
  }
});

on('admin-login-open', 'click', () => {
  history.pushState({}, '', '#admin/home');
  loginScreen();
});
for (const id of ['open-catalog', 'open-catalog-hero']) on(id, 'click', openPublicCatalog);
on('open-info', 'click', async () => {
  const rows = await api('/info');
  const container = el('info-content');
  container.replaceChildren(...rows.map(row => {
    const article = document.createElement('article');
    article.append(text('h2', row.tieuDe), text('p', row.noiDung));
    return article;
  }));
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('login').hidden = true;
  el('catalog-page').hidden = true;
  el('book-detail-page').hidden = true;
  el('info-page').hidden = false;
});
on('info-home', 'click', landingScreen);
on('footer-catalog', 'click', openPublicCatalog);
on('footer-info', 'click', async () => {
  const rows = await api('/info');
  const container = el('info-content');
  container.replaceChildren(...rows.map(row => {
    const article = document.createElement('article');
    article.append(text('h2', row.tieuDe), text('p', row.noiDung));
    return article;
  }));
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('login').hidden = true;
  el('catalog-page').hidden = true;
  el('book-detail-page').hidden = true;
  el('info-page').hidden = false;
});
on('home-search-form', 'submit', async () => {
  el('catalog-query').value = el('home-query').value;
  await openPublicCatalog();
});
on('catalog-home', 'click', landingScreen);
on('catalog-sign-in', 'click', () => {
  el('catalog-page').hidden = true;
  el('login').hidden = false;
  el('username').focus();
});
on('register-open', 'click', () => {
  if (state.signedInUser) { showErrorPage(403, 'Không có quyền truy cập', 'Bạn đã đăng nhập.'); return; }
  if (pendingRegister?.email) {
    notice('Bạn có đăng ký đang chờ xác thực. Vui lòng hoàn tất bước nhập mã.', true);
    const hint = el('register-verify-hint');
    if (hint) { hint.hidden = false; hint.textContent = 'Vui lòng hoàn tất xác thực đăng ký.'; }
    if (el('register-verify-dialog')?.showModal) { try { el('register-verify-dialog').showModal(); } catch {} }
    el('register-verify-code')?.focus();
    resumeCooldown('resend-register-code');
    return;
  }
  el('login').hidden = true;
  el('register').hidden = false;
  el('register-name').focus();
});
on('login-open', 'click', async () => {
  if (state.signedInUser) { await enter(state.signedInUser); return; }
  el('register').hidden = true;
  el('login').hidden = false;
  el('username').focus();
});
on('register-back', 'click', () => {
  el('register').hidden = true;
  el('login').hidden = false;
  el('username').focus();
});
on('catalog-search-form', 'submit', loadCatalog);
on('catalog-category', 'change', loadCatalog);
on('catalog-back', 'click', async () => {
  el('book-detail-page').hidden = true;
  el('catalog-page').hidden = false;
  await loadCatalog();
});
on('request-hold', 'click', requestCurrentHold);
on('admin-open-desk', 'click', async () => {
  el('admin').hidden = true;
  el('desk').hidden = false;
  await ledger();
});
for (const [control, form] of [['add-book', 'book'], ['add-reader', 'reader'], ['add-user', 'user']]) {
  on(control, 'click', () => ({ book: editBook, reader: editReader, user: editUser })[form]());
}on('add-news', 'click', () => {
  el('news-editor').hidden = false;
  el('news-form').dataset.id = '';
  el('news-title').value = '';
  el('news-content').value = '';
});
on('news-form', 'submit', async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(el('news-form')));
  data.hienThi = data.hienThi === '1';
  const id = el('news-form').dataset.id;
  if (id) await api('/admin/news/' + id, 'PUT', data);
  else await api('/admin/news', 'POST', data);
  popup('Đã lưu nội dung.');
  el('news-editor').hidden = true;
  await openAdminView('news');
});

on('export-books', 'click', async () => {
  const res = await fetch('/api/admin/books/export');
  if (!res.ok) { const d = await res.json().catch(() => ({})); const e = new Error(d.message || 'Xuất CSV thất bại.'); e.status = res.status; throw e; }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'books.csv';
  a.click();
  URL.revokeObjectURL(url);
  popup('Đã xuất CSV.');
});
on('import-books', 'click', () => el('import-file').click());
on('export-xlsx', 'click', async () => {
  const res = await fetch('/api/admin/books/export-xlsx');
  if (!res.ok) { const d = await res.json().catch(() => ({})); const e = new Error(d.message || 'Xuất XLSX thất bại.'); e.status = res.status; throw e; }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'books.xlsx';
  a.click();
  URL.revokeObjectURL(url);
  popup('Đã xuất XLSX.');
});
on('import-xlsx', 'click', () => el('import-xlsx-file').click());
el('import-xlsx-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/admin/books/import-xlsx', { method: 'POST', body: form, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 || res.status === 404 || res.status >= 500) document.dispatchEvent(new CustomEvent('app:error', { detail: { status: res.status, message: data.message } }));
    else popup(data.message || 'Lỗi nhập file.', true);
    return;
  }
  const errMsg = (data.errors || []).slice(0, 5).map(e => `Dòng ${e.row || '?'}${e.maSach ? ` (${e.maSach})` : ''}: ${e.message}`).join('; ');
  popup(`Đã nhập ${data.created} sách, bỏ qua ${data.skipped}.${errMsg ? ' Lỗi: ' + errMsg : ''}`, data.skipped > 0);
  await openAdminView('books');
  event.target.value = '';
});
el('import-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  const text = await file.text();
  const lines = text.trim().split(/\r?\n/);
  const header = lines[0].split(',').map(h => h.trim().replace(/^"|"$/, ''));
  const books = lines.slice(1).filter(Boolean).map(line => {
    const values = line.match(/(".*?"|[^,]+)/g) || [];
    const obj = {};
    header.forEach((key, i) => {
      obj[key] = (values[i] || '').trim().replace(/^"|"$/, '').replace(/""/g, '"');
    });
    obj.soLuongTong = Number(obj.soLuongTong || 1);
    return obj;
  });
  const result = await api('/admin/books/import', 'POST', { books });
  const errMsg = (result.errors || []).slice(0, 5).map(e => `Dòng ${e.row || '?'}${e.maSach ? ` (${e.maSach})` : ''}: ${e.message}`).join('; ');
  popup(`Đã nhập ${result.created} sách, bỏ qua ${result.skipped}.${errMsg ? ' Lỗi: ' + errMsg : ''}`, result.skipped > 0);
  await openAdminView('books');
  event.target.value = '';
});

on('add-copy', 'click', async () => {
  const maSach = prompt('Mã sách:');
  if (!maSach) return;
  const maBanSao = prompt('Mã bản sao (để trống tự tạo):') || undefined;
  const viTri = prompt('Vị trí kệ:') || undefined;
  await api('/admin/copies', 'POST', { maSach, maBanSao, viTri });
  popup('Đã thêm bản sao.');
  await openAdminView('copies');
});
on('export-report', 'click', async () => {
  const data = await api('/admin/overview');
  const csv = 'metric,value\n' +
    'books,' + data.books + '\n' +
    'readers,' + data.readers + '\n' +
    'staff,' + data.staff + '\n' +
    'openLoans,' + data.openLoans + '\n' +
    'activeHolds,' + data.activeHolds + '\n';
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'report.csv';
  a.click();
  URL.revokeObjectURL(url);
  popup('Đã xuất báo cáo CSV.');
});
for (const [control, type] of [
  ['add-author', 'authors'],
  ['add-genre', 'genres'],
  ['add-publisher', 'publishers']
]) {
  on(control, 'click', () => openMetadataEditor(type));
}
on('reader-detail-edit', 'click', () => editReader(state.currentAdminReader));
on('reader-detail-loan', 'click', async () => {
  el('admin').hidden = true;
  el('desk').hidden = false;
  await startLoan(state.currentAdminReader.maDG);
});
on('book-admin-form', 'submit', saveBook);
on('reader-admin-form', 'submit', saveReader);
on('user-admin-form', 'submit', saveUser);
function clearAllPendingAuth() {
  pendingRegister = null;
  pendingReset = { email: '', resetToken: '' };
  clearPendingAuth(['register', 'reset']);
  clearCooldown('resend-register-code');
  clearCooldown('resend-forgot-code');
}
on('login-form', 'submit', async () => {
  const user = await api('/session', 'POST', {
    username: el('username').value,
    password: el('password').value
  });
  el('password').value = '';
  clearAllPendingAuth();
  await enter(user);
});
const PENDING_KEY = 'libaryxxx-pending-auth';
function loadPendingAuth() { try { return JSON.parse(sessionStorage.getItem(PENDING_KEY) || '{}'); } catch { return {}; } }
function savePendingAuth(patch) { const cur = loadPendingAuth(); const next = { ...cur, ...patch }; sessionStorage.setItem(PENDING_KEY, JSON.stringify(next)); }
function clearPendingAuth(keys) { const cur = loadPendingAuth(); for (const k of keys) delete cur[k]; sessionStorage.setItem(PENDING_KEY, JSON.stringify(cur)); }
const _pending = loadPendingAuth();
let pendingRegister = _pending.register ? { email: _pending.register.email || '', maDG: _pending.register.maDG || '', username: _pending.register.username || '' } : null;
let pendingReset = { email: _pending.reset?.email || '', resetToken: _pending.reset?.resetToken || '' };

const cooldowns = new Map();
const COOLDOWN_KEY = 'libaryxxx-cooldowns';
function readCooldowns() { try { return JSON.parse(sessionStorage.getItem(COOLDOWN_KEY) || '{}'); } catch { return {}; } }
function writeCooldown(id, endAt) { const m = readCooldowns(); if (endAt) m[id] = endAt; else delete m[id]; sessionStorage.setItem(COOLDOWN_KEY, JSON.stringify(m)); }
function bindCodeInput(id) {
  const input = el(id);
  if (!input) return;
  const normalize = () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 6);
    input.removeAttribute('aria-invalid');
  };
  input.addEventListener('input', normalize);
  input.addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const digits = text.replace(/\D/g, '').slice(0, 6);
    if (digits.length === 6) {
      e.preventDefault();
      input.value = digits;
      normalize();
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
}
bindCodeInput('register-verify-code');
bindCodeInput('forgot-code');
function clearCooldown(id) {
  const entry = cooldowns.get(id);
  if (entry?.timer) clearInterval(entry.timer);
  cooldowns.delete(id);
  writeCooldown(id, 0);
  const btn = el(id);
  if (btn) { btn.disabled = false; btn.textContent = btn.dataset.baseLabel || btn.textContent; }
}
function startCooldown(btn, seconds = 60) {
  const id = typeof btn === 'string' ? btn : btn?.id;
  const elBtn = typeof btn === 'string' ? el(btn) : btn;
  if (!elBtn || !id) return;
  const prev = cooldowns.get(id);
  if (prev?.timer) clearInterval(prev.timer);
  const endAt = Date.now() + Math.max(0, seconds) * 1000;
  writeCooldown(id, endAt);
  elBtn.disabled = true;
  const base = elBtn.dataset.baseLabel || elBtn.textContent;
  elBtn.dataset.baseLabel = base;
  const tick = () => {
    const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
    elBtn.textContent = left > 0 ? `${base} (${left}s)` : base;
    if (left <= 0) clearCooldown(id);
  };
  tick();
  const timer = setInterval(tick, 1000);
  cooldowns.set(id, { timer, endAt });
  return () => clearCooldown(id);
}
function resumeCooldown(btn) {
  const id = typeof btn === 'string' ? btn : btn;
  const persisted = readCooldowns()[id];
  const entry = cooldowns.get(id);
  const endAt = Math.max(entry?.endAt || 0, Number(persisted) || 0);
  if (!endAt) return;
  const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
  if (left > 0) startCooldown(id, left);
  else clearCooldown(id);
}
resumeCooldown('resend-register-code');
resumeCooldown('resend-forgot-code');

on('register-form', 'submit', async () => {
  if (state.signedInUser) { showErrorPage(403, 'Không có quyền truy cập', 'Bạn đã đăng nhập. Vui lòng đăng xuất để đăng ký tài khoản mới.'); return; }
  if (pendingRegister?.email) {
    const hint = el('register-verify-hint');
    if (hint) { hint.hidden = false; hint.textContent = 'Bạn có mã đăng ký đang chờ xác thực. Vui lòng nhập mã 6 số hoặc bấm "Gửi lại mã".'; }
    if (el('register-verify-dialog')?.showModal) { el('register-verify-dialog').showModal(); el('register-verify-code')?.focus(); }
    resumeCooldown('resend-register-code');
    notice('Bạn có đăng ký đang chờ xác thực. Vui lòng hoàn tất bước nhập mã.', true);
    return;
  }
  const username = el('register-username').value.trim();
  const password = el('register-password').value;
  const password2 = el('register-password2').value;
  const email = el('register-email').value.trim();
  if (password !== password2) throw new Error('Mật khẩu nhập lại không khớp.');
  const user = await api('/register', 'POST', {
    hoTen: el('register-name').value.trim(),
    email,
    tenDangNhap: username,
    matKhau: password
  });
  pendingRegister = { username, password, email, maDG: user.maDG };
  savePendingAuth({ register: { email, username, maDG: user.maDG } });
  el('register-password').value = '';
  el('register-password2').value = '';
  el('register-verify-code').value = user.verificationToken || '';
  const hint = el('register-verify-hint');
  hint.hidden = false;
  hint.textContent = user.verificationToken
    ? 'Môi trường phát triển: mã xác thực đã được điền sẵn (chưa cấu hình gửi email).'
    : 'Nếu email hợp lệ, mã 6 số đã được gửi. Mã hết hạn sau 10 phút.';
  el('register-verify-dialog').showModal();
  el('register-verify-code').focus();
  startCooldown('resend-register-code', 60);
  notice(`Nếu email hợp lệ, mã 6 số đã được gửi. Mã hết hạn sau 10 phút. Mã thẻ: ${user.maDG}.`);
});

on('submit-register-verify', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập.', true); el('register-verify-dialog')?.close(); return; }
  if (!pendingRegister?.email) throw new Error('Vui lòng đăng ký trước khi xác thực email.');
  const code = el('register-verify-code').value.trim();
  if (!/^\d{6}$/.test(code)) throw new Error('Mã xác thực phải gồm 6 chữ số.');
  try {
    await api('/auth/verify-email', 'POST', { email: pendingRegister.email, token: code });
  } catch (err) {
    const codeInput = el('register-verify-code');
    codeInput.value = '';
    codeInput.setAttribute('aria-invalid', 'true');
    const msg = err?.message || 'Mã xác thực không hợp lệ.';
    if (/quá 5 lần|hết hạn|đã dùng|không hợp lệ/i.test(msg)) {
      notice(msg + ' Vui lòng bấm "Gửi lại mã" để nhận mã mới.', true);
      return;
    }
    throw err;
  }
  const creds = pendingRegister;
  clearAllPendingAuth();
  el('register-verify-dialog').close();
  if (creds?.username && creds?.password) {
    const session = await api('/session', 'POST', { username: creds.username, password: creds.password });
    await enter(session);
    popup('Xác thực email thành công. Chào mừng bạn!');
  } else {
    popup('Xác thực email thành công. Vui lòng đăng nhập.');
    el('login').hidden = false;
  }
});

on('resend-register-code', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập.', true); el('register-verify-dialog')?.close(); return; }
  if (!pendingRegister?.email) throw new Error('Vui lòng đăng ký trước khi gửi lại mã.');
  const email = pendingRegister.email;
  try {
    const res = await api('/auth/resend-code', 'POST', { email, type: 'XAC_THUC_EMAIL' });
    const input = el('register-verify-code');
    input.value = res?.token || '';
    input.removeAttribute('aria-invalid');
    input.focus();
    startCooldown('resend-register-code', 60);
    popup(res?.token ? 'Đã gửi lại mã (dev: đã điền sẵn).' : 'Đã gửi lại mã mới. Mã cũ không còn hiệu lực.');
  } catch (err) {
    if (err?.status === 429) {
      const wait = Number(err?.data?.retryAfter) || 60;
      startCooldown('resend-register-code', wait);
      notice(err.message, true);
      return;
    }
    throw err;
  }
});

document.querySelectorAll('[data-close-dialog]').forEach(btn => {
  btn.addEventListener('click', () => {
    const id = btn.getAttribute('data-close-dialog');
    const d = el(id);
    if (d?.close) d.close();
  });
});

on('change-password', 'click', () => { el('password-dialog').showModal(); });
on('reader-change-password', 'click', () => { el('password-dialog').showModal(); });
on('submit-password', 'click', async () => {
  await api('/account/password', 'PUT', {
    matKhauCu: el('old-password').value,
    matKhauMoi: el('new-password').value
  });
  popup('Đã đổi mật khẩu thành công.');
  el('password-dialog').close();
  el('old-password').value = '';
  el('new-password').value = '';
});

function openForgotDialog() {
  if (state.signedInUser) { showErrorPage(403, 'Không có quyền truy cập', 'Bạn đã đăng nhập. Vui lòng đăng xuất để dùng chức năng quên mật khẩu.'); return; }
  if (pendingRegister?.email) {
    notice('Bạn có đăng ký đang chờ xác thực. Vui lòng hoàn tất bước nhập mã hoặc gửi lại mã.', true);
    const hint = el('register-verify-hint');
    if (hint) { hint.hidden = false; hint.textContent = 'Vui lòng hoàn tất xác thực đăng ký trước khi dùng quên mật khẩu.'; }
    if (el('register-verify-dialog')?.showModal) { try { el('register-verify-dialog').showModal(); } catch {} }
    el('register-verify-code')?.focus();
    resumeCooldown('resend-register-code');
    return;
  }
  const hasEmail = !!pendingReset.email;
  const hasToken = !!pendingReset.resetToken;
  if (!hasEmail) {
    pendingReset = { email: '', resetToken: '' };
    clearPendingAuth(['reset']);
    el('forgot-email').value = '';
    el('forgot-code').value = '';
  }
  el('forgot-new-password').value = '';
  el('forgot-new-password2').value = '';
  el('forgot-code-hint').hidden = !hasEmail;
  if (hasToken) {
    el('forgot-subtitle').textContent = 'Đặt mật khẩu mới.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = true;
    el('forgot-step-reset').hidden = false;
    el('forgot-new-password').focus();
  } else if (hasEmail) {
    el('forgot-subtitle').textContent = 'Nhập mã 6 số đã gửi về email.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = false;
    el('forgot-step-reset').hidden = true;
    el('forgot-code').focus();
    resumeCooldown('resend-forgot-code');
  } else {
    el('forgot-subtitle').textContent = 'Nhập Gmail đã đăng ký để nhận mã xác thực.';
    el('forgot-step-email').hidden = false;
    el('forgot-step-code').hidden = true;
    el('forgot-step-reset').hidden = true;
  }
  el('forgot-dialog').showModal();
}
on('forgot-password-open', 'click', openForgotDialog);
on('forgot-back-email', 'click', () => {
  pendingReset = { email: '', resetToken: '' };
  clearPendingAuth(['reset']);
  clearCooldown('resend-forgot-code');
  el('forgot-code').value = '';
  el('forgot-code-hint').hidden = true;
  el('forgot-subtitle').textContent = 'Nhập Gmail đã đăng ký để nhận mã xác thực.';
  el('forgot-step-email').hidden = false;
  el('forgot-step-code').hidden = true;
  el('forgot-step-reset').hidden = true;
  el('forgot-email').focus();
});

on('submit-forgot', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập. Vui lòng đăng xuất để dùng quên mật khẩu.', true); return; }
  if (pendingReset.resetToken) {
    notice('Bạn đã xác thực mã. Vui lòng đặt mật khẩu mới.', true);
    el('forgot-subtitle').textContent = 'Đặt mật khẩu mới.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = true;
    el('forgot-step-reset').hidden = false;
    return;
  }
  if (pendingReset.email) {
    notice('Mã đã được gửi. Vui lòng nhập mã 6 số hoặc bấm "Gửi lại mã".', true);
    el('forgot-subtitle').textContent = 'Nhập mã 6 số đã gửi về email.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = false;
    el('forgot-step-reset').hidden = true;
    resumeCooldown('resend-forgot-code');
    return;
  }
  const email = el('forgot-email').value.trim();
  if (!email) throw new Error('Vui lòng nhập email.');
  const res = await api('/auth/forgot-password', 'POST', { email });
  pendingReset.email = email;
  pendingReset.resetToken = '';
  savePendingAuth({ reset: { email, resetToken: '' } });
  el('forgot-code').value = res?.token || '';
  el('forgot-code-hint').hidden = false;
  el('forgot-code-hint').textContent = res?.token
    ? 'Môi trường phát triển: mã xác thực đã được điền sẵn (chưa cấu hình gửi email).'
    : 'Nếu email đã đăng ký, mã 6 số đã được gửi. Mã hết hạn sau 10 phút.';
  el('forgot-subtitle').textContent = 'Nhập mã 6 số đã gửi về email.';
  el('forgot-step-email').hidden = true;
  el('forgot-step-code').hidden = false;
  el('forgot-step-reset').hidden = true;
  el('forgot-code').focus();
  startCooldown('resend-forgot-code', 60);
});

on('resend-forgot-code', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập. Vui lòng đăng xuất để dùng quên mật khẩu.', true); return; }
  if (pendingReset.resetToken) {
    notice('Bạn đã xác thực mã. Vui lòng đặt mật khẩu mới.', true);
    el('forgot-subtitle').textContent = 'Đặt mật khẩu mới.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = true;
    el('forgot-step-reset').hidden = false;
    el('forgot-pass').focus();
    return;
  }
  const email = pendingReset.email;
  if (!email) throw new Error('Vui lòng thực hiện bước nhập email trước khi gửi lại mã.');
  try {
    const res = await api('/auth/resend-code', 'POST', { email, type: 'RESET_MAT_KHAU' });
    const input = el('forgot-code');
    input.value = res?.token || '';
    input.removeAttribute('aria-invalid');
    input.focus();
    startCooldown('resend-forgot-code', 60);
    popup(res?.token ? 'Đã gửi lại mã (dev: đã điền sẵn).' : 'Đã gửi lại mã mới. Mã cũ không còn hiệu lực.');
  } catch (err) {
    if (err?.status === 429) {
      const wait = Number(err?.data?.retryAfter) || 60;
      startCooldown('resend-forgot-code', wait);
      notice(err.message, true);
      return;
    }
    throw err;
  }
});

on('submit-forgot-code', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập. Vui lòng đăng xuất để dùng quên mật khẩu.', true); return; }
  if (pendingReset.resetToken) {
    notice('Bạn đã xác thực mã. Vui lòng đặt mật khẩu mới.', true);
    el('forgot-subtitle').textContent = 'Đặt mật khẩu mới.';
    el('forgot-step-email').hidden = true;
    el('forgot-step-code').hidden = true;
    el('forgot-step-reset').hidden = false;
    return;
  }
  const email = pendingReset.email || el('forgot-email').value.trim();
  const code = el('forgot-code').value.trim();
  if (!pendingReset.email) throw new Error('Vui lòng thực hiện bước nhập email trước.');
  if (!/^\d{6}$/.test(code)) throw new Error('Mã xác thực phải gồm 6 chữ số.');
  let res;
  try {
    res = await api('/auth/verify-reset-code', 'POST', { email, code });
  } catch (err) {
    const codeInput = el('forgot-code');
    codeInput.value = '';
    codeInput.setAttribute('aria-invalid', 'true');
    const msg = err?.message || 'Mã xác thực không hợp lệ.';
    if (/quá 5 lần|hết hạn|đã dùng|không hợp lệ/i.test(msg)) {
      notice(msg + ' Vui lòng bấm "Gửi lại mã" để nhận mã mới.', true);
      return;
    }
    throw err;
  }
  pendingReset.resetToken = res.resetToken;
  savePendingAuth({ reset: { email: pendingReset.email, resetToken: res.resetToken } });
  el('forgot-subtitle').textContent = 'Đặt mật khẩu mới.';
  el('forgot-step-email').hidden = true;
  el('forgot-step-code').hidden = true;
  el('forgot-step-reset').hidden = false;
});

on('submit-forgot-reset', 'click', async () => {
  if (state.signedInUser) { notice('Bạn đã đăng nhập. Vui lòng đăng xuất để dùng quên mật khẩu.', true); return; }
  const newPassword = el('forgot-new-password').value;
  const newPassword2 = el('forgot-new-password2').value;
  if (!newPassword || newPassword.length < 8) throw new Error('Mật khẩu mới phải có ít nhất 8 ký tự.');
  if (newPassword !== newPassword2) throw new Error('Mật khẩu nhập lại không khớp.');
  if (!pendingReset.resetToken) throw new Error('Vui lòng xác thực mã trước.');
  await api('/auth/reset-password', 'POST', { resetToken: pendingReset.resetToken, matKhauMoi: newPassword });
  popup('Đặt lại mật khẩu thành công. Vui lòng đăng nhập.');
  clearCooldown('resend-forgot-code');
  el('forgot-dialog').close();
  pendingReset = { email: '', resetToken: '' };
  clearPendingAuth(['reset']);
  el('login').hidden = false;
  el('register').hidden = true;
  el('username').focus();
});

async function loadLandingBooks() {
  try {
    const [newBooks, popularBooks] = await Promise.all([api('/catalog/new'), api('/catalog/popular')]);
    el('new-books').replaceChildren(...newBooks.map(b => {
      const li = document.createElement('li');
      li.textContent = b.tenSach + ' · ' + b.tenTG;
      return li;
    }));
    el('popular-books').replaceChildren(...popularBooks.map(b => {
      const li = document.createElement('li');
      li.textContent = b.tenSach + ' · ' + b.tenTG;
      return li;
    }));
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } }));
  }
}
on('backup-db', 'click', async () => {
  const res = await fetch('/api/admin/backup');
  if (!res.ok) { const d = await res.json().catch(() => ({})); const e = new Error(d.message || 'Sao lưu thất bại.'); e.status = res.status; throw e; }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'libaryxxx-backup.sql';
  a.click();
  URL.revokeObjectURL(url);
  popup('Đã sao lưu DB.');
});

on('restore-open', 'click', async () => {
  const rows = await api('/admin/backups');
  const sel = el('restore-file');
  sel.replaceChildren(...rows.map(r => {
    const o = document.createElement('option');
    o.value = r.name; o.textContent = `${r.name} (${r.size} bytes)`;
    return o;
  }));
  if (!rows.length) { popup('Chưa có bản sao lưu nào.', true); return; }
  el('restore-confirm').value = '';
  el('restore-panel').hidden = false;
});
on('restore-cancel', 'click', () => { el('restore-panel').hidden = true; el('restore-confirm').value = ''; });
on('restore-run', 'click', async () => {
  const filename = el('restore-file').value;
  const confirm = el('restore-confirm').value.trim();
  if (!filename) throw new Error('Vui lòng chọn bản sao lưu.');
  if (confirm !== 'RESTORE') throw new Error('Vui lòng nhập RESTORE để xác nhận phục hồi.');
  if (!window.confirm(`Xác nhận phục hồi từ ${filename}? Hệ thống sẽ tạo bản sao lưu an toàn trước khi phục hồi.`)) return;
  await api('/admin/restore', 'POST', { filename, confirm });
  popup('Đã phục hồi cơ sở dữ liệu. Vui lòng kiểm tra lại dữ liệu.');
  el('restore-panel').hidden = true;
});
async function uploadFile(input, target) {
  const file = input.files[0];
  if (!file) return;
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/upload', { method: 'POST', body: form, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.message || 'Tải ảnh thất bại.'); e.status = res.status; throw e; }
  target.value = data.url;
  popup('Đã tải ảnh lên.');
}
const bookCoverInput = el('book-cover');
if (bookCoverInput) {
  bookCoverInput.addEventListener('change', async () => {
    try { await uploadFile(bookCoverInput, el('book-cover-url')); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500) document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); else popup(e.message, true); }
  });
}
const avatarFileInput = el('reader-profile-avatar-file');
if (avatarFileInput) {
  avatarFileInput.addEventListener('change', async () => {
    try { await uploadFile(avatarFileInput, el('reader-profile-avatar')); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500) document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); else popup(e.message, true); }
  });
}
for (const [fileId, targetId] of [['reader-avatar-file', 'reader-avatar'], ['user-avatar-file', 'user-avatar'], ['metadata-avatar-file', 'metadata-avatar']]) {
  const input = el(fileId);
  if (input) {
    input.addEventListener('change', async () => {
      try { await uploadFile(input, el(targetId)); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500) document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); else popup(e.message, true); }
    });
  }
}
on('logout', 'click', async () => {
  await api('/session', 'DELETE');
  landingScreen();
  loadLandingBooks();
});
window.addEventListener('popstate', () => {
  if (state.signedInUser?.vaiTro === 'ADMIN') action(restoreAdminRoute)();
});
on('filter', 'submit', ledger);
on('status', 'change', ledger);
on('nav-dashboard', 'click', loadDashboard);
on('nav-loans', 'click', ledger);
on('back', 'click', ledger);
on('nav-create', 'click', startLoan);
on('nav-holds', 'click', loadHoldQueue);
on('nav-approvals', 'click', loadApprovalQueue);
on('nav-fines', 'click', loadFines);
on('nav-stock', 'click', loadStockCheck);
on('nav-reader-lookup', 'click', loadReaderLookup);
on('scan-card', 'click', () => scanBarcode('card-code'));
on('scan-book', 'click', () => scanBarcode('book-query'));
on('new-loan', 'click', startLoan);
on('book-form', 'submit', searchBooks);
el('card-code').addEventListener('input', () => {
  state.cardVersion++;
  state.card = null;
  state.requestId = crypto.randomUUID();
  el('card-result').replaceChildren();
  renderBasket();
});
on('card-form', 'submit', verifyReaderCard);
on('confirm-loan', 'click', async () => {
  const data = await api('/loans', 'POST', {
    maDG: state.card.maDG,
    sach: [...state.selected.keys()],
    maYeuCau: state.requestId
  });
  await openLoan(data.maPhieu);
  notice('Đã lưu phiếu PM' + data.maPhieu + '.');
  popup('Đã lưu phiếu PM' + data.maPhieu + '.');
});
on('prepare-return', 'click', () => {
  const ids = picked();
  const books = state.receipt.items.filter(item => ids.includes(item.maSach));
  el('return-lines').replaceChildren(...books.map(item => text('li', item.tenSach + ' · ' + item.soNgayTre + ' ngày trễ · ' + money(item.tienPhat))));
  el('return-summary').textContent = 'Tiền phạt dự kiến cho lần nhận này: ' + money(books.reduce((sum, book) => sum + book.tienPhat, 0));
  el('submit-return').textContent = 'Xác nhận trả ' + ids.length + ' cuốn';
  el('confirm').showModal();
});
on('submit-return', 'click', async () => {
  const id = state.receipt.maPhieu;
  try {
    const data = await api('/loans/' + id + '/returns', 'POST', { sach: picked() });
    displayReceipt(data);
    notice('Đã nhận sách. Tiền phạt lần này: ' + money(data.phiLanNay) + '.');
    popup('Đã nhận sách. Tiền phạt lần này: ' + money(data.phiLanNay) + '.');
  } catch (error) {
    if (!el('desk').hidden) await openLoan(id);
    throw error;
  } finally {
    el('confirm').close();
  }
});

function hideAllPages() {
  for (const id of ['landing','catalog-page','book-detail-page','info-page','login','register','reader-portal','desk','admin','error-page']) {
    const node = el(id);
    if (node) node.hidden = true;
  }
}

function showErrorPage(status, title, desc) {
  hideAllPages();
  el('public-nav').hidden = true;
  el('reader-nav').hidden = !state.signedInUser || state.signedInUser.vaiTro !== 'DOC_GIA';
  el('staff').hidden = !state.signedInUser || state.signedInUser.vaiTro === 'DOC_GIA';
  el('error-code').textContent = status ? 'Lỗi ' + status : 'Lỗi';
  el('error-title').textContent = title || 'Đã xảy ra lỗi';
  el('error-desc').textContent = desc || 'Vui lòng thử lại hoặc quay về trang phù hợp.';
  el('error-page').hidden = false;
}

on('error-home', 'click', async () => {
  const b = el('maintenance-banner'); if (b) b.hidden = true;
  el('error-page').hidden = true;
  if (state.signedInUser?.vaiTro === 'ADMIN') { el('admin').hidden = false; await openAdminView('home'); }
  else if (state.signedInUser?.vaiTro === 'THU_THU') { el('desk').hidden = false; await ledger(); }
  else if (state.signedInUser?.vaiTro === 'DOC_GIA') { await openReaderView('home'); }
  else landingScreen();
});
on('error-back', 'click', () => history.back());

document.addEventListener('app:error', e => {
  const { status, message } = e.detail || {};
  if (status === 403) showErrorPage(403, 'Không có quyền truy cập', message || 'Bạn không có quyền vào trang này.');
  else if (status === 404) showErrorPage(404, 'Không tìm thấy', message || 'Trang hoặc dữ liệu bạn yêu cầu không tồn tại.');
  else if (status === 503) { const b = el('maintenance-banner'); if (b) b.hidden = false; showErrorPage(503, 'Bảo trì hệ thống', message || 'Hệ thống đang bảo trì. Vui lòng thử lại sau.'); }
  else if (status >= 500) showErrorPage(500, 'Lỗi hệ thống', 'Đã xảy ra lỗi. Vui lòng thử lại sau.');
});

window.addEventListener('unhandledrejection', e => {
  const err = e.reason;
  if (err?.status === 403 || err?.status === 404 || err?.status >= 500) {
    e.preventDefault();
    document.dispatchEvent(new CustomEvent('app:error', { detail: { status: err.status, message: err.message } }));
  }
});

window.addEventListener('hashchange', () => {
  if (state.signedInUser?.vaiTro === 'ADMIN') { action(restoreAdminRoute)(); return; }
  // basic 404 for unknown hashes on public
  const h = location.hash;
  const allowed = ['', '#', '#admin/home'];
  if (h && !h.startsWith('#admin/') && !allowed.includes(h)) {
    // unknown hash - ignore for now to avoid breaking existing anchors
  }
});

const knownPaths = new Set(['/', '/index.html']);
try {
  const session = await api('/session');
  clearAllPendingAuth();
  await enter(session);
  if (!knownPaths.has(location.pathname) && !location.pathname.startsWith('/api/')) {
    showErrorPage(404, 'Không tìm thấy đường dẫn', 'Trang bạn yêu cầu không tồn tại.');
  }
} catch (error) {
  if (!knownPaths.has(location.pathname) && !location.pathname.startsWith('/api/')) {
    showErrorPage(404, 'Không tìm thấy đường dẫn', 'Trang bạn yêu cầu không tồn tại.');
  } else if (location.hash.startsWith('#admin/')) loginScreen();
  else landingScreen();
  if (error.message !== 'Vui lòng đăng nhập.' && el('error-page').hidden) notice(error.message, true);
}
loadLandingBooks();


// Restore pending auth flows (A1-A6 state-order/cooldown continuity)
if (!state.signedInUser) {
  if (pendingRegister?.email) {
    const hint = el('register-verify-hint');
    if (hint) { hint.hidden = false; hint.textContent = 'Nhập mã 6 số đã gửi về email để hoàn tất đăng ký.'; }
    if (el('register-verify-dialog')?.showModal) { el('register-verify-dialog').showModal(); el('register-verify-code')?.focus(); }
    resumeCooldown('resend-register-code');
  } else if (pendingReset?.email) {
    openForgotDialog();
  }
}
