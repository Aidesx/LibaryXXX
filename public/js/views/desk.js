import { api } from '../core/api.js';
import { badge, button, el, notice, text, popup } from '../core/dom.js';
import { date, labels, money } from '../core/format.js';
import { state } from '../state.js';

function show(view) {
  for (const name of ['ledger', 'create', 'detail', 'hold-queue', 'approval-queue', 'fines', 'dashboard', 'stock-check', 'reader-lookup']) el(name).hidden = name !== view;
  for (const [id, active] of [
    ['nav-loans', view === 'ledger' || view === 'detail'],
    ['nav-create', view === 'create'],
    ['nav-holds', view === 'hold-queue'],
    ['nav-reader-lookup', view === 'reader-lookup']
  ]) {
    if (active) el(id).setAttribute('aria-current', 'page');
    else el(id).removeAttribute('aria-current');
  }
}

export async function loadDashboard() {
  notice();
  show('dashboard');
  let loans;
  try { loans = await api('/loans'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  const today = new Date().toISOString().slice(0, 10);
  const pending = loans.filter(l => l.trangThaiPhieu === 'CHO_DUYET');
  const due = loans.filter(l => l.trangThaiPhieu === 'DANG_MUON' && l.ngayHenTra === today);
  const overdue = loans.filter(l => l.trangThaiPhieu === 'DANG_MUON' && l.ngayHenTra < today);
  el('dash-pending').textContent = pending.length;
  el('dash-due').textContent = due.length;
  el('dash-overdue').textContent = overdue.length;
  el('dash-pending-rows').replaceChildren(...pending.map(loan => {
    const row = document.createElement('tr');
    row.append(text('td', 'PM' + loan.maPhieu), text('td', loan.tenTrenThe), text('td', loan.trangThaiPhieu));
    const actions = document.createElement('td');
    actions.append(button('Duyệt', async () => { await api('/loans/' + loan.maPhieu + '/approve', 'POST', {}); popup('Đã duyệt'); await loadDashboard(); }));
    row.append(actions);
    return row;
  }));
}

export async function ledger() {
  notice();
  show('ledger');
  const query = new URLSearchParams({ q: el('query').value, status: el('status').value });
  let rows;
  try { rows = await api('/loans?' + query); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('empty').hidden = rows.length > 0;
  el('loan-table-region').hidden = rows.length === 0;
  el('loan-rows').replaceChildren(...rows.map(loan => {
    const row = document.createElement('tr');
    for (const [label, value] of [
      ['Mã', 'PM' + loan.maPhieu],
      ['Độc giả', loan.tenTrenThe],
      ['Hạn', date(loan.ngayHenTra)],
      ['Đã trả', loan.daTra + '/' + loan.soCuon]
    ]) {
      const cell = text('td', value);
      cell.dataset.label = label;
      cell.setAttribute('aria-label', label + ': ' + value);
      if (label === 'Độc giả') cell.append(text('small', loan.maDG));
      row.append(cell);
    }
    const status = document.createElement('td');
    const open = document.createElement('td');
    status.dataset.label = 'Trạng thái';
    status.setAttribute('aria-label', 'Trạng thái: ' + labels[loan.trangThai]);
    open.dataset.label = 'Thao tác';
    status.append(badge(loan.trangThai));
    open.append(button('Xem phiếu', () => openLoan(loan.maPhieu)));
    row.append(status, open);
    return row;
  }));
}

export async function startLoan(readerCode = '') {
  notice();
  show('create');
  state.card = null;
  state.cardVersion++;
  state.selected.clear();
  state.requestId = crypto.randomUUID();
  el('card-form').reset();
  el('book-form').reset();
  el('card-result').replaceChildren();
  renderBasket();
  state.rules = await api('/rules');
  el('due').textContent = 'Hạn trả dự kiến · ' + date(state.rules.ngayHenTra);
  await searchBooks();
  if (readerCode) {
    el('card-code').value = readerCode;
    await verifyReaderCard();
  } else {
    el('card-code').focus();
  }
}

export function renderBasket() {
  const rows = [...state.selected.values()].map(book => {
    const item = document.createElement('li');
    item.append(
      text('strong', book.tenSach),
      button('Bỏ', async () => {
        state.selected.delete(book.maSach);
        state.requestId = crypto.randomUUID();
        renderBasket();
        await searchBooks();
      })
    );
    return item;
  });
  el('basket').replaceChildren(...(rows.length ? rows : [text('li', 'Chưa chọn sách.')]));
  el('confirm-loan').disabled = !state.selected.size || state.card?.trangThaiThe !== 'HOAT_DONG';
}

export async function searchBooks() {
  const version = ++state.bookVersion;
  const books = await api('/books?q=' + encodeURIComponent(el('book-query').value));
  if (version !== state.bookVersion) return;
  const rows = books.map(book => {
    const item = document.createElement('li');
    const copy = document.createElement('div');
    copy.append(
      text('strong', book.tenSach),
      text('small', book.maSach + ' · ' + book.tenTG + ' · Còn ' + book.soLuongCon)
    );
    const chosen = state.selected.has(book.maSach);
    const add = button(chosen ? 'Đã chọn' : book.soLuongCon ? 'Thêm' : 'Đã hết', () => {
      state.selected.set(book.maSach, book);
      state.requestId = crypto.randomUUID();
      renderBasket();
      add.textContent = 'Đã chọn';
      add.disabled = true;
    });
    add.disabled = chosen || !book.soLuongCon;
    item.append(copy, add);
    return item;
  });
  el('book-list').replaceChildren(...(rows.length ? rows : [text('li', 'Không tìm thấy sách.')]));
}

export function displayReceipt(data) {
  state.receipt = data;
  show('detail');
  el('receipt-title').textContent = 'Phiếu PM' + data.maPhieu;
  el('receipt-owner').textContent = data.tenTrenThe + ' · ' + data.maDG;
  el('receipt-state').replaceChildren(badge(data.trangThai));
  el('receipt-meta').replaceChildren(...[
    ['Ngày mượn', date(data.ngayMuon)],
    ['Hạn trả', date(data.ngayHenTra)],
    ['Đã trả', data.daTra + '/' + data.soCuon],
    ['Phạt đã ghi nhận', money(data.tongPhat)],
    ['Thủ thư lập', data.nguoiLap]
  ].map(([name, value]) => {
    const pair = document.createElement('div');
    pair.append(text('dt', name), text('dd', value));
    return pair;
  }));
  el('return-list').replaceChildren(...data.items.map(book => {
    const row = document.createElement('li');
    const label = document.createElement('label');
    const copy = document.createElement('span');
    const info = book.ngayTra
      ? 'Trả ' + date(book.ngayTra) + ' · ' + book.nguoiNhan + ' · Phạt ' + money(book.tienPhat)
      : 'Chưa trả · Trễ ' + book.soNgayTre + ' ngày · Tạm tính ' + money(book.tienPhat);
    copy.append(text('strong', book.tenSach), text('small', book.maSach + ' · ' + info));
    if (!book.ngayTra) {
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.value = book.maSach;
      check.addEventListener('change', syncReturnButton);
      label.append(check);
    }
    label.append(copy);
    row.append(label);
    return row;
  }));
  syncReturnButton();
  const reportBtn = button('Báo mất/hỏng', async () => {
    const maSach = prompt('Mã sách báo mất/hỏng:');
    if (!maSach) return;
    const loai = prompt('Loại (MAT/HONG):', 'MAT') || 'MAT';
    const moTa = prompt('Mô tả:') || '';
    const tienDenBu = prompt('Tiền đền bù:', '0') || '0';
    await api('/loans/' + state.receipt.maPhieu + '/report-lost', 'POST', { maSach, loai, moTa, tienDenBu: Number(tienDenBu) });
    popup('Đã báo mất/hỏng.');
    await openLoan(state.receipt.maPhieu);
  });
  reportBtn.className = 'danger';
  const actions = el('prepare-return').parentElement;
  // remove previous report button
  actions.querySelectorAll('.danger').forEach(n => n.remove());
  actions.append(reportBtn);
}


export function picked() {
  return [...el('return-list').querySelectorAll('input:checked')].map(box => box.value);
}

function syncReturnButton() {
  const count = picked().length;
  el('prepare-return').hidden = state.receipt.trangThai === 'DA_TRA';
  el('prepare-return').disabled = !count;
  el('prepare-return').textContent = count ? 'Ghi nhận trả ' + count + ' cuốn' : 'Ghi nhận trả';
}

export async function openLoan(id) {
  notice();
  let loan;
  try {
    loan = await api('/loans/' + id);
  } catch (e) {
    if (e?.status === 403 || e?.status === 404 || e?.status >= 500) {
      document.dispatchEvent(new CustomEvent('app:error', { detail: { status: e.status, message: e.message } }));
      return;
    }
    throw e;
  }
  displayReceipt(loan);
}

export async function loadHoldQueue() {
  notice();
  show('hold-queue');
  let rows;
  try { rows = await api('/holds'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('hold-queue-empty').hidden = rows.length > 0;
  el('hold-queue-rows').replaceChildren(...rows.map(hold => {
    const row = document.createElement('tr');
    for (const [label, value] of [
      ['Độc giả', hold.tenTrenThe + ' · ' + hold.maDG],
      ['Sách', hold.tenSach + ' · ' + hold.maSach]
    ]) {
      const cell = text('td', value);
      cell.dataset.label = label;
      row.append(cell);
    }
    const status = document.createElement('td');
    status.dataset.label = 'Trạng thái';
    status.append(badge(hold.trangThai));
    const actions = document.createElement('td');
    actions.dataset.label = 'Thao tác';
    if (hold.trangThai === 'SAN_SANG') {
      actions.append(button('Lập phiếu mượn', async () => {
        const receipt = await api('/holds/' + hold.maYeuCauGiu + '/checkout', 'POST', {});
        displayReceipt(receipt);
        notice('Đã lập phiếu PM' + receipt.maPhieu + ' từ yêu cầu giữ sách.');
        popup('Đã lập phiếu PM' + receipt.maPhieu + ' từ yêu cầu giữ sách.');
      }));
    }
    actions.append(button('Từ chối', async () => {
      if (!confirm('Từ chối yêu cầu giữ sách này?')) return;
      await api('/holds/' + hold.maYeuCauGiu + '/reject', 'POST', {});
      await loadHoldQueue();
      notice('Đã xử lý yêu cầu giữ sách.');
      popup('Đã xử lý yêu cầu giữ sách.');
    }));
    row.append(status, actions);
    return row;
  }));
}

export async function loadApprovalQueue() {
  notice();
  show('approval-queue');
  let rows;
  try { rows = await api('/loans?status=CHO_DUYET'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('approval-empty').hidden = rows.length > 0;
  el('approval-rows').replaceChildren(...rows.map(loan => {
    const row = document.createElement('tr');
    row.append(text('td', 'PM' + loan.maPhieu), text('td', loan.tenTrenThe + ' · ' + loan.maDG));
    const books = document.createElement('td');
    books.textContent = loan.items ? loan.items.map(i => i.tenSach).join(', ') : '';
    row.append(books, text('td', loan.trangThaiPhieu));
    const actions = document.createElement('td');
    actions.append(button('Duyệt', async () => {
      await api('/loans/' + loan.maPhieu + '/approve', 'POST', {});
      popup('Đã duyệt phiếu PM' + loan.maPhieu);
      await loadApprovalQueue();
    }));
    actions.append(button('Từ chối', async () => {
      const reason = prompt('Lý do từ chối:');
      await api('/loans/' + loan.maPhieu + '/reject', 'POST', { lyDo: reason });
      popup('Đã từ chối phiếu PM' + loan.maPhieu);
      await loadApprovalQueue();
    }));
    actions.append(button('Giao sách', async () => {
      await api('/loans/' + loan.maPhieu + '/handover', 'POST', {});
      popup('Đã giao sách cho phiếu PM' + loan.maPhieu);
      await loadApprovalQueue();
    }));
    row.append(actions);
    return row;
  }));
}

export async function loadFines() {
  notice();
  show('fines');
  let rows;
  try { rows = await api('/fines'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('fines-empty').hidden = rows.length > 0;
  el('fine-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', 'PM' + row.maPhieu), text('td', row.tenTrenThe), text('td', row.tongPhat), text('td', row.daThanhToan), text('td', row.conLai));
    const actions = document.createElement('td');
    const btn = button('Thanh toán', async () => {
      const amount = prompt('Số tiền thanh toán:', row.conLai);
      if (!amount) return;
      await api('/fines/' + row.maPhieu + '/pay', 'POST', { soTien: Number(amount) });
      popup('Đã ghi nhận thanh toán.');
      await loadFines();
    });
    actions.append(btn);
    tr.append(actions);
    return tr;
  }));
}

export async function loadStockCheck() {
  notice();
  show('stock-check');
  let rows;
  try { rows = await api('/stock-check'); } catch (e) { if (e?.status===403||e?.status===404||e?.status>=500){document.dispatchEvent(new CustomEvent('app:error',{detail:{status:e.status,message:e.message}})); return;} throw e; }
  el('stock-empty').hidden = rows.length > 0;
  el('stock-rows').replaceChildren(...rows.map(row => {
    const tr = document.createElement('tr');
    tr.append(text('td', row.maSach), text('td', row.tenSach), text('td', row.soLuongTong), text('td', row.soLuongCon), text('td', row.copyTotal), text('td', row.copyAvailable), text('td', row.lechTong + '/' + row.lechCon));
    const actions = document.createElement('td');
    actions.append(button('Ghi nhận', async () => {
      const actual = prompt('Số lượng thực tế (còn):', row.soLuongCon);
      if (actual === null) return;
      const note = prompt('Ghi chú:') || '';
      const adjust = confirm('Điều chỉnh tồn kho theo số thực tế?');
      await api('/stock-check', 'POST', { maSach: row.maSach, soLuongThucTe: Number(actual), ghiChu: note, dieuChinh: adjust });
      popup('Đã ghi nhận kiểm kê.');
      await loadStockCheck();
    }));
    tr.append(actions);
    return tr;
  }));
}

export async function loadReaderLookup() {
  notice();
  show('reader-lookup');
  const form = el('reader-lookup-form');
  if (!form.dataset.bound) {
    form.dataset.bound = '1';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const code = el('reader-lookup-code').value.trim();
      if (!code) return;
      await renderReaderLookup(code);
    });
  }
  if (el('reader-lookup-code').value.trim()) {
    await renderReaderLookup(el('reader-lookup-code').value.trim());
  }
}

async function renderReaderLookup(code) {
  const result = el('reader-lookup-result');
  result.hidden = false;
  result.replaceChildren(text('p', 'Đang tải...'));
  try {
    const data = await api('/readers/' + encodeURIComponent(code));
    result.replaceChildren();
    const card = document.createElement('section');
    card.className = 'panel';
    card.append(text('h2', data.tenTrenThe + ' · ' + data.maDG));
    const meta = document.createElement('p');
    meta.textContent = 'Trạng thái: ' + (labels[data.trangThaiThe] || data.trangThaiThe) + (data.lyDoKhoa ? ' · Lý do: ' + data.lyDoKhoa : '');
    card.append(meta);
    const actions = document.createElement('div');
    actions.className = 'reader-loan-actions';
    if (data.trangThaiThe === 'KHOA') {
      actions.append(button('Mở khoá', async () => {
        await api('/readers/' + encodeURIComponent(code) + '/status', 'PUT', { trangThaiThe: 'HOAT_DONG' });
        popup('Đã mở khoá thẻ.');
        await renderReaderLookup(code);
      }));
    } else {
      actions.append(button('Khoá thẻ', async () => {
        const reason = prompt('Lý do khoá:');
        if (!reason) return;
        await api('/readers/' + encodeURIComponent(code) + '/status', 'PUT', { trangThaiThe: 'KHOA', lyDoKhoa: reason });
        popup('Đã khoá thẻ.');
        await renderReaderLookup(code);
      }));
    }
    card.append(actions);
    if (data.loans && data.loans.length) {
      const table = document.createElement('table');
      const thead = document.createElement('thead');
      const headRow = document.createElement('tr');
      for (const h of ['Mã phiếu','Ngày mượn','Hạn trả','Trạng thái']) {
        const th = document.createElement('th'); th.textContent = h; headRow.append(th);
      }
      thead.append(headRow);
      table.append(thead);
      const tbody = document.createElement('tbody');
      for (const l of data.loans) {
        const row = document.createElement('tr');
        row.append(text('td', 'PM' + l.maPhieu), text('td', date(String(l.ngayMuon).slice(0,10))), text('td', date(String(l.ngayHenTra).slice(0,10))), text('td', l.trangThai));
        tbody.append(row);
      }
      table.append(tbody);
      card.append(table);
    } else {
      card.append(text('p', 'Chưa có phiếu mượn.'));
    }
    result.append(card);
  } catch (e) {
    result.replaceChildren(text('p', (e && e.message) || 'Không tìm thấy thẻ.'));
  }
}

export async function verifyReaderCard() {
  const version = ++state.cardVersion;
  const data = await api('/readers/' + encodeURIComponent(el('card-code').value.trim()));
  if (version !== state.cardVersion) return;
  notice();
  state.card = data;
  el('card-result').replaceChildren(text('strong', data.tenTrenThe + ' · '), badge(data.trangThaiThe));
  renderBasket();
}

export async function scanBarcode(inputId) {
  const input = el(inputId);
  const dialog = el('scan-dialog');
  const video = el('scan-video');
  const status = el('scan-status');
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    const manual = prompt('Nhập mã (trình duyệt không hỗ trợ quét):');
    if (manual) input.value = manual;
    return;
  }
  dialog.showModal();
  status.textContent = 'Đang mở camera...';
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch (error) {
    status.textContent = 'Không mở được camera: ' + error.message;
    return;
  }
  video.srcObject = stream;
  await video.play();
  status.textContent = 'Đưa mã vào khung hình.';
  const detector = new BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8'] });
  let stopped = false;
  const stop = () => {
    stopped = true;
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
    dialog.close();
  };
  el('scan-stop').onclick = stop;
  const tick = async () => {
    if (stopped) return;
    try {
      const codes = await detector.detect(video);
      if (codes.length) {
        input.value = codes[0].rawValue;
        popup('Đã quét: ' + codes[0].rawValue);
        stop();
        return;
      }
    } catch (error) {}
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
