-- 29 notification read ref column
ALTER TABLE ThongBaoDaDoc
  ADD COLUMN maThamChieu VARCHAR(40) NULL AFTER maSach,
  DROP INDEX uq_thongbao,
  ADD UNIQUE KEY uq_thongbao (maND, loai, maPhieu, maThamChieu);
