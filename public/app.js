import { api, setUnauthorizedHandler } from './js/core/api.js';
import { action, el, notice, on, text, popup } from './js/core/dom.js';
import { money } from './js/core/format.js';
import { state } from './js/state.js';
import { enter, landingScreen, loginScreen } from './js/views/auth.js';
import {
  displayReceipt,
  ledger,
  loadApprovalQueue,
  loadHoldQueue,
  openLoan,
  picked,
  renderBasket,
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

on('enter-system', 'click', () => {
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
  el('login').hidden = true;
  el('register').hidden = false;
  el('register-name').focus();
});
on('login-open', 'click', () => {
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
}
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
on('login-form', 'submit', async () => {
  const user = await api('/session', 'POST', {
    username: el('username').value,
    password: el('password').value
  });
  el('password').value = '';
  await enter(user);
});
on('register-form', 'submit', async () => {
  const username = el('register-username').value;
  const password = el('register-password').value;
  const user = await api('/register', 'POST', {
    hoTen: el('register-name').value,
    tenDangNhap: username,
    matKhau: password
  });
  const session = await api('/session', 'POST', { username, password });
  el('register-password').value = '';
  await enter(session);
  notice(`Tạo tài khoản thành công. Mã thẻ của bạn: ${user.maDG}.`);
  popup(`Tạo tài khoản thành công. Mã thẻ của bạn: ${user.maDG}.`);
});
on('logout', 'click', async () => {
  await api('/session', 'DELETE');
  landingScreen();
});
window.addEventListener('popstate', () => {
  if (state.signedInUser?.vaiTro === 'ADMIN') action(restoreAdminRoute)();
});
on('filter', 'submit', ledger);
on('status', 'change', ledger);
on('nav-loans', 'click', ledger);
on('back', 'click', ledger);
on('nav-create', 'click', startLoan);
on('nav-holds', 'click', loadHoldQueue);
on('nav-approvals', 'click', loadApprovalQueue);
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

try {
  await enter(await api('/session'));
} catch (error) {
  if (location.hash.startsWith('#admin/')) loginScreen();
  else landingScreen();
  if (error.message !== 'Vui lòng đăng nhập.') notice(error.message, true);
}
