import express from 'express';
import { HttpError } from '../../errors.js';
import { transaction } from '../../db/index.js';
import { renewLoan, cancelLoanByReader, payFine } from '../loans/index.js';
import { code, optionalText, positiveId, safeImageUrl, text } from '../../validation.js';
import {
  ACTIVE_HOLD_SQL,
  HOLD_STATUS_LABELS,
  cancelHoldInTransaction,
  createHoldInTransaction
} from '../holds/service.js';

export function registerReaderPortal(api, pool, today) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (req.user?.vaiTro === 'DOC_GIA') return next();
    next(new HttpError(403, 'Khu vực này chỉ dành cho độc giả.'));
  });

  async function member(db, userId, lock = false) {
    const [[row]] = await db.execute(
      'SELECT d.maDG,d.tenTrenThe,d.trangThaiThe,d.lyDoKhoa,d.anhDaiDien,n.email,n.tenDangNhap FROM DocGia d JOIN NguoiDung n ON n.maND=d.maND WHERE d.maND=?' + (lock ? ' FOR UPDATE' : ''),
      [userId]
    );
    if (!row) throw new HttpError(403, 'Tài khoản chưa được liên kết với thẻ độc giả.');
    return row;
  }

  router.get('/me', async (req, res) => {
    res.json(await member(pool, req.user.maND));
  });

  router.put('/me', async (req, res) => {
    const input = req.body || {};
    const name = typeof input.tenTrenThe === 'string' && input.tenTrenThe.trim()
      ? input.tenTrenThe.trim().slice(0, 120)
      : null;
    if (!name) throw new HttpError(400, 'Tên trên thẻ không hợp lệ.');
    const avatar = safeImageUrl(input.anhDaiDien, 255);
    await transaction(pool, async db => {
      const card = await member(db, req.user.maND, true);
      await db.execute('UPDATE DocGia SET tenTrenThe=?,anhDaiDien=? WHERE maDG=?', [name, avatar, card.maDG]);
    });
    res.json(await member(pool, req.user.maND));
  });

  router.get('/loans', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      `SELECT p.maPhieu,p.ngayMuon,p.ngayHenTra,p.mucPhatNgay,p.trangThaiPhieu,c.maSach,s.tenSach,c.ngayTra,
        GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,?),p.ngayHenTra)) AS soNgayTre
       FROM PhieuMuon p
       JOIN ChiTietPhieuMuon c USING(maPhieu)
       JOIN Sach s USING(maSach)
       WHERE p.maDG=? ORDER BY p.maPhieu DESC,s.tenSach`,
      [today(), card.maDG]
    );
    const grouped = new Map();
    for (const row of rows) {
      const id = String(row.maPhieu);
      if (!grouped.has(id)) {
        grouped.set(id, {
          maPhieu: id,
          ngayMuon: row.ngayMuon,
          ngayHenTra: row.ngayHenTra,
          items: [],
          tongPhatThucTe: 0,
          tongPhatTamTinh: 0
        });
      }
      const loan = grouped.get(id);
      const fine = Number(row.soNgayTre) * Number(row.mucPhatNgay);
      loan.items.push({
        maSach: row.maSach,
        tenSach: row.tenSach,
        ngayTra: row.ngayTra,
        soNgayTre: Number(row.soNgayTre),
        tienPhat: fine
      });
      if (row.ngayTra) loan.tongPhatThucTe += fine;
      else loan.tongPhatTamTinh += fine;
    }
    res.json([...grouped.values()].map(loan => {
      const count = loan.items.length;
      const returned = loan.items.filter(item => item.ngayTra).length;
      loan.daTra = returned;
      loan.soCuon = count;
      loan.trangThai = returned === count ? 'DA_TRA' : loan.ngayHenTra < today() ? 'QUA_HAN' : 'DANG_MUON';
      return loan;
    }));
  });

  router.get('/loans/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'phiếu mượn');
    const card = await member(pool, req.user.maND);
    const [[loan]] = await pool.execute(
      'SELECT p.maPhieu,p.ngayMuon,p.ngayHenTra,p.mucPhatNgay,p.trangThaiPhieu,p.lyDoTuChoi,p.ngayHenNhan FROM PhieuMuon p WHERE p.maPhieu=? AND p.maDG=?',
      [id, card.maDG]
    );
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    const [items] = await pool.execute(
      `SELECT c.maSach,s.tenSach,c.ngayTra,
        GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,?),p.ngayHenTra)) AS soNgayTre
       FROM ChiTietPhieuMuon c
       JOIN Sach s USING(maSach)
       JOIN PhieuMuon p ON p.maPhieu=c.maPhieu
       WHERE c.maPhieu=?`,
      [today(), id]
    );
    const returned = items.filter(item => item.ngayTra).length;
    const computed = returned === items.length && items.length > 0 ? 'DA_TRA' : String(loan.ngayHenTra) < today() ? 'QUA_HAN' : 'DANG_MUON';
    const terminal = ['TU_CHOI', 'DA_HUY'].includes(loan.trangThaiPhieu);
    const trangThai = terminal ? loan.trangThaiPhieu : (loan.trangThaiPhieu === 'CHO_DUYET' || loan.trangThaiPhieu === 'DA_DUYET' ? loan.trangThaiPhieu : computed);
    res.json({
      maPhieu: String(loan.maPhieu),
      ngayMuon: loan.ngayMuon,
      ngayHenTra: loan.ngayHenTra,
      ngayHenNhan: loan.ngayHenNhan,
      mucPhatNgay: Number(loan.mucPhatNgay),
      trangThaiPhieu: loan.trangThaiPhieu,
      trangThai,
      lyDoTuChoi: loan.lyDoTuChoi || null,
      daTra: returned > 0,
      soCuon: items.length,
      items: items.map(item => ({
        maSach: item.maSach,
        tenSach: item.tenSach,
        ngayTra: item.ngayTra,
        soNgayTre: Number(item.soNgayTre) || 0,
        tienPhat: (Number(item.soNgayTre) || 0) * Number(loan.mucPhatNgay)
      }))
    });
  });

  router.get('/holds', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      `SELECT h.maYeuCauGiu,h.maSach,s.tenSach,t.tenTG,h.trangThai,h.ngayYeuCau,h.hanNhanSach,h.maPhieu,
        CASE WHEN h.trangThai IN ${ACTIVE_HOLD_SQL} THEN (
          SELECT COUNT(*)+1 FROM YeuCauGiuSach h2
          WHERE h2.maSach=h.maSach AND h2.trangThai IN ${ACTIVE_HOLD_SQL}
            AND (h2.ngayYeuCau<h.ngayYeuCau
              OR (h2.ngayYeuCau=h.ngayYeuCau AND h2.maYeuCauGiu<h.maYeuCauGiu))
        ) ELSE NULL END AS viTriCho
       FROM YeuCauGiuSach h
       JOIN Sach s USING(maSach)
       JOIN TacGia t USING(maTG)
       WHERE h.maDG=? ORDER BY h.maYeuCauGiu DESC LIMIT 100`,
      [card.maDG]
    );
    res.json(rows.map(row => ({ ...row, trangThaiText: HOLD_STATUS_LABELS[row.trangThai] })));
  });

  router.post('/holds', async (req, res) => {
    const result = await transaction(pool, async db => {
      const card = await member(db, req.user.maND, true);
      return createHoldInTransaction(db, card, req.body?.maSach, today());
    });
    res.status(201).json(result);
  });

  router.delete('/holds/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'yêu cầu giữ sách');
    await transaction(pool, async db => {
      const card = await member(db, req.user.maND, true);
      await cancelHoldInTransaction(db, id, card.maDG, today());
    });
    res.sendStatus(204);
  });

  router.post('/loans/:id/renew', async (req, res) => {
    const id = positiveId(req.params.id, 'phiếu mượn');
    const result = await renewLoan(pool, req.user.maND, id, today(), req.user.maND);
    res.json(result);
  });

  router.post('/loans/:id/cancel', async (req, res) => {
    const id = positiveId(req.params.id, 'phiếu mượn');
    const result = await cancelLoanByReader(pool, req.user.maND, id);
    res.json(result);
  });

  router.get('/fines', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [loans] = await pool.execute('SELECT p.maPhieu,p.ngayHenTra,p.mucPhatNgay FROM PhieuMuon p WHERE p.maDG=?', [card.maDG]);
    const result = [];
    for (const loan of loans) {
      const [items] = await pool.execute(
        "SELECT c.ngayTra, GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,?),?)) AS soNgayTre FROM ChiTietPhieuMuon c WHERE c.maPhieu=?",
        [today(), loan.ngayHenTra, loan.maPhieu]
      );
      const tongPhat = items.reduce((sum, i) => sum + (i.ngayTra ? Number(i.soNgayTre) * Number(loan.mucPhatNgay) : 0), 0);
      if (tongPhat <= 0) continue;
      const [payments] = await pool.execute('SELECT COALESCE(SUM(soTien),0) AS total FROM ThanhToanPhat WHERE maPhieu=?', [loan.maPhieu]);
      result.push({ maPhieu: loan.maPhieu, tongPhat, daThanhToan: Number(payments[0].total), conLai: tongPhat - Number(payments[0].total) });
    }
    res.json(result);
  });

  router.post('/fines/:id/pay', async (req, res) => {
    throw new HttpError(403, 'Thanh toán trực tuyến tạm chưa hỗ trợ. Vui lòng thanh toán tại quầy.');
  });

  router.post('/loans/:id/report-lost', async (req, res) => {
    const id = positiveId(req.params.id, 'phiếu mượn');
    const card = await member(pool, req.user.maND);
    const [[loan]] = await pool.execute('SELECT maDG,trangThaiPhieu FROM PhieuMuon WHERE maPhieu=? AND maDG=?', [id, card.maDG]);
    if (!loan) throw new HttpError(404, 'Không tìm thấy phiếu mượn.');
    if (!['DANG_MUON','QUA_HAN'].includes(loan.trangThaiPhieu)) throw new HttpError(409, 'Chỉ báo mất/hỏng cho phiếu đang mượn.');
    const bookId = code(req.body?.maSach, 'sách');
    const [[item]] = await pool.execute('SELECT maBanSao FROM ChiTietPhieuMuon WHERE maPhieu=? AND maSach=?', [id, bookId]);
    if (!item) throw new HttpError(404, 'Sách không thuộc phiếu này.');
    const type = req.body?.loai === 'HONG' ? 'HONG' : 'MAT';
    const [result] = await pool.execute(
      'INSERT INTO BaoCaoMatHong(maPhieu,maSach,maBanSao,loai,moTa,tienDenBu,ngayBaoCao,maThuThu,maNguoiBaoCao,trangThai) VALUES (?,?,?,?,?,?,?,NULL,?,?)',
      [id, bookId, item.maBanSao, type, req.body?.moTa || null, 0, today(), req.user.maND, 'CHO_XAC_MINH']
    );
    res.status(201).json({ maBaoCao: result.insertId, maPhieu: String(id), maSach: bookId, loai: type, trangThai: 'CHO_XAC_MINH' });
  });

  router.get('/favorites', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      `SELECT f.maSach,s.tenSach,t.tenTG,f.ngayThem FROM YeuThich f JOIN Sach s USING(maSach) JOIN TacGia t USING(maTG) WHERE f.maDG=? ORDER BY f.ngayThem DESC`,
      [card.maDG]
    );
    res.json(rows);
  });

  router.post('/favorites', async (req, res) => {
    const card = await member(pool, req.user.maND, true);
    const id = code(req.body?.maSach, 'sách');
    const [book] = await pool.execute('SELECT maSach FROM Sach WHERE maSach=?', [id]);
    if (!book.length) throw new HttpError(404, 'Không tìm thấy sách.');
    await pool.execute('INSERT IGNORE INTO YeuThich(maDG,maSach,ngayThem) VALUES (?,?,?)', [card.maDG, id, today()]);
    res.status(201).json({ maDG: card.maDG, maSach: id });
  });

  router.delete('/favorites/:code', async (req, res) => {
    const card = await member(pool, req.user.maND, true);
    const id = code(req.params.code, 'sách');
    const [result] = await pool.execute('DELETE FROM YeuThich WHERE maDG=? AND maSach=?', [card.maDG, id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy sách trong yêu thích.');
    res.sendStatus(204);
  });

  router.put('/favorites/:code', async (req, res) => {
    const card = await member(pool, req.user.maND, true);
    const id = code(req.body?.maSach || req.params.code, 'sách');
    const [book] = await pool.execute('SELECT maSach FROM Sach WHERE maSach=?', [id]);
    if (!book.length) throw new HttpError(404, 'Không tìm thấy sách.');
    await pool.execute('INSERT IGNORE INTO YeuThich(maDG,maSach,ngayThem) VALUES (?,?,?)', [card.maDG, id, today()]);
    res.json({ maDG: card.maDG, maSach: id });
  });

  router.get('/reviews', async (req, res) => {
    const card = await member(pool, req.user.maND);
    if (req.query.maSach) {
      const id = code(req.query.maSach, 'sách');
      const [rows] = await pool.execute(
        `SELECT r.maDanhGia,r.maDG,d.tenTrenThe,r.diem,r.noiDung,r.ngayDanhGia
         FROM DanhGia r JOIN DocGia d USING(maDG) WHERE r.maSach=? AND r.trangThai='DA_DUYET' ORDER BY r.ngayDanhGia DESC`,
        [id]
      );
      return res.json(rows);
    }
    const [rows] = await pool.execute(
      `SELECT r.maDanhGia,r.maDG,r.maSach,s.tenSach,r.diem,r.noiDung,r.ngayDanhGia,r.trangThai,r.lyDoTuChoi
       FROM DanhGia r JOIN Sach s USING(maSach) WHERE r.maDG=? ORDER BY r.ngayDanhGia DESC`,
      [card.maDG]
    );
    res.json(rows);
  });

  router.post('/reviews', async (req, res) => {
    const card = await member(pool, req.user.maND, true);
    const id = code(req.body?.maSach, 'sách');
    const [book] = await pool.execute('SELECT maSach FROM Sach WHERE maSach=?', [id]);
    if (!book.length) throw new HttpError(404, 'Không tìm thấy sách.');
    const diem = Number(req.body?.diem);
    if (!Number.isInteger(diem) || diem < 1 || diem > 5) throw new HttpError(400, 'Điểm đánh giá từ 1 đến 5.');
    const noiDung = typeof req.body?.noiDung === 'string' ? req.body.noiDung.trim().slice(0, 500) : null;
    await pool.execute(
      'INSERT INTO DanhGia(maDG,maSach,diem,noiDung,ngayDanhGia,trangThai,lyDoTuChoi,ngayDuyet) VALUES (?,?,?,?,?,\'CHO_DUYET\',NULL,NULL) ON DUPLICATE KEY UPDATE diem=VALUES(diem),noiDung=VALUES(noiDung),ngayDanhGia=VALUES(ngayDanhGia),trangThai=\'CHO_DUYET\',lyDoTuChoi=NULL,ngayDuyet=NULL',
      [card.maDG, id, diem, noiDung, today()]
    );
    res.status(201).json({ maDG: card.maDG, maSach: id, diem, trangThai: 'CHO_DUYET' });
  });

  router.put('/reviews/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'đánh giá');
    const card = await member(pool, req.user.maND, true);
    const [rows] = await pool.execute('SELECT maDanhGia,maDG FROM DanhGia WHERE maDanhGia=?', [id]);
    const review = rows[0];
    if (!review || review.maDG !== card.maDG) throw new HttpError(404, 'Không tìm thấy đánh giá.');
    const input = req.body || {};
    const diem = Number(input.diem);
    const noiDung = typeof input.noiDung === 'string' && input.noiDung.trim() ? input.noiDung.trim().slice(0, 2000) : null;
    if (!Number.isSafeInteger(diem) || diem < 1 || diem > 5) throw new HttpError(400, 'Điểm đánh giá không hợp lệ.');
    await pool.execute('UPDATE DanhGia SET diem=?,noiDung=?,trangThai=\'CHO_DUYET\',lyDoTuChoi=NULL,ngayDuyet=NULL WHERE maDanhGia=?', [diem, noiDung, id]);
    res.json({ maDanhGia: id, diem, noiDung, trangThai: 'CHO_DUYET' });
  });

  router.delete('/reviews/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'đánh giá');
    const card = await member(pool, req.user.maND, true);
    const [rows] = await pool.execute('SELECT maDG FROM DanhGia WHERE maDanhGia=?', [id]);
    const review = rows[0];
    if (!review || review.maDG !== card.maDG) throw new HttpError(404, 'Không tìm thấy đánh giá.');
    await pool.execute('DELETE FROM DanhGia WHERE maDanhGia=?', [id]);
    res.sendStatus(204);
  });

  router.post('/suggest-purchase', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const tenSach = text(req.body?.tenSach, 'tên sách', 200);
    const tenTG = optionalText(req.body?.tenTG, 120);
    const lyDo = optionalText(req.body?.lyDo, 500);
    const [result] = await pool.execute(
      'INSERT INTO DeXuatMua(maDG,tenSach,tenTG,lyDo,ngayDeXuat) VALUES (?,?,?,?,?)',
      [card.maDG, tenSach, tenTG, lyDo, today()]
    );
    res.status(201).json({ maDeXuat: result.insertId });
  });

  router.get('/suggestions', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      'SELECT maDeXuat,tenSach,tenTG,lyDo,trangThai,ngayDeXuat FROM DeXuatMua WHERE maDG=? ORDER BY maDeXuat DESC LIMIT 100',
      [card.maDG]
    );
    res.json(rows);
  });

  router.get('/notifications', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const notices = [];
    const [dueSoon] = await pool.execute(
      `SELECT p.maPhieu,p.ngayHenTra,COUNT(c.maSach) AS soCuon
       FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.maDG=? AND c.ngayTra IS NULL AND p.ngayHenTra BETWEEN ? AND DATE_ADD(?, INTERVAL 2 DAY)
       GROUP BY p.maPhieu,p.ngayHenTra`,
      [card.maDG, today(), today()]
    );
    for (const row of dueSoon) {
      notices.push({ loai: 'SAP_DEN_HAN', maPhieu: String(row.maPhieu), maThamChieu: String(row.maPhieu), noiDung: `Phiếu PM${row.maPhieu} có ${row.soCuon} cuốn sắp đến hạn (${row.ngayHenTra}).` });
    }
    const [overdue] = await pool.execute(
      `SELECT p.maPhieu,p.ngayHenTra,COUNT(c.maSach) AS soCuon
       FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.maDG=? AND c.ngayTra IS NULL AND p.ngayHenTra < ?
       GROUP BY p.maPhieu,p.ngayHenTra`,
      [card.maDG, today()]
    );
    for (const row of overdue) {
      notices.push({ loai: 'QUA_HAN', maPhieu: String(row.maPhieu), maThamChieu: String(row.maPhieu), noiDung: `Phiếu PM${row.maPhieu} có ${row.soCuon} cuốn quá hạn (hạn ${row.ngayHenTra}).` });
    }
    const [readyHolds] = await pool.execute(
      `SELECT h.maYeuCauGiu,h.maSach,s.tenSach,h.hanNhanSach
       FROM YeuCauGiuSach h JOIN Sach s USING(maSach)
       WHERE h.maDG=? AND h.trangThai='SAN_SANG'`,
      [card.maDG]
    );
    for (const row of readyHolds) {
      notices.push({ loai: 'GIU_SACH_SAN_SANG', maYeuCauGiu: String(row.maYeuCauGiu), maThamChieu: String(row.maYeuCauGiu), noiDung: `Sách "${row.tenSach}" đã sẵn sàng để nhận (hạn ${row.hanNhanSach}).` });
    }
    const [expiredHolds] = await pool.execute(
      `SELECT h.maYeuCauGiu,h.maSach,s.tenSach,h.hanNhanSach
       FROM YeuCauGiuSach h JOIN Sach s USING(maSach)
       WHERE h.maDG=? AND h.trangThai='HET_HAN'
       ORDER BY h.maYeuCauGiu DESC LIMIT 20`,
      [card.maDG]
    );
    for (const row of expiredHolds) {
      notices.push({ loai: 'GIU_SACH_HET_HAN', maYeuCauGiu: String(row.maYeuCauGiu), maThamChieu: String(row.maYeuCauGiu), noiDung: `Yêu cầu giữ sách "${row.tenSach}" đã hết hạn nhận${row.hanNhanSach ? ` (hạn ${row.hanNhanSach})` : ''}.` });
    }
    const [approved] = await pool.execute(
      `SELECT p.maPhieu,p.ngayMuon,COUNT(c.maSach) AS soCuon
       FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.maDG=? AND p.trangThaiPhieu='DANG_MUON' AND p.ngayMuon >= DATE_SUB(?, INTERVAL 3 DAY)
       GROUP BY p.maPhieu,p.ngayMuon
       ORDER BY p.maPhieu DESC LIMIT 20`,
      [card.maDG, today()]
    );
    for (const row of approved) {
      notices.push({ loai: 'PHIEU_DA_DUYET', maPhieu: String(row.maPhieu), maThamChieu: String(row.maPhieu), noiDung: `Phiếu PM${row.maPhieu} đã được duyệt/giao (${row.soCuon} cuốn, ngày ${row.ngayMuon}).` });
    }
    const [rejected] = await pool.execute(
      `SELECT p.maPhieu,p.ngayMuon,p.lyDoTuChoi,COUNT(c.maSach) AS soCuon
       FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.maDG=? AND p.trangThaiPhieu='TU_CHOI' AND p.ngayMuon >= DATE_SUB(?, INTERVAL 7 DAY)
       GROUP BY p.maPhieu,p.ngayMuon,p.lyDoTuChoi
       ORDER BY p.maPhieu DESC LIMIT 20`,
      [card.maDG, today()]
    );
    for (const row of rejected) {
      const reason = row.lyDoTuChoi ? ` Lý do: ${row.lyDoTuChoi}.` : '';
      notices.push({ loai: 'PHIEU_TU_CHOI', maPhieu: String(row.maPhieu), maThamChieu: String(row.maPhieu), noiDung: `Phiếu PM${row.maPhieu} bị từ chối (${row.soCuon} cuốn).${reason}` });
    }
    // đánh dấu đã đọc
    const [readRows] = await pool.execute(
      'SELECT loai,maPhieu,maThamChieu FROM ThongBaoDaDoc WHERE maND=?',
      [req.user.maND]
    );
    const readSet = new Set(readRows.map(r => r.loai + ':' + (r.maPhieu || '') + ':' + (r.maThamChieu || '')));
    for (const n of notices) {
      n.daDoc = readSet.has(n.loai + ':' + (n.maPhieu || '') + ':' + (n.maThamChieu || ''));
    }
    res.json(notices);
  });

  router.post('/notifications/read', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    for (const it of items) {
      await pool.execute(
        'INSERT IGNORE INTO ThongBaoDaDoc(maND,loai,maPhieu,maThamChieu) VALUES (?,?,?,?)',
        [req.user.maND, it.loai, it.maPhieu ? Number(it.maPhieu) : null, it.maThamChieu || null]
      );
    }
    res.json({ ok: true, count: items.length });
  });

  api.use('/reader', router);
}
