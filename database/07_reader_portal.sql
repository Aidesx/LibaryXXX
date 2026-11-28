-- Public reader portal: tracked requests for copies to be held for pickup.
CREATE TABLE IF NOT EXISTS YeuCauGiuSach (
    maYeuCauGiu BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    maDG VARCHAR(20) NOT NULL,
    maSach VARCHAR(20) NOT NULL,
    trangThai ENUM('CHO_SACH','SAN_SANG','DA_NHAN','DA_HUY','TU_CHOI') NOT NULL,
    ngayYeuCau DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    maPhieu BIGINT UNSIGNED,
    FOREIGN KEY (maDG) REFERENCES DocGia(maDG),
    FOREIGN KEY (maSach) REFERENCES Sach(maSach),
    FOREIGN KEY (maPhieu) REFERENCES PhieuMuon(maPhieu),
    INDEX idx_giu_fifo (maSach,trangThai,maYeuCauGiu),
    INDEX idx_giu_doc_gia (maDG,maYeuCauGiu)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
