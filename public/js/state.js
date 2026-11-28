export const state = {
  card: null,
  receipt: null,
  rules: null,
  requestId: null,
  selected: new Map(),
  cardVersion: 0,
  bookVersion: 0,
  signedInUser: null,
  editingBook: null,
  editingReader: null,
  editingUser: null,
  currentAdminReader: null,
  readerEditorReturnDetail: false,
  catalogReturn: 'landing',
  currentBookCode: '',
  showLogin: () => {}
};
