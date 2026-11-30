import { api } from '../core/api.js';
import { badge, button, el, notice, text, popup } from '../core/dom.js';
import { date, labels } from '../core/format.js';
import { state } from '../state.js';
import { openLoan } from './desk.js';

function adminPage(name) {
  for (const view of ['home', 'books', 'authors', 'genres', 'publishers', 'copies', 'readers', 'reader-detail', 'users', 'reports', 'settings', 'audit', 'news', 'suggestions', 'reviews', 'book-editor', 'reader-editor', 'user-editor', 'metadata-editor']) {
    el('admin-' + view).hidden = view !== name;
  }
  const navName = {
    'book-editor': 'books',
    'reader-editor': 'readers',
    'reader-detail': 'readers',
    'user-editor': 'users',
    'metadata-editor': el('metadata-type').value === 'authors' ? 'authors' : el('metadata-type').value === 'genres' ? 'genres' : 'publishers'
  }[name] || name;
  for (const control of document.querySelectorAll('[data-admin-view]')) {
    if (control.dataset.adminView === navName) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
}

function writeAdminRoute(name, replace = false, recordKey = null) {
  const parent = {
    'book-editor': 'books',
    'reader-editor': 'readers',
    'reader-detail': 'readers',
    'user-editor': 'users'
  }[name] || name;
  const editor = name.endsWith('-editor');
  const key = recordKey ?? (
    name === 'book-editor' ? state.editingBook
      : name === 'reader-editor' ? state.editingReader
        : name === 'user-editor' ? state.editingUser
          : null
  );
  const tail = name === 'reader-detail' && key
    ? 'detail/' + encodeURIComponent(key)
    : editor ? (key ? 'edit/' + encodeURIComponent(key) : 'new') : '';
  const hash = '#admin/' + parent + (tail ? '/' + tail : '');
  if (location.hash === hash) return;
  history[replace ? 'replaceState' : 'pushState']({}, '', hash);
}

function readAdminRoute() {
  const [, section, mode, key] = location.hash.replace(/^#/, '').split('/');
  if (!['home', 'books', 'authors', 'genres', 'publishers', 'copies', 'readers', 'users', 'reports', 'settings', 'audit', 'news', 'suggestions', 'reviews'].includes(section)) return { section: 'home' };
  if (section === 'books' && mode === 'new') return { section, editor: 'book-editor' };
  if (section === 'readers' && mode === 'new') return { section, editor: 'reader-editor' };
  if (section === 'users' && mode === 'new') return { section, editor: 'user-editor' };
  if (section === 'readers' && mode === 'detail' && key) return { section, readerDetailKey: decodeURIComponent(key) };
  if (mode === 'edit' && key) {
    return {
      section,
      editor: { books: 'book-editor', readers: 'reader-editor', users: 'user-editor' }[section],
      key: decodeURIComponent(key)
    };
  }
  return { section };
}

export async function restoreAdminRoute() {
  const route = readAdminRoute();
  if (!location.hash.startsWith('#admin/')) writeAdminRoute(route.section, true);
  await openAdminView(route.section, { route: false });
  if (route.readerDetailKey) {
    await loadAdminReaderDetail(route.readerDetailKey, false);
    return;
  }
  if (!route.editor) return;
  const [collection, field] = route.section === 'books'
    ? ['/admin/books', 'maSach']
    : route.section === 'readers' ? ['/admin/readers', 'maDG'] : ['/admin/users', 'maND'];
  if (route.editor.endsWith('-editor') && route.key) {
    const record = (await api(collection)).find(row => String(row[field]) === route.key);
    if (record) {
      ({ 'book-editor': editBook, 'reader-editor': editReader, 'user-editor': editUser })[route.editor](record, false);
      return;
    }
    document.dispatchEvent(new CustomEvent('app:error', { detail: { status: 404, message: 'Không tìm thấy thông tin cần chỉnh sửa.' } }));
    return;
  }
  ({ 'book-editor': editBook, 'reader-editor': editReader, 'user-editor': editUser })[route.editor](null, false);
}

export async function openAdminView(name, { route = true } = {}) {
  if (route) writeAdminRoute(name);
  notice();
  adminPage(name);
  if (name === 'home') {
    let data;
  try { data = await api('/admin/overview'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
    el('metric-books').textContent = data.books;
    el('metric-readers').textContent = data.readers;
    el('metric-staff').textContent = data.staff;
    el('metric-loans').textContent = data.openLoans;
  } else if (name === 'books') await loadAdminBooks();
  else if (name === 'authors') await loadAdminAuthors();
  else if (name === 'genres') await loadAdminGenres();
  else if (name === 'publishers') await loadAdminPublishers();
  else if (name === 'readers') await loadAdminReaders();
  else if (name === 'users') await loadAdminUsers();
  else if (name === 'reports') await loadAdminReports();
  else if (name === 'settings') await loadAdminSettings();
  else if (name === 'audit') await loadAdminAudit();
  else if (name === 'news') await loadAdminNews();
  else if (name === 'suggestions') await loadAdminSuggestions();
  else if (name === 'reviews') await loadAdminReviews();
  else if (name === 'copies') await loadAdminCopies();
}

function adminRow(values, actions) {
  const row = document.createElement('tr');
  for (const [label, value] of values) {
    const cell = text('td', value);
    cell.dataset.label = label;
    row.append(cell);
  }
  const cell = document.createElement('td');
  cell.dataset.label = 'Thao tác';
  for (const control of actions) cell.append(control);
  row.append(cell);
  return row;
}

function adminActions(onEdit, onDelete) {
  return [button('Sửa', onEdit), button('Xóa', onDelete)];
}

async function loadAdminBooks() {
  let rows;
  try { rows = await api('/admin/books'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-book-rows').replaceChildren(...rows.map(book => adminRow(
    [
      ['Mã sách', book.maSach],
      ['Tên sách', book.tenSach],
      ['Tác giả', book.tenTG],
      ['Thể loại', book.tenTL],
      ['Còn / Tổng', book.soLuongCon + ' / ' + book.soLuongTong]
    ],
    adminActions(
      () => editBook(book),
      () => deleteAdminRecord('sách', `/admin/books/${encodeURIComponent(book.maSach)}`, () => loadAdminBooks())
    )
  )));
  el('admin-books-empty').hidden = rows.length > 0;
}

async function fillSelect(id, endpoint, valueField, labelField, selected) {
  const rows = await api('/admin/' + endpoint);
  const select = el(id);
  select.replaceChildren();
  const empty = document.createElement('option');
  empty.value = '';
  empty.textContent = 'Chọn...';
  select.append(empty);
  for (const row of rows) {
    const option = document.createElement('option');
    option.value = row[labelField];
    option.textContent = row[labelField];
    if (String(row[labelField]) === String(selected)) option.selected = true;
    select.append(option);
  }

}


async function loadAdminAuthors() {
  let rows;
  try { rows = await api('/admin/authors'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-author-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maTG), text('td', row.tenTG));
    const actions = document.createElement('td');
    actions.append(button('Sửa', () => openMetadataEditor('authors', row)), button('Xóa', async () => {
      if (!confirm('Xóa tác giả này?')) return;
      await api('/admin/authors/' + row.maTG, 'DELETE');
      await loadAdminAuthors();
      popup('Đã xóa tác giả.');
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-authors-empty').hidden = rows.length > 0;
}

async function loadAdminGenres() {
  let rows;
  try { rows = await api('/admin/genres'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-genre-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maTL), text('td', row.tenTL));
    const actions = document.createElement('td');
    actions.append(button('Sửa', () => openMetadataEditor('genres', row)), button('Xóa', async () => {
      if (!confirm('Xóa thể loại này?')) return;
      await api('/admin/genres/' + row.maTL, 'DELETE');
      await loadAdminGenres();
      popup('Đã xóa thể loại.');
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-genres-empty').hidden = rows.length > 0;
}

async function loadAdminPublishers() {
  let rows;
  try { rows = await api('/admin/publishers'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-publisher-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maNXB), text('td', row.tenNXB));
    const actions = document.createElement('td');
    actions.append(button('Sửa', () => openMetadataEditor('publishers', row)), button('Xóa', async () => {
      if (!confirm('Xóa nhà xuất bản này?')) return;
      await api('/admin/publishers/' + row.maNXB, 'DELETE');
      await loadAdminPublishers();
      popup('Đã xóa nhà xuất bản.');
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-publishers-empty').hidden = rows.length > 0;
}


export async function editBook(book = null, route = true) {
  state.editingBook = book?.maSach || null;
  const form = el('book-admin-form');
  form.reset();
  el('book-editor-title').textContent = book ? 'Sửa thông tin sách' : 'Thêm sách';
  el('book-editor-subtitle').textContent = book
    ? 'Cập nhật thông tin đầu sách trong danh mục.'
    : 'Nhập thông tin để thêm đầu sách vào danh mục.';
  el('book-save').textContent = book ? 'Lưu thay đổi' : 'Lưu sách';
  await fillSelect('book-author', 'authors', 'maTG', 'tenTG', book?.tenTG);
  await fillSelect('book-category', 'genres', 'maTL', 'tenTL', book?.tenTL);
  await fillSelect('book-publisher', 'publishers', 'maNXB', 'tenNXB', book?.tenNXB);
  if (book) {
    el('book-code').value = book.maSach ?? '';
    el('book-title').value = book.tenSach ?? '';
    el('book-year').value = book.namXuatBan ? book.namXuatBan + '-01-01' : '';
    el('book-shelf').value = book.viTriKe ?? '';
    el('book-description').value = book.moTa ?? '';
    el('book-cover-url').value = book.anhBia ?? '';
    el('book-total').value = book.soLuongTong ?? '';
  }
  el('book-code').readOnly = !!book;
  adminPage('book-editor');
  if (route) writeAdminRoute('book-editor');
  el('book-title').focus();
}

export async function saveBook() {
  const data = Object.fromEntries(new FormData(el('book-admin-form')));
  data.namXuatBan = data.namXuatBan || null;
  data.soLuongTong = Number(data.soLuongTong);
  const path = state.editingBook ? '/admin/books/' + encodeURIComponent(state.editingBook) : '/admin/books';
  await api(path, state.editingBook ? 'PUT' : 'POST', data);
  adminPage('books');
  state.editingBook = null;
  writeAdminRoute('books');
  notice('Đã lưu thông tin sách.');
  popup('Đã lưu thông tin sách.');
  await loadAdminBooks();
  await refreshAdminMetrics();
}

async function loadAdminReaders() {
  let rows;
  try { rows = await api('/admin/readers'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-reader-rows').replaceChildren(...rows.map(reader => adminRow(
    [
      ['Mã thẻ', reader.maDG],
      ['Tên trên thẻ', reader.tenTrenThe],
      ['Phiếu đã lập', reader.soPhieu],
      ['Trạng thái', labels[reader.trangThaiThe]]
    ],
    [
      button('Hồ sơ', () => loadAdminReaderDetail(reader.maDG)),
      button('Sửa', () => editReader(reader)),
      button('Xóa', () => deleteAdminRecord('thẻ độc giả', `/admin/readers/${encodeURIComponent(reader.maDG)}`, () => loadAdminReaders()))
    ]
  )));
  el('admin-readers-empty').hidden = rows.length > 0;
}

export async function loadAdminReaderDetail(code, route = true) {
  let reader;
  try {
    reader = await api('/admin/readers/' + encodeURIComponent(code));
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) {
      document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } }));
      return;
    }
    throw e;
  }
  state.currentAdminReader = reader;
  el('admin-reader-detail-title').textContent = 'Hồ sơ độc giả · ' + reader.maDG;
  el('admin-reader-detail-subtitle').textContent = 'Kiểm tra trạng thái thẻ và toàn bộ phiếu mượn trước khi lập phiếu mới.';
  el('reader-detail-code').textContent = reader.maDG;
  el('reader-detail-name').textContent = reader.tenTrenThe;
  el('reader-detail-status').replaceChildren(badge(reader.trangThaiThe));
  el('reader-detail-loan').disabled = reader.trangThaiThe !== 'HOAT_DONG';
  const unlock = el('reader-detail-unlock');
  unlock.hidden = reader.trangThaiThe === 'HOAT_DONG';
  unlock.onclick = async () => {
    await api('/admin/readers/' + encodeURIComponent(reader.maDG), 'PUT', { tenTrenThe: reader.tenTrenThe, trangThaiThe: 'HOAT_DONG', anhDaiDien: reader.anhDaiDien });
    popup('Đã mở khóa thẻ.');
    await loadAdminReaderDetail(reader.maDG);
  };
  el('admin-reader-loan-rows').replaceChildren(...reader.loans.map(loan => {
    const row = document.createElement('tr');
    for (const [label, value] of [
      ['Mã phiếu', 'PM' + loan.maPhieu],
      ['Ngày mượn', date(String(loan.ngayMuon).slice(0, 10))],
      ['Hạn trả', date(String(loan.ngayHenTra).slice(0, 10))],
      ['Đã trả', loan.daTra + '/' + loan.soCuon]
    ]) {
      const cell = text('td', value);
      cell.dataset.label = label;
      row.append(cell);
    }
    const status = document.createElement('td');
    status.dataset.label = 'Trạng thái';
    status.append(badge(loan.trangThai));
    const actions = document.createElement('td');
    actions.dataset.label = 'Thao tác';
    actions.append(button('Mở phiếu', () => openAdminLoan(loan.maPhieu)));
    row.append(status, actions);
    return row;
  }));
  el('admin-reader-loans-empty').hidden = reader.loans.length > 0;
  adminPage('reader-detail');
  if (route) writeAdminRoute('reader-detail', false, reader.maDG);
}

async function openAdminLoan(id) {
  el('admin').hidden = true;
  el('desk').hidden = false;
  await openLoan(id);
}

export function editReader(reader = null, route = true) {
  state.readerEditorReturnDetail = !el('admin-reader-detail').hidden;
  state.editingReader = reader?.maDG || null;
  const form = el('reader-admin-form');
  form.reset();
  el('reader-editor-title').textContent = reader ? 'Chỉnh sửa thông tin độc giả' : 'Cấp thẻ độc giả';
  el('reader-editor-subtitle').textContent = reader
    ? 'Cập nhật tên trên thẻ hoặc trạng thái sử dụng.'
    : 'Tạo thẻ để độc giả có thể được tra cứu tại quầy.';
  el('reader-save').textContent = reader ? 'Lưu thay đổi' : 'Cấp thẻ';
  if (reader) {
    el('reader-code').value = reader.maDG;
    el('reader-name').value = reader.tenTrenThe;
    el('reader-status').value = reader.trangThaiThe;
    el('reader-avatar').value = reader.anhDaiDien || '';
    el('reader-lock-reason').value = reader.lyDoKhoa || '';
  } else {
    el('reader-lock-reason').value = '';
  }
  el('reader-code').readOnly = !!reader;
  adminPage('reader-editor');
  if (route) writeAdminRoute('reader-editor');
  el('reader-name').focus();
}

export async function saveReader() {
  const data = Object.fromEntries(new FormData(el('reader-admin-form')));
  const path = state.editingReader
    ? '/admin/readers/' + encodeURIComponent(state.editingReader)
    : '/admin/readers';
  const savedId = state.editingReader;
  await api(path, state.editingReader ? 'PUT' : 'POST', data);
  state.editingReader = null;
  notice('Đã lưu thẻ độc giả.');
  popup('Đã lưu thẻ độc giả.');
  if (state.readerEditorReturnDetail && savedId) {
    state.readerEditorReturnDetail = false;
    await loadAdminReaderDetail(savedId);
    await refreshAdminMetrics();
    return;
  }
  adminPage('readers');
  writeAdminRoute('readers');
  await loadAdminReaders();
  await refreshAdminMetrics();
}

async function loadAdminUsers() {
  let rows;
  try { rows = await api('/admin/users'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-user-rows').replaceChildren(...rows.map(user => {
    const controls = adminActions(
      () => editUser(user),
      () => deleteAdminRecord('tài khoản', `/admin/users/${user.maND}`, () => loadAdminUsers(), user.maND === state.signedInUser?.maND)
    );
    if (user.maND === state.signedInUser?.maND) controls[1].disabled = true;
    return adminRow(
      [
        ['Nhân viên', user.hoTen],
        ['Tên đăng nhập', user.tenDangNhap],
        ['Vai trò', user.vaiTro === 'ADMIN' ? 'Admin' : 'Thủ thư']
      ],
      controls
    );
  }));
  el('admin-users-empty').hidden = rows.length > 0;
}

export function editUser(user = null, route = true) {
  state.editingUser = user?.maND || null;
  const form = el('user-admin-form');
  form.reset();
  el('user-editor-title').textContent = user ? 'Sửa tài khoản' : 'Thêm tài khoản';
  el('user-editor-subtitle').textContent = user
    ? 'Cập nhật thông tin và quyền truy cập nhân viên.'
    : 'Tạo tài khoản cho Admin hoặc thủ thư.';
  if (user) {
    el('user-name').value = user.hoTen;
    el('user-username').value = user.tenDangNhap;
    el('user-role').value = user.vaiTro;
    el('user-avatar').value = user.anhDaiDien || '';
  }
  el('user-password').required = !user;
  adminPage('user-editor');
  if (route) writeAdminRoute('user-editor');
  el('user-name').focus();
}

export async function saveUser() {
  const data = Object.fromEntries(new FormData(el('user-admin-form')));
  const path = state.editingUser ? '/admin/users/' + state.editingUser : '/admin/users';
  await api(path, state.editingUser ? 'PUT' : 'POST', data);
  adminPage('users');
  state.editingUser = null;
  writeAdminRoute('users');
  notice('Đã lưu tài khoản nhân viên.');
  popup('Đã lưu tài khoản nhân viên.');
  await loadAdminUsers();
  await refreshAdminMetrics();
}

async function deleteAdminRecord(label, path, reload, disabled = false) {
  if (disabled || !confirm(`Xóa ${label} này? Nếu đã có giao dịch lịch sử, hệ thống sẽ giữ lại bản ghi.`)) return;
  await api(path, 'DELETE');
  notice(`Đã xóa ${label}.`);
  await reload();
  await refreshAdminMetrics();
}

export function openMetadataEditor(type, record = null) {
  el('metadata-type').value = type;
  el('metadata-id').value = record ? record[type === 'authors' ? 'maTG' : type === 'genres' ? 'maTL' : 'maNXB'] : '';
  el('metadata-name').value = record ? (record[type === 'authors' ? 'tenTG' : type === 'genres' ? 'tenTL' : 'tenNXB'] || '') : '';
  el('metadata-description').value = record?.moTa || '';
  el('metadata-avatar').value = record?.anhDaiDien || '';
  el('metadata-avatar-file').value = '';
  el('metadata-birth').value = record?.ngaySinh || '';
  el('metadata-website').value = record?.website || '';
  el('metadata-address').value = record?.diaChi || '';
  el('metadata-author-wrap').hidden = type !== 'authors';
  el('metadata-publisher-wrap').hidden = type !== 'publishers';
  el('admin-metadata-editor-title').textContent = record ? 'Chỉnh sửa' : 'Thêm mới';
  el('admin-metadata-editor-subtitle').textContent = record
    ? 'Cập nhật thông tin ' + (type === 'authors' ? 'tác giả' : type === 'genres' ? 'thể loại' : 'nhà xuất bản') + '.'
    : 'Nhập thông tin mới cho ' + (type === 'authors' ? 'tác giả' : type === 'genres' ? 'thể loại' : 'nhà xuất bản') + '.';
  adminPage('metadata-editor');
  el('metadata-name').focus();
}

export async function saveMetadata() {
  const type = el('metadata-type').value;
  const id = el('metadata-id').value;
  const endpoint = type;
  const nameField = type === 'authors' ? 'tenTG' : type === 'genres' ? 'tenTL' : 'tenNXB';
  const data = {
    [nameField]: el('metadata-name').value,
    moTa: el('metadata-description').value,
    anhDaiDien: el('metadata-avatar').value
  };
  if (type === 'authors') data.ngaySinh = el('metadata-birth').value || null;
  if (type === 'publishers') {
    data.website = el('metadata-website').value;
    data.diaChi = el('metadata-address').value;
  }
  try {
    if (id) await api('/admin/' + endpoint + '/' + id, 'PUT', data);
    else await api('/admin/' + endpoint, 'POST', data);
    el('admin-metadata-editor').hidden = true;
    adminPage(type);
    if (type === 'authors') await loadAdminAuthors();
    else if (type === 'genres') await loadAdminGenres();
    else await loadAdminPublishers();
    popup('Đã lưu thành công.');
  } catch (error) {
    notice(error.message, true);
    popup(error.message, true);
  }
}

el('metadata-save').addEventListener('click', (event) => {
  event.preventDefault();
  saveMetadata();
});
el('metadata-cancel').addEventListener('click', () => {
  el('admin-metadata-editor').hidden = true;
  adminPage(el('metadata-type').value);
});
el('metadata-back').addEventListener('click', () => {
  el('admin-metadata-editor').hidden = true;
  adminPage(el('metadata-type').value);
});

async function loadAdminReports() {
  let data;
  try { data = await api('/admin/overview'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('report-books').textContent = data.books;
  el('report-readers').textContent = data.readers;
  el('report-staff').textContent = data.staff;
  el('report-loans').textContent = data.openLoans;
  el('report-holds').textContent = data.activeHolds;

  const overdue = await api('/admin/reports/overdue');
  el('report-overdue-rows').replaceChildren(...overdue.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', 'PM' + row.maPhieu), text('td', row.tenTrenThe), text('td', row.ngayHenTra), text('td', row.soCuon));
    return tr;
  }));

  const top = await api('/admin/reports/top-books');
  el('report-top-rows').replaceChildren(...top.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maSach), text('td', row.tenSach), text('td', row.tenTG), text('td', row.luotMuon));
    return tr;
  }));

  const fines = await api('/admin/reports/fines');
  el('report-fine-rows').replaceChildren(...fines.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', 'PM' + row.maPhieu), text('td', row.tenTrenThe), text('td', row.tongPhat), text('td', row.daThanhToan), text('td', row.conLai));
    return tr;
  }));
}

async function loadAdminSettings() {
  let rows;
  try { rows = await api('/admin/config'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const list = el('settings-list');
  list.replaceChildren();
  for (const row of rows) {
    const wrap = document.createElement('div');
    const label = document.createElement('label');
    label.textContent = row.moTa || row.khoa;
    const input = document.createElement('input');
    input.value = row.giaTri;
    input.dataset.key = row.khoa;
    const save = button('Lưu', async () => {
      await api('/admin/config/' + row.khoa, 'PUT', { giaTri: input.value });
      popup('Đã lưu ' + row.khoa);
    });
    wrap.append(label, input, save);
    list.append(wrap);
  }
}

async function loadAdminCopies() {
  let rows;
  try { rows = await api('/admin/copies'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-copy-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maBanSao), text('td', row.maSach), text('td', row.viTri || ''), text('td', row.tinhTrang), text('td', row.trangThai));
    const actions = document.createElement('td');
    actions.append(button('Xóa', async () => {
      if (!confirm('Xóa bản sao này?')) return;
      await api('/admin/copies/' + row.maBanSao, 'DELETE');
      toast('Đã xóa bản sao.');
      await loadAdminCopies();
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-copies-empty').hidden = rows.length > 0;
}

async function loadAdminAudit() {
  let rows;
  try { rows = await api('/admin/audit?limit=100'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-audit-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.thoiGian), text('td', row.hoTen || row.tenDangNhap || ''), text('td', row.hanhDong), text('td', row.doiTuong), text('td', row.maDoiTuong || ''));
    return tr;
  }));
  el('admin-audit-empty').hidden = rows.length > 0;
}

async function loadAdminNews() {
  let rows;
  try { rows = await api('/admin/news'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-news-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maTin), text('td', row.tieuDe), text('td', row.loai), text('td', row.hienThi ? 'Hiện' : 'Ẩn'));
    const actions = document.createElement('td');
    actions.append(button('Sửa', () => {
      el('news-editor').hidden = false;
      el('news-title').value = row.tieuDe;
      el('news-type').value = row.loai;
      el('news-visible').value = row.hienThi ? '1' : '0';
      el('news-date').value = String(row.ngayDang).slice(0, 10);
      el('news-content').value = row.noiDung;
      el('news-form').dataset.id = row.maTin;
    }));
    actions.append(button('Xóa', async () => {
      if (!confirm('Xóa nội dung này?')) return;
      await api('/admin/news/' + row.maTin, 'DELETE');
      popup('Đã xóa.');
      await loadAdminNews();
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-news-empty').hidden = rows.length > 0;
}

async function loadAdminSuggestions() {
  let rows;
  try { rows = await api('/admin/suggestions'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-suggestion-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maDeXuat), text('td', row.tenSach), text('td', row.tenTG || ''), text('td', row.tenTrenThe), text('td', row.trangThai));
    const actions = document.createElement('td');
    actions.append(button('Đã mua', async () => { await api('/admin/suggestions/' + row.maDeXuat, 'PUT', { trangThai: 'DA_MUA' }); await loadAdminSuggestions(); popup('Đã cập nhật.'); }));
    actions.append(button('Từ chối', async () => { await api('/admin/suggestions/' + row.maDeXuat, 'PUT', { trangThai: 'TU_CHOI' }); await loadAdminSuggestions(); popup('Đã cập nhật.'); }));
    tr.append(actions);
    return tr;
  }));
  el('admin-suggestions-empty').hidden = rows.length > 0;
}

async function loadAdminReviews() {
  let rows;
  try { rows = await api('/admin/reviews'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('admin-review-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(
      text('td', row.maDanhGia),
      text('td', row.tenSach || ''),
      text('td', row.tenTrenThe || ''),
      text('td', row.diem),
      text('td', row.noiDung || ''),
      text('td', row.trangThai)
    );
    const actions = document.createElement('td');
    actions.append(button('Duyệt', async () => {
      await api('/admin/reviews/' + row.maDanhGia, 'PUT', { trangThai: 'DA_DUYET' });
      await loadAdminReviews();
      popup('Đã duyệt đánh giá.');
    }));
    actions.append(button('Từ chối', async () => {
      const reason = prompt('Lý do từ chối (tùy chọn):') || '';
      await api('/admin/reviews/' + row.maDanhGia, 'PUT', { trangThai: 'TU_CHOI', lyDoTuChoi: reason });
      await loadAdminReviews();
      popup('Đã từ chối đánh giá.');
    }));
    tr.append(actions);
    return tr;
  }));
  el('admin-reviews-empty').hidden = rows.length > 0;
}

async function refreshAdminMetrics() {
  let data;
  try { data = await api('/admin/overview'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('metric-books').textContent = data.books;
  el('metric-readers').textContent = data.readers;
  el('metric-staff').textContent = data.staff;
  el('metric-loans').textContent = data.openLoans;
}