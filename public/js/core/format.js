export const labels = {
  DANG_MUON: 'Đang mượn',
  QUA_HAN: 'Quá hạn',
  DA_TRA: 'Đã trả',
  HOAT_DONG: 'Hoạt động',
  KHOA: 'Đã khóa',
  CHO_DUYET: 'Chờ duyệt',
  DA_DUYET: 'Đã duyệt',
  CHO_SACH: 'Đang chờ sách',
  SAN_SANG: 'Sẵn sàng nhận',
  DA_NHAN: 'Đã lập phiếu mượn',
  DA_HUY: 'Đã hủy',
  TU_CHOI: 'Đã từ chối',
  HET_HAN: 'Hết hạn'
};

export const money = n => new Intl.NumberFormat('vi-VN').format(n) + ' đ';
export const date = iso => iso.split('-').reverse().join('/');
