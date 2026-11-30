import { api } from '../core/api.js';
import { badge, button, el, notice, text, popup } from '../core/dom.js';
import { date, labels, money } from '../core/format.js';
import { state } from '../state.js';

export function showReaderPage(page) {
  const pages = ['home','loans','history','holds','favorites','reviews','suggest','fines','notifications','loan-detail'];
  for (const p of pages) {
    const n = document.getElementById('reader-' + p);
    if (n) n.hidden = p !== page;
  }
  for (const control of document.querySelectorAll('#reader-nav [data-reader-view]')) {
    if (control.dataset.readerView === page) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  }
}

export async function openReaderView(page) {
  notice();
  const err = document.getElementById('error-page'); if (err) err.hidden = true;
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('login').hidden = true;
  el('register').hidden = true;
  el('catalog-page').hidden = page !== 'catalog';
  el('book-detail-page').hidden = true;
  const readerPages = ['home','loans','history','holds','favorites','reviews','suggest','fines','notifications','loan-detail'];
  if (page === 'catalog') {
    state.catalogReturn = 'reader';
    el('reader-portal').hidden = true;
    await loadCatalog();
    return;
  }
  if (!readerPages.includes(page)) {
    document.dispatchEvent(new CustomEvent('app:error', { detail: { status: 404, message: 'Trang không tồn tại.' } }));
    return;
  }
  el('reader-portal').hidden = false;
  showReaderPage(page);
  if (page === 'home') await loadReaderHome();
  if (page === 'loans') await loadReaderLoans();
  if (page === 'history') await loadReaderLoanHistory();
  if (page === 'holds') await loadReaderHolds();
  if (page === 'favorites') await loadReaderFavorites();
  if (page === 'reviews') await loadReaderReviews();
  if (page === 'suggest') await loadReaderSuggestions();
  if (page === 'fines') await loadReaderFines();
  if (page === 'notifications') await loadReaderNotifications();
  if (page === 'loan-detail' && state.currentLoanId) await loadReaderLoanDetail(state.currentLoanId);
}

export async function openPublicCatalog() {
  state.catalogReturn = state.signedInUser?.vaiTro === 'DOC_GIA' ? 'reader' : 'landing';
  const err = document.getElementById('error-page'); if (err) err.hidden = true;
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
  for (const [id, key] of [['catalog-author', 'author'], ['catalog-publisher', 'publisher'], ['catalog-year', 'year'], ['catalog-status', 'status']]) {
    const value = el(id)?.value?.trim();
    if (value) params.set(key, value);
  }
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
  let book;
  try {
    book = await api('/catalog/' + encodeURIComponent(code));
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) {
      document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } }));
      return;
    }
    throw e;
  }
  el('catalog-page').hidden = true;
  el('book-detail-page').hidden = false;
  el('book-detail-title').textContent = book.tenSach;
  el('book-detail-category').textContent = book.tenTL;
  el('book-detail-author').textContent = book.tenTG;
  const cover = el('book-detail-cover');
  if (book.anhBia) { cover.src = book.anhBia; cover.hidden = false; } else cover.hidden = true;
  el('book-detail-description').textContent = book.moTa || 'Chưa có mô tả.';
  const metadata = [
    ['Mã sách', book.maSach],
    ['ISBN', book.isbn || 'Chưa cập nhật'],
    ['Nhà xuất bản', book.tenNXB || 'Chưa cập nhật'],
    ['Năm xuất bản', book.namXuatBan || 'Chưa cập nhật'],
    ['Vị trí kệ', book.viTriKe || 'Liên hệ thủ thư'],
    ['Có thể mượn', book.soLuongKhaDung + ' bản']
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

  // favorite
  let favBtn = el('favorite-book');
  if (!favBtn) {
    favBtn = button('Yêu thích', async () => {
      if (state.signedInUser?.vaiTro !== 'DOC_GIA') { state.showLogin(); return; }
      if (favBtn.textContent === 'Đã yêu thích') {
        await api('/reader/favorites/' + encodeURIComponent(state.currentBookCode), 'DELETE');
        favBtn.textContent = 'Yêu thích';
        popup('Đã bỏ yêu thích.');
      } else {
        await api('/reader/favorites', 'POST', { maSach: state.currentBookCode });
        favBtn.textContent = 'Đã yêu thích';
        popup('Đã thêm yêu thích.');
      }
    });
    favBtn.id = 'favorite-book';
    el('book-detail-copy').append(favBtn);
  }
  if (state.signedInUser?.vaiTro === 'DOC_GIA') {
    try {
      const favs = await api('/reader/favorites');
      favBtn.textContent = favs.some(f => f.maSach === state.currentBookCode) ? 'Đã yêu thích' : 'Yêu thích';
      favBtn.hidden = false;
    } catch { favBtn.hidden = true; }
  } else {
    favBtn.hidden = true;
  }

  // reviews
  const reviews = await api('/reviews?maSach=' + encodeURIComponent(state.currentBookCode));
  let reviewSection = el('book-reviews');
  if (!reviewSection) {
    reviewSection = document.createElement('section');
    reviewSection.id = 'book-reviews';
    reviewSection.className = 'panel';
    el('book-detail-copy').append(reviewSection);
  }
  reviewSection.replaceChildren();
  const title = document.createElement('h2');
  title.textContent = 'Đánh giá';
  reviewSection.append(title);
  if (state.signedInUser?.vaiTro === 'DOC_GIA') {
    const form = document.createElement('form');
    form.className = 'admin-form-grid';
    const rating = document.createElement('select');
    rating.name = 'diem';
    for (let i = 1; i <= 5; i++) {
      const opt = document.createElement('option');
      opt.value = i;
      opt.textContent = i + ' sao';
      rating.append(opt);
    }
    const content = document.createElement('textarea');
    content.name = 'noiDung';
    content.rows = 3;
    const submit = button('Gửi đánh giá', async () => {
      await api('/reader/reviews', 'POST', { maSach: state.currentBookCode, diem: Number(rating.value), noiDung: content.value });
      popup('Đã gửi đánh giá.');
      await openBook(state.currentBookCode);
    });
    form.append(rating, content, submit);
    reviewSection.append(form);
  }
  for (const r of reviews) {
    const item = document.createElement('article');
    item.append(text('strong', r.tenTrenThe + ' · ' + r.diem + ' sao'), text('p', r.noiDung || ''));
    reviewSection.append(item);
  }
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
  let me, loans, holds;
  try {
    [me, loans, holds] = await Promise.all([
      api('/reader/me'),
      api('/reader/loans'),
      api('/reader/holds')
    ]);
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) { document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } })); return; }
    throw e;
  }
  el('reader-welcome').textContent = `Xin chào ${me.tenTrenThe}. Theo dõi thẻ, phiếu mượn và yêu cầu giữ sách của bạn tại đây.`;
  el('reader-card-code').textContent = me.maDG;
  el('reader-card-status').textContent = labels[me.trangThaiThe] || me.trangThaiThe;
  if (el('reader-card-email')) el('reader-card-email').textContent = me.email || '—';
  if (el('reader-card-username')) el('reader-card-username').textContent = me.tenDangNhap || '—';
  const avatar = el('reader-avatar');
  if (me.anhDaiDien) {
    avatar.src = me.anhDaiDien;
    avatar.hidden = false;
  } else {
    avatar.hidden = true;
  }
  el('reader-card-help').textContent = me.trangThaiThe === 'HOAT_DONG'
    ? 'Thẻ đang hoạt động. Bạn có thể gửi yêu cầu giữ sách và nhận sách tại quầy.'
    : ('Thẻ đang khóa.' + (me.lyDoKhoa ? ' Lý do: ' + me.lyDoKhoa : ' Vui lòng liên hệ thủ thư để được hỗ trợ.'));
  el('reader-open-loans').textContent = loans.filter(row => row.trangThai !== 'DA_TRA').length;
  el('reader-open-holds').textContent = holds.filter(row => ['CHO_SACH', 'SAN_SANG'].includes(row.trangThai)).length;
}

export async function loadReaderLoans() {
  let loans;
  try { loans = await api('/reader/loans'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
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
    const actions = document.createElement('div');
    actions.className = 'reader-loan-actions';
    actions.append(button('Xem chi tiết', async () => { state.currentLoanId = loan.maPhieu; await openReaderView('loan-detail'); }));
    if (loan.trangThaiPhieu === 'CHO_DUYET') {
      actions.append(button('Hủy phiếu', async () => {
        await api('/reader/loans/' + loan.maPhieu + '/cancel', 'POST');
        popup('Đã hủy phiếu PM' + loan.maPhieu);
        await loadReaderLoans();
      }));
    }
    if (loan.trangThaiPhieu === 'DANG_MUON') {
      actions.append(button('Gia hạn', async () => {
        const result = await api('/reader/loans/' + loan.maPhieu + '/renew', 'POST');
        popup('Đã gia hạn đến ' + date(String(result.ngayHenTra).slice(0, 10)));
        await loadReaderLoans();
      }));
    }
    if (loan.trangThaiPhieu === 'DANG_MUON' || loan.trangThaiPhieu === 'QUA_HAN') {
      actions.append(button('Báo mất/hỏng', async () => {
        const maSach = prompt('Mã sách báo mất/hỏng:');
        if (!maSach) return;
        const loai = prompt('Loại (MAT/HONG):', 'MAT') || 'MAT';
        const moTa = prompt('Mô tả:') || '';
        await api('/reader/loans/' + loan.maPhieu + '/report-lost', 'POST', { maSach, loai, moTa });
        popup('Đã gửi báo cáo mất/hỏng.');
        await loadReaderLoans();
      }));
    }
    if (actions.childElementCount) card.append(actions);
    return card;
  }));
}

export async function loadReaderLoanHistory() {
  let loans;
  try { loans = await api('/reader/loans'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const history = loans.filter(loan => loan.trangThai === 'DA_TRA' || ['TU_CHOI','DA_HUY','MAT_SACH'].includes(loan.trangThaiPhieu));
  const list = el('reader-history-list');
  const empty = el('reader-history-empty');
  if (!list) return;
  list.replaceChildren(...history.map(loan => {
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
      item.append(text('span', book.tenSach + ' · ' + book.maSach), text('small', book.ngayTra ? 'Đã trả ' + date(book.ngayTra) : 'Chưa trả'));
      return item;
    }));
    card.append(head, meta, items);
    if (loan.tongPhatThucTe) {
      const fine = text('p', `Phạt đã ghi nhận: ${money(loan.tongPhatThucTe)}`);
      fine.className = 'reader-fine';
      card.append(fine);
    }
    if (loan.lyDoTuChoi) {
      const reason = document.createElement('p');
      reason.className = 'notice danger';
      reason.textContent = 'Lý do từ chối: ' + loan.lyDoTuChoi;
      card.append(reason);
    }
    return card;
  }));
  if (empty) empty.hidden = history.length > 0;
}

export async function loadReaderHolds() {
  let holds;
  try { holds = await api('/reader/holds'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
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
    const expiry = hold.hanNhanSach ? ` · Nhận trước ${date(String(hold.hanNhanSach).slice(0, 10))}` : '';
    meta.textContent = `Gửi yêu cầu ${date(String(hold.ngayYeuCau).slice(0, 10))}${hold.maPhieu ? ' · Phiếu PM' + hold.maPhieu : ''}${position}${expiry}`;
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

const NOTIF_LABELS = { SAP_DEN_HAN: 'Sắp đến hạn', QUA_HAN: 'Quá hạn', GIU_SACH_SAN_SANG: 'Giữ sách sẵn sàng', GIU_SACH_HET_HAN: 'Giữ sách hết hạn', PHIEU_DA_DUYET: 'Phiếu đã duyệt', PHIEU_TU_CHOI: 'Phiếu bị từ chối' };
const SUGGEST_LABELS = { CHO_DUYET: 'Chờ duyệt', DA_DUYET: 'Đã duyệt', TU_CHOI: 'Từ chối' };

export async function loadReaderNotifications() {
  let rows;
  try { rows = await api('/reader/notifications'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const list = el('reader-notification-list');
  list.replaceChildren();
  const markAll = button('Đánh dấu tất cả đã đọc', async () => {
    await api('/reader/notifications/read', 'POST', { all: true, items: rows.map(r => ({ loai: r.loai, maPhieu: r.maPhieu || null, maThamChieu: r.maThamChieu || null })) });
    await loadReaderNotifications();
  });
  markAll.className = 'quiet';
  const toolbar = document.createElement('div');
  toolbar.className = 'reader-loan-head';
  toolbar.append(markAll);
  list.append(toolbar);
  for (const row of rows) {
    const card = document.createElement('article');
    card.className = 'reader-loan' + (row.daDoc ? ' read' : '');
    const head = document.createElement('div');
    head.className = 'reader-loan-head';
    head.append(text('strong', NOTIF_LABELS[row.loai] || row.loai || 'Thông báo'));
    if (row.maPhieu) {
      const btn = button('Xem phiếu PM' + row.maPhieu, async () => { state.currentLoanId = String(row.maPhieu); await openReaderView('loan-detail'); });
      btn.className = 'quiet';
      head.append(btn);
    }
    if (!row.daDoc) {
      const mk = button('Đánh dấu đã đọc', async () => {
        await api('/reader/notifications/read', 'POST', { items: [{ loai: row.loai, maPhieu: row.maPhieu || null, maThamChieu: row.maThamChieu || null }] });
        await loadReaderNotifications();
      });
      mk.className = 'quiet';
      head.append(mk);
    } else {
      head.append(text('small', 'Đã đọc'));
    }
    card.append(head, text('p', row.noiDung || row.message || ''));
    list.append(card);
  }
  el('reader-notifications-empty').hidden = rows.length > 0;
}

export async function loadReaderSuggestions() {
  let rows;
  try { rows = await api('/reader/suggestions'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const list = document.getElementById('reader-suggestion-list');
  const empty = document.getElementById('reader-suggestions-empty');
  if (!list) return;
  list.replaceChildren(...rows.map(row => {
    const card = document.createElement('article');
    card.className = 'reader-loan';
    card.append(
      text('h2', row.tenSach || 'Đề xuất'),
      text('p', [row.tenTG ? 'Tác giả: ' + row.tenTG : null, 'Trạng thái: ' + (SUGGEST_LABELS[row.trangThai] || row.trangThai || ''), row.ngayDeXuat ? 'Ngày: ' + date(String(row.ngayDeXuat).slice(0,10)) : null].filter(Boolean).join(' · ')),
      row.lyDo ? text('p', 'Lý do: ' + row.lyDo) : document.createTextNode('')
    );
    return card;
  }));
  if (empty) empty.hidden = rows.length > 0;
}

export async function loadReaderFines() {
  let rows;
  try { rows = await api('/reader/fines'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('reader-fines-empty').hidden = rows.length > 0;
  el('reader-fine-list').replaceChildren(...rows.map(row => {
    const card = document.createElement('article');
    card.className = 'reader-loan';
    card.append(
      text('h2', 'Phiếu PM' + row.maPhieu),
      text('p', `Tổng phạt: ${money(row.tongPhat)} · Đã trả: ${money(row.daThanhToan)} · Còn lại: ${money(row.conLai)}`)
    );
    return card;
  }));
}

export async function loadReaderFavorites() {
  const rows = await api('/reader/favorites');
  el('reader-favorites-empty').hidden = rows.length > 0;
  el('reader-favorite-list').replaceChildren(...rows.map(row => {
    const card = document.createElement('article');
    card.className = 'reader-loan';
    card.append(text('h2', row.tenSach), text('p', row.tenTG + ' · ' + date(String(row.ngayThem).slice(0,10))));
    return card;
  }));
}

export async function loadReaderReviews() {
  let rows;
  try { rows = await api('/reader/reviews'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const list = el('reader-review-list');
  const empty = el('reader-reviews-empty');
  if (!list) return;
  list.replaceChildren();
  for (const r of rows) {
    const card = document.createElement('article');
    card.className = 'reader-loan';
    const head = document.createElement('div');
    head.className = 'reader-loan-head';
    head.append(text('h2', r.tenSach || ('Sách ' + r.maSach)), text('small', r.maDanhGia + ' · ' + (r.trangThai || '')));
    card.append(head);
    const meta = document.createElement('p');
    meta.textContent = `${r.diem} sao · ${date(String(r.ngayDanhGia).slice(0,10))}${r.lyDoTuChoi ? ' · Lý do từ chối: ' + r.lyDoTuChoi : ''}`;
    card.append(meta);
    if (r.noiDung) card.append(text('p', r.noiDung));
    const actions = document.createElement('div');
    actions.className = 'reader-loan-actions';
    actions.append(button('Sửa', async () => {
      const diem = prompt('Điểm (1-5):', r.diem);
      if (diem === null) return;
      const noiDung = prompt('Nội dung:', r.noiDung || '') ?? r.noiDung;
      await api('/reader/reviews/' + r.maDanhGia, 'PUT', { diem: Number(diem), noiDung });
      popup('Đã cập nhật đánh giá.');
      await loadReaderReviews();
    }));
    actions.append(button('Xoá', async () => {
      if (!confirm('Xoá đánh giá này?')) return;
      await api('/reader/reviews/' + r.maDanhGia, 'DELETE');
      popup('Đã xoá đánh giá.');
      await loadReaderReviews();
    }));
    card.append(actions);
    list.append(card);
  }
  if (empty) empty.hidden = rows.length > 0;
}

const suggestForm = el('suggest-form');
if (suggestForm) {
  suggestForm.addEventListener('submit', async event => {
    event.preventDefault();
    await api('/reader/suggest-purchase', 'POST', {
      tenSach: el('suggest-title').value.trim(),
      tenTG: el('suggest-author').value.trim() || null,
      lyDo: el('suggest-reason').value.trim() || null
    });
    popup('Đã gửi đề xuất mua sách.');
    suggestForm.reset();
    await loadReaderSuggestions();
  });
}

export async function loadReaderLoanDetail(id) {
  let loan;
  try {
    loan = await api('/reader/loans/' + encodeURIComponent(id));
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) {
      document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } }));
      return;
    }
    throw e;
  }
  const body = el('reader-loan-detail-body');
  body.replaceChildren();
  const card = document.createElement('article');
  card.className = 'reader-loan';
  const head = document.createElement('div');
  head.className = 'reader-loan-head';
  head.append(text('h2', 'Phiếu PM' + loan.maPhieu), badge(loan.trangThai || loan.trangThaiPhieu));
  const meta = document.createElement('div');
  meta.className = 'reader-loan-meta';
  meta.append(text('span', 'Ngày mượn ' + date(loan.ngayMuon)), text('span', 'Hạn trả ' + date(loan.ngayHenTra)));
  if (loan.ngayHenNhan) meta.append(text('span', 'Hẹn nhận ' + date(loan.ngayHenNhan)));
  const terminal = ['TU_CHOI','DA_HUY','CHO_DUYET','DA_DUYET'].includes(loan.trangThai || loan.trangThaiPhieu);
  const stateText = terminal ? (loan.trangThai === 'TU_CHOI' || loan.trangThaiPhieu === 'TU_CHOI' ? 'Bị từ chối' : loan.trangThai === 'DA_HUY' || loan.trangThaiPhieu === 'DA_HUY' ? 'Đã hủy' : loan.trangThai === 'CHO_DUYET' || loan.trangThaiPhieu === 'CHO_DUYET' ? 'Chờ duyệt' : 'Đã duyệt') : (loan.daTra ? 'Đã trả' : 'Chưa trả hết');
  meta.append(text('span', stateText + ' · ' + (loan.soCuon||0) + ' cuốn'));
  const items = document.createElement('ul');
  items.className = 'reader-loan-books';
  for (const item of (loan.items || [])) {
    const li = document.createElement('li');
    li.append(text('span', item.tenSach + ' · ' + item.maSach), text('small', item.ngayTra ? 'Đã trả ' + date(item.ngayTra) : (item.soNgayTre||0) + ' ngày trễ · phạt ' + money(item.tienPhat || 0)));
    items.append(li);
  }
  card.append(head, meta);
  if (loan.lyDoTuChoi) {
    const reason = document.createElement('p');
    reason.className = 'notice danger';
    reason.textContent = 'Lý do từ chối: ' + loan.lyDoTuChoi;
    card.append(reason);
  }
  card.append(items);
  body.append(card);
  const back = document.getElementById('reader-loan-back');
  if (back && !back.dataset.bound) { back.dataset.bound='1'; back.addEventListener('click', () => openReaderView('loans')); }
}
