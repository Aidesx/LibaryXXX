import { api } from '../core/api.js';
import { badge, button, el, notice, text, popup } from '../core/dom.js';
import { date, labels, money } from '../core/format.js';
import { state } from '../state.js';

function show(view) {
  for (const name of ['ledger', 'create', 'detail', 'hold-queue', 'approval-queue']) el(name).hidden = name !== view;
  for (const [id, active] of [
    ['nav-loans', view === 'ledger' || view === 'detail'],
    ['nav-create', view === 'create'],
    ['nav-holds', view === 'hold-queue']
  ]) {
    if (active) el(id).setAttribute('aria-current', 'page');
    else el(id).removeAttribute('aria-current');
  }
}

export async function ledger() {
  notice();
  show('ledger');
  const query = new URLSearchParams({ q: el('query').value, status: el('status').value });
  const rows = await api('/loans?' + query);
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
  displayReceipt(await api('/loans/' + id));
}

export async function loadHoldQueue() {
  notice();
  show('hold-queue');
  const rows = await api('/holds');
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
  const rows = await api('/loans?status=CHO_DUYET');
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

export async function verifyReaderCard() {
  const version = ++state.cardVersion;
  const data = await api('/readers/' + encodeURIComponent(el('card-code').value.trim()));
  if (version !== state.cardVersion) return;
  notice();
  state.card = data;
  el('card-result').replaceChildren(text('strong', data.tenTrenThe + ' · '), badge(data.trangThaiThe));
  renderBasket();
}
