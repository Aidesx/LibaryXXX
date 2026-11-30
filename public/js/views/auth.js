import { el, notice } from '../core/dom.js';
import { state } from '../state.js';
import { openReaderView } from './reader.js';
import { restoreAdminRoute } from './admin.js';
import { ledger } from './desk.js';

export function loginScreen() {
  if (state.signedInUser) {
    // đã đăng nhập thì không cho mở A1
    void enter(state.signedInUser);
    return;
  }
  state.signedInUser = null;
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('reader-nav').hidden = true;
  el('login').hidden = false;
  for (const id of ['register', 'catalog-page', 'book-detail-page', 'reader-portal']) el(id).hidden = true;
  el('admin').hidden = true;
  el('desk').hidden = true;
  el('staff').hidden = true;
  el('username').focus();
}

export function landingScreen() {
  state.signedInUser = null;
  el('landing').hidden = false;
  el('public-nav').hidden = false;
  el('reader-nav').hidden = true;
  el('login').hidden = true;
  el('admin').hidden = true;
  el('desk').hidden = true;
  el('staff').hidden = true;
  for (const id of ['register', 'catalog-page', 'book-detail-page', 'reader-portal']) el(id).hidden = true;
  notice();
}

export async function enter(user) {
  state.signedInUser = user;
  el('landing').hidden = true;
  el('public-nav').hidden = true;
  el('reader-nav').hidden = user.vaiTro !== 'DOC_GIA';
  el('login').hidden = true;
  el('staff').hidden = false;
  el('staff-name').textContent = user.hoTen;
  el('staff-role').textContent = user.vaiTro === 'ADMIN'
    ? 'Admin'
    : user.vaiTro === 'DOC_GIA' ? 'Độc giả' : 'Thủ thư';
  for (const id of ['register', 'catalog-page', 'book-detail-page', 'reader-portal']) el(id).hidden = true;
  if (user.vaiTro === 'DOC_GIA') {
    el('staff').hidden = false;
    el('admin').hidden = true;
    el('desk').hidden = true;
    el('reader-portal').hidden = false;
    await openReaderView('home');
    return;
  }
  if (user.vaiTro === 'ADMIN') {
    el('admin').hidden = false;
    el('desk').hidden = true;
    await restoreAdminRoute();
  } else {
    el('admin').hidden = true;
    el('desk').hidden = false;
    await ledger();
  }
}
