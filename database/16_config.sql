CREATE TABLE IF NOT EXISTS CauHinh (
  khoa VARCHAR(64) NOT NULL PRIMARY KEY,
  giaTri VARCHAR(255) NOT NULL,
  moTa VARCHAR(255)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT INTO CauHinh(khoa,giaTri,moTa) VALUES
  ('MAX_BOOKS_PER_LOAN','5','Số sách tối đa mỗi phiếu'),
  ('LOAN_DAYS','14','Số ngày mượn'),
  ('DAILY_FINE','2000','Mức phạt mỗi ngày (đ)'),
  ('MAX_RENEWALS','2','Số lần gia hạn tối đa')
ON DUPLICATE KEY UPDATE khoa=khoa;