import { api } from '../core/api.js';
import { badge, button, el, notice, text, popup } from '../core/dom.js';
import { date, labels, money } from '../core/format.js';
import { state } from '../state.js';

export function showReaderPage(page) {
  el('reader-home').hidden = page !== 'home';
  el('reader-loans').hidden = page !== 'loans';
  el('reader-holds').hidden = page !== 'holds';
  for (const control of document.querySelectorAll('#reader-nav [data-reader-view]')) {
    if (control.dataset.readerView === page) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
}

export async function openReaderView(page) {
  notice();
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('login').hidden = true;
  el('register').hidden = true;
  el('catalog-page').hidden = page !== 'catalog';
  el('book-detail-page').hidden = true;
  el('reader-portal').hidden = !['home', 'loans', 'holds'].includes(page);
  if (page === 'catalog') {
    state.catalogReturn = 'reader';
    await loadCatalog();
    return;
  }
  showReaderPage(page);
  if (page === 'home') await loadReaderHome();
  if (page === 'loans') await loadReaderLoans();
  if (page === 'holds') await loadReaderHolds();
}

export async function openPublicCatalog() {
  state.catalogReturn = state.signedInUser?.vaiTro === 'DOC_GIA' ? 'reader' : 'landing';
  el('landing').hidden = true;
  el('public-nav').hidden = !state.signedInUser;
  el('reader-nav').hidden = !state.signedInUser;
  el('login').hidden = true;
  el('register').hidden = true;
  el('admin').hidden = true;
  el('desk').hidden = true;
  el('staff').hidden = !state.signedInUser;
  el('reader-portal').hidden = true;
  el('book-detail-page').hidden = true;
  el('catalog-page').hidden = false;
  el('catalog-guest-actions').hidden = state.signedInUser?.vaiTro === 'DOC_GIA';
  await loadCatalog();
  el('catalog-query').focus();
}

export async function loadCatalog() {
  const categories = await api('/catalog/categories');
  const select = el('catalog-category');
  const selectedCategory = select.value;
  select.replaceChildren(text('option', 'Tất cả thể loại'));
  select.firstElementChild.value = '';
  for (const item of categories) {
    const option = text('option', item.tenTL);
    option.value = item.tenTL;
    select.append(option);
  }
  select.value = selectedCategory;
  const params = new URLSearchParams({ q: el('catalog-query').value, category: select.value });
  const books = await api('/catalog?' + params);
  el('catalog-count').textContent = `${books.length} đầu sách${books.length === 200 ? ' · đang hiển thị tối đa 200 kết quả' : ''}`;
  el('catalog-empty').hidden = books.length > 0;
  el('catalog-results').replaceChildren(...books.map(book => {
    const item = document.createElement('li');
    const copy = document.createElement('div');
    const title = button(book.tenSach, () => openBook(book.maSach));
    title.className = 'catalog-book-title';
    const meta = document.createElement('p');
    meta.className = 'catalog-book-meta';
    meta.append(text('span', book.maSach), text('span', book.tenTG), text('span', book.tenTL));
    copy.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'catalog-result-actions';
    const avail = document.createElement('span');
    avail.className = 'catalog-availability' + (Number(book.soLuongKhaDung) <= 0 ? ' out' : '');
    avail.append(text('strong', String(book.soLuongKhaDung)), text('span', 'có thể mượn'));
    const detail = button('Chi tiết', () => openBook(book.maSach));
    detail.className = 'secondary';
    actions.append(avail, detail);
    item.append(copy, actions);
    return item;
  }));
}

export async function openBook(code) {
  state.currentBookCode = code;
  const book = await api('/catalog/' + encodeURIComponent(code));
  el('catalog-page').hidden = true;
  el('book-detail-page').hidden = false;
  el('book-detail-title').textContent = book.tenSach;
  el('book-detail-category').textContent = book.tenTL;
  el('book-detail-author').textContent = book.tenTG;
  const metadata = [
    ['Mã sách', book.maSach],
    ['Nhà xuất bản', book.tenNXB || 'Chưa cập nhật'],
    ['Năm xuất bản', book.namXuatBan || 'Chưa cập nhật'],
    ['Vị trí kệ', book.viTriKe || 'Liên hệ thủ thư']
  ];
  el('book-detail-meta').replaceChildren(...metadata.map(([name, value]) => {
    const pair = document.createElement('div');
    pair.append(text('dt', name), text('dd', String(value)));
    return pair;
  }));
  const available = Number(book.soLuongKhaDung);
  el('book-detail-stock').textContent = available > 0
    ? `Có thể mượn ngay · ${available} bản`
    : 'Hiện chưa có bản có thể mượn · bạn vẫn có thể vào hàng chờ';
  el('book-detail-stock').classList.toggle('out', available <= 0);
  el('request-hold').disabled = !!state.signedInUser && state.signedInUser.vaiTro !== 'DOC_GIA';
  el('request-hold').textContent = state.signedInUser?.vaiTro === 'DOC_GIA'
    ? 'Gửi yêu cầu giữ sách'
    : 'Đăng nhập để giữ sách';
}

export async function requestCurrentHold() {
  if (state.signedInUser?.vaiTro !== 'DOC_GIA') {
    state.showLogin();
    return;
  }
  const result = await api('/reader/holds', 'POST', { maSach: state.currentBookCode });
  await openReaderView('holds');
  notice(result.trangThai === 'SAN_SANG'
    ? 'Sách đã sẵn sàng nhận tại thư viện.'
    : 'Đã thêm vào hàng chờ giữ sách.');
  popup(result.trangThai === 'SAN_SANG'
    ? 'Sách đã sẵn sàng nhận tại thư viện.'
    : 'Đã thêm vào hàng chờ giữ sách.');
}

export async function loadReaderHome() {
  const [me, loans, holds] = await Promise.all([
    api('/reader/me'),
    api('/reader/loans'),
    api('/reader/holds')
  ]);
  el('reader-welcome').textContent = `Xin chào ${me.tenTrenThe}. Theo dõi thẻ, phiếu mượn và yêu cầu giữ sách của bạn tại đây.`;
  el('reader-card-code').textContent = me.maDG;
  el('reader-card-status').textContent = labels[me.trangThaiThe] || me.trangThaiThe;
  const avatar = el('reader-avatar');
  if (me.anhDaiDien) {
    avatar.src = me.anhDaiDien;
    avatar.hidden = false;
  } else {
    avatar.hidden = true;
  }
  el('reader-card-help').textContent = me.trangThaiThe === 'HOAT_DONG'
    ? 'Thẻ đang hoạt động. Bạn có thể gửi yêu cầu giữ sách và nhận sách tại quầy.'
    : 'Thẻ đang khóa. Vui lòng liên hệ thủ thư để được hỗ trợ.';
  el('reader-open-loans').textContent = loans.filter(row => row.trangThai !== 'DA_TRA').length;
  el('reader-open-holds').textContent = holds.filter(row => ['CHO_SACH', 'SAN_SANG'].includes(row.trangThai)).length;
}

export async function loadReaderLoans() {
  const loans = await api('/reader/loans');
  el('reader-loans-empty').hidden = loans.length > 0;
  el('reader-loan-list').replaceChildren(...loans.map(loan => {
    const card = document.createElement('article');
    card.className = 'reader-loan';
    const head = document.createElement('div');
    head.className = 'reader-loan-head';
    head.append(text('h2', 'Phiếu PM' + loan.maPhieu), badge(loan.trangThai));
    const meta = document.createElement('div');
    meta.className = 'reader-loan-meta';
    meta.append(
      text('span', 'Ngày mượn ' + date(loan.ngayMuon)),
      text('span', 'Hạn trả ' + date(loan.ngayHenTra)),
      text('span', loan.daTra + '/' + loan.soCuon + ' cuốn đã trả')
    );
    const items = document.createElement('ul');
    items.className = 'reader-loan-books';
    items.replaceChildren(...loan.items.map(book => {
      const item = document.createElement('li');
      item.append(
        text('span', book.tenSach + ' · ' + book.maSach),
        text('small', book.ngayTra
          ? 'Đã trả ' + date(book.ngayTra)
          : `Còn mượn · ${book.soNgayTre} ngày trễ`)
      );
      return item;
    }));
    card.append(head, meta, items);
    if (loan.tongPhatThucTe || loan.tongPhatTamTinh) {
      const fine = text('p', `Phạt đã ghi nhận: ${money(loan.tongPhatThucTe)} · Tạm tính: ${money(loan.tongPhatTamTinh)}`);
      fine.className = 'reader-fine';
      card.append(fine);
    }
    return card;
  }));
}

export async function loadReaderHolds() {
  const holds = await api('/reader/holds');
  const active = holds.filter(row => ['CHO_SACH', 'SAN_SANG'].includes(row.trangThai));
  el('reader-holds-empty').hidden = holds.length > 0;
  el('reader-hold-list').replaceChildren(...holds.map(hold => {
    const card = document.createElement('article');
    card.className = 'reader-hold';
    const head = document.createElement('div');
    head.className = 'reader-hold-head';
    const copy = document.createElement('div');
    copy.className = 'reader-hold-copy';
    copy.append(text('strong', hold.tenSach), text('small', hold.maSach + ' · ' + hold.tenTG));
    head.append(copy, badge(hold.trangThai));
    const meta = document.createElement('p');
    meta.className = 'reader-hold-meta';
    const position = hold.viTriCho ? ` · Vị trí chờ ${hold.viTriCho}` : '';
    meta.textContent = `Gửi yêu cầu ${date(String(hold.ngayYeuCau).slice(0, 10))}${hold.maPhieu ? ' · Phiếu PM' + hold.maPhieu : ''}${position}`;
    card.append(head, meta);
    if (['CHO_SACH', 'SAN_SANG'].includes(hold.trangThai)) {
      const actions = document.createElement('div');
      actions.className = 'reader-hold-actions';
      actions.append(button('Hủy yêu cầu', async () => {
        await api('/reader/holds/' + hold.maYeuCauGiu, 'DELETE');
        notice('Đã hủy yêu cầu giữ sách.');
        popup('Đã hủy yêu cầu giữ sách.');
        await loadReaderHolds();
      }));
      card.append(actions);
    }
    return card;
  }));
  el('reader-open-holds').textContent = active.length;
}

const editProfile = el('reader-edit-profile');
const profileForm = el('reader-profile-form');
if (editProfile) {
  editProfile.addEventListener('click', async () => {
    const me = await api('/reader/me');
    el('reader-profile-name').value = me.tenTrenThe || '';
    el('reader-profile-avatar').value = me.anhDaiDien || '';
    profileForm.hidden = false;
    editProfile.hidden = true;
  });
}
if (profileForm) {
  profileForm.addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(profileForm));
    const updated = await api('/reader/me', 'PUT', data);
    notice('Đã cập nhật hồ sơ.');
    popup('Đã cập nhật hồ sơ.');
    profileForm.hidden = true;
    editProfile.hidden = false;
    await loadReaderHome();
  });
  el('reader-profile-cancel').addEventListener('click', () => {
    profileForm.hidden = true;
    editProfile.hidden = false;
  });
}

export async function loadReaderNotifications() {
  const [loans, holds] = await Promise.all([api('/reader/loans'), api('/reader/holds')]);
  const items = [];
  for (const loan of loans) {
    if (loan.trangThai !== 'DA_TRA') {
      items.push('Phiếu PM' + loan.maPhieu + ' · hạn ' + date(String(loan.ngayHenTra).slice(0,10)));
    }
  }
  for (const hold of holds) {
    if (hold.trangThai === 'SAN_SANG') {
      items.push('Sách "' + hold.tenSach + '" đã sẵn sàng nhận');
    }
  }
  el('reader-notification-list').replaceChildren(...items.map(t => {
    const p = document.createElement('p');
    p.className = 'reader-notification';
    p.textContent = t;
    return p;
  }));
  el('reader-notifications-empty').hidden = items.length > 0;
}
