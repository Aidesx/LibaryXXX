import express from 'express';
import { transaction } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { code, optionalText, readerStatus, searchText } from '../../validation.js';
import { randomBytes } from 'node:crypto';
import { logAction } from '../../shared/audit/index.js';
const conflict = error => error?.code === 'ER_DUP_ENTRY';
import { reader } from '../readers/index.js';
import { books } from '../catalog/index.js';
import { approveLoan, cancelLoan, createLoan, detail, handoverLoan, list, listFines, lockOverdueReaders, payFine, rejectLoan, reportLost, resolveLost, returnBooks, rules, verifyLostReport } from './index.js';

function staffOnly(req, res, next) {
  if (['ADMIN', 'THU_THU'].includes(req.user?.vaiTro)) return next();
  next(new HttpError(403, 'Chức năng này chỉ dành cho nhân viên thư viện.'));
}

export function registerCirculation(api, pool, today) {
  const router = express.Router();
  router.use(staffOnly);

  router.get('/rules', async (req, res) => res.json(await rules(pool, today())));

  router.get('/readers/:code', async (req, res) => {
    res.json(await reader(pool, req.params.code));
  });

  router.put('/readers/:code/status', async (req, res) => {
    const id = code(req.params.code, 'thẻ');
    const status = readerStatus(req.body?.trangThaiThe);
    const reason = optionalText(req.body?.lyDoKhoa, 255);
    const [[existing]] = await pool.execute('SELECT maDG FROM DocGia WHERE maDG=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
    await pool.execute(
      'UPDATE DocGia SET trangThaiThe=?, lyDoKhoa=? WHERE maDG=?',
      [status, status === 'KHOA' ? reason : null, id]
    );
    await logAction(pool, req.user.maND, 'UPDATE', 'DocGia', id, { trangThaiThe: status, lyDoKhoa: status === 'KHOA' ? reason : null });
    res.json({ maDG: id, trangThaiThe: status, lyDoKhoa: status === 'KHOA' ? reason : null });
  });

  router.get('/books', async (req, res) => {
    res.json(await books(pool, searchText(req.query.q)));
  });

  router.get('/loans', async (req, res) => {
    res.json(await list(pool, today(), searchText(req.query.q), searchText(req.query.status, 20)));
  });

  router.post('/loans', async (req, res) => {
    const receipt = await createLoan(pool, req.user.maND, req.body || {}, today());
    res.status(receipt.created ? 201 : 200).json(receipt);
  });

  router.param('id', (req, res, next, id) => {
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,20}$/i.test(id)) return next(new HttpError(400, 'Mã không hợp lệ.'));
    next();
  });

  router.get('/loans/:id', async (req, res) => {
    res.json(await transaction(pool, db => detail(db, req.params.id, today())));
  });

  router.post('/loans/:id/returns', async (req, res) => {
    res.json(await returnBooks(pool, req.user.maND, req.params.id, req.body?.sach, today()));
  });

  router.post('/loans/:id/approve', async (req, res) => {
    res.json(await approveLoan(pool, req.user.maND, req.params.id, today()));
  });

  router.post('/loans/:id/reject', async (req, res) => {
    res.json(await rejectLoan(pool, req.user.maND, req.params.id, req.body?.lyDo));
  });

  router.post('/loans/:id/cancel', async (req, res) => {
    res.json(await cancelLoan(pool, req.user.maND, req.params.id));
  });

  router.post('/loans/:id/handover', async (req, res) => {
    res.json(await handoverLoan(pool, req.user.maND, req.params.id, today()));
  });

  router.get('/fines', async (req, res) => {
    res.json(await listFines(pool));
  });

  router.post('/fines/:id/pay', async (req, res) => {
    res.json(await payFine(pool, req.user.maND, req.params.id, req.body?.soTien, today()));
  });

  router.get('/stock-check', async (req, res) => {
    const [books] = await pool.execute(
      `SELECT s.maSach,s.tenSach,s.soLuongTong,s.soLuongCon,
        (SELECT COUNT(*) FROM BanSao b WHERE b.maSach=s.maSach) AS copyTotal,
        (SELECT COUNT(*) FROM BanSao b WHERE b.maSach=s.maSach AND b.trangThai='SAN_CO') AS copyAvailable
       FROM Sach s ORDER BY s.maSach`
    );
    res.json(books.map(row => ({
      maSach: row.maSach,
      tenSach: row.tenSach,
      soLuongTong: Number(row.soLuongTong),
      soLuongCon: Number(row.soLuongCon),
      copyTotal: Number(row.copyTotal),
      copyAvailable: Number(row.copyAvailable),
      lechTong: Number(row.soLuongTong) - Number(row.copyTotal),
      lechCon: Number(row.soLuongCon) - Number(row.copyAvailable)
    })));
  });

  router.post('/stock-check', async (req, res) => {
    const id = code(req.body?.maSach, 'sách');
    const [[book]] = await pool.execute('SELECT soLuongCon,soLuongTong FROM Sach WHERE maSach=?', [id]);
    if (!book) throw new HttpError(404, 'Không tìm thấy sách.');
    const actual = Number(req.body?.soLuongThucTe);
    const note = typeof req.body?.ghiChu === 'string' ? req.body.ghiChu.trim().slice(0, 255) : null;
    const adjust = req.body?.dieuChinh === true;
    if (!Number.isSafeInteger(actual) || actual < 0) throw new HttpError(400, 'Số lượng thực tế không hợp lệ.');
    const onLoan = Number(book.soLuongTong) - Number(book.soLuongCon);
    if (adjust && actual < onLoan) throw new HttpError(409, 'Số lượng thực tế không thể nhỏ hơn số đang mượn.');
    await transaction(pool, async db => {
      if (adjust) {
        await db.execute('UPDATE Sach SET soLuongCon=? WHERE maSach=?', [actual, id]);
      }
      await db.execute(
        'INSERT INTO KiemKeKho(maSach,soLuongHeThong,soLuongThucTe,chenhLech,ghiChu,ngayKiemKe,maThuThu) VALUES (?,?,?,?,?,?,?)',
        [id, book.soLuongCon, actual, actual - book.soLuongCon, note, today(), req.user.maND]
      );
    });
    await logAction(pool, req.user.maND, 'STOCK_CHECK', 'Sach', id, { actual, note, adjust });
    res.json({ maSach: id, soLuongHeThong: Number(book.soLuongCon), soLuongThucTe: actual });
  });

  router.get('/lost-reports', async (req, res) => {
    const status = req.query.trangThai === 'DA_XAC_MINH' ? 'DA_XAC_MINH' : 'CHO_XAC_MINH';
    const [rows] = await pool.execute(
      `SELECT b.maBaoCao,b.maPhieu,b.maSach,b.maBanSao,b.loai,b.moTa,b.tienDenBu,b.ngayBaoCao,b.trangThai,b.maNguoiBaoCao,b.maThuThu,b.ngayXacMinh
       FROM BaoCaoMatHong b WHERE b.trangThai=? ORDER BY b.maBaoCao DESC`,
      [status]
    );
    res.json(rows);
  });

  router.post('/loans/:id/report-lost', async (req, res) => {
    res.json(await reportLost(pool, req.user.maND, req.params.id, req.body || {}, today()));
  });

  router.post('/loans/:id/verify-lost', async (req, res) => {
    res.json(await verifyLostReport(pool, req.user.maND, req.params.id, req.body || {}, today()));
  });

  router.post('/loans/:id/resolve-lost', async (req, res) => {
    res.json(await resolveLost(pool, req.user.maND, req.params.id, req.body?.tienDenBu));
  });

  router.post('/loans/lock-overdue', async (req, res) => {
    res.json(await lockOverdueReaders(pool, today()));
  });

  // Quản lý bản sao - thủ thư phụ trách kho
  router.get('/copies', async (req, res) => {
    const book = req.query.maSach ? code(req.query.maSach, 'sách') : null;
    const [rows] = await pool.execute(
      `SELECT maBanSao,maSach,viTri,tinhTrang,trangThai,ngayNhap,ghiChu
       FROM BanSao ${book ? 'WHERE maSach=?' : ''} ORDER BY maBanSao`,
      book ? [book] : []
    );
    res.json(rows);
  });
  router.post('/copies', async (req, res) => {
    const input = req.body || {};
    const bookId = code(input.maSach, 'sách');
    const [[book]] = await pool.execute('SELECT maSach FROM Sach WHERE maSach=?', [bookId]);
    if (!book) throw new HttpError(404, 'Không tìm thấy sách.');
    const copyId = input.maBanSao ? code(input.maBanSao, 'bản sao') : 'BC' + randomBytes(4).toString('hex').toUpperCase();
    const condition = ['TOT','HU_HONG','MAT'].includes(input.tinhTrang) ? input.tinhTrang : 'TOT';
    const status = ['SAN_CO','DANG_MUON','THANH_LY'].includes(input.trangThai) ? input.trangThai : 'SAN_CO';
    const location = optionalText(input.viTri, 40);
    const note = optionalText(input.ghiChu, 255);
    try {
      await pool.execute(
        'INSERT INTO BanSao(maBanSao,maSach,viTri,tinhTrang,trangThai,ngayNhap,ghiChu) VALUES (?,?,?,?,?,?,?)',
        [copyId, bookId, location, condition, status, input.ngayNhap || null, note]
      );
      await logAction(pool, req.user.maND, 'CREATE', 'BanSao', copyId, { maSach: bookId });
      res.status(201).json({ maBanSao: copyId });
    } catch (error) {
      if (conflict(error)) throw new HttpError(409, 'Mã bản sao đã tồn tại.');
      throw error;
    }
  });
  router.put('/copies/:id', async (req, res) => {
    const id = code(req.params.id, 'bản sao');
    const [[existing]] = await pool.execute('SELECT maBanSao FROM BanSao WHERE maBanSao=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy bản sao.');
    const input = req.body || {};
    const condition = ['TOT','HU_HONG','MAT'].includes(input.tinhTrang) ? input.tinhTrang : null;
    const status = ['SAN_CO','DANG_MUON','THANH_LY'].includes(input.trangThai) ? input.trangThai : null;
    const location = optionalText(input.viTri, 40);
    const note = optionalText(input.ghiChu, 255);
    await pool.execute(
      'UPDATE BanSao SET tinhTrang=COALESCE(?,tinhTrang), trangThai=COALESCE(?,trangThai), viTri=COALESCE(?,viTri), ghiChu=COALESCE(?,ghiChu) WHERE maBanSao=?',
      [condition, status, location, note, id]
    );
    await logAction(pool, req.user.maND, 'UPDATE', 'BanSao', id, input);
    res.json({ maBanSao: id });
  });
  router.delete('/copies/:id', async (req, res) => {
    const id = code(req.params.id, 'bản sao');
    const [result] = await pool.execute('DELETE FROM BanSao WHERE maBanSao=?', [id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy bản sao.');
    await logAction(pool, req.user.maND, 'DELETE', 'BanSao', id);
    res.sendStatus(204);
  });

  api.use(router);
}
