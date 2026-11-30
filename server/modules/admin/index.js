import express from 'express';
import { randomBytes } from 'node:crypto';
import { HttpError } from '../../errors.js';
import { transaction } from '../../db/index.js';
import {
  code,
  number,
  optionalText,
  password,
  positiveId,
  readerStatus,
  role,
  searchText,
  staffUsername,
  text,
  safeImageUrl
} from '../../validation.js';
import { hashPassword } from '../auth/index.js';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { recordEvent } from '../../shared/events/outbox.js';
import { clearSystemConfigCache } from '../../shared/config/system.js';
import { logAction } from '../../shared/audit/index.js';
import { setRestoring } from '../../shared/maintenance.js';

const conflict = error => error?.code === 'ER_DUP_ENTRY';
const referenced = error => error?.code === 'ER_ROW_IS_REFERENCED_2' || error?.errno === 1451;

async function metadataId(db, table, column, name) {
  if (!name) return null;
  const ids = { TheLoai: 'maTL', TacGia: 'maTG', NhaXuatBan: 'maNXB' };
  const id = ids[table];
  const [[existing]] = await db.execute(`SELECT ${id} FROM ${table} WHERE ${column}=? ORDER BY ${id} LIMIT 1`, [name]);
  if (existing) return existing[id];
  try {
    const [result] = await db.execute(`INSERT INTO ${table}(${column}) VALUES (?)`, [name]);
    return result.insertId;
  } catch (error) {
    if (!conflict(error)) throw error;
    const [[row]] = await db.execute(`SELECT ${id} FROM ${table} WHERE ${column}=? ORDER BY ${id} LIMIT 1`, [name]);
    return row[id];
  }
}

function bookInput(input) {
  return {
    maSach: code(input.maSach, 'sách'),
    tenSach: text(input.tenSach, 'tên sách', 200),
    isbn: optionalText(input.isbn, 20),
    anhBia: optionalText(input.anhBia, 255),
    tenTL: text(input.tenTL, 'thể loại', 100),
    tenTG: text(input.tenTG, 'tác giả', 120),
    tenNXB: optionalText(input.tenNXB, 150),
    namXuatBan: input.namXuatBan === '' || input.namXuatBan == null
      ? null
      : number(String(input.namXuatBan).slice(0, 4), 'năm xuất bản', 1000, 9999),
    viTriKe: optionalText(input.viTriKe, 40),
    soLuongTong: number(input.soLuongTong, 'tổng số lượng', 1, 100000)
  };
}

async function setBook(db, item) {
  const maTL = await metadataId(db, 'TheLoai', 'tenTL', item.tenTL);
  const maTG = await metadataId(db, 'TacGia', 'tenTG', item.tenTG);
  const maNXB = await metadataId(db, 'NhaXuatBan', 'tenNXB', item.tenNXB);
  return { maTL, maTG, maNXB };
}

function listLimit(value) {
  return number(value ?? 500, 'giới hạn danh sách', 1, 1000);
}

async function listBooks(db, query, limit) {
  const [rows] = await db.execute(
    `SELECT s.maSach,s.tenSach,s.isbn,s.anhBia,s.namXuatBan,s.viTriKe,s.soLuongTong,s.soLuongCon,
      COALESCE(g.soLuongGiu,0) AS soLuongGiu,l.tenTL,t.tenTG,n.tenNXB
     FROM Sach s JOIN TheLoai l USING(maTL) JOIN TacGia t USING(maTG)
     LEFT JOIN NhaXuatBan n USING(maNXB)
     LEFT JOIN (
       SELECT maSach,COUNT(*) AS soLuongGiu FROM YeuCauGiuSach
       WHERE trangThai='SAN_SANG' GROUP BY maSach
     ) g USING(maSach)
     WHERE (?='' OR LOCATE(?,CONCAT_WS(' ',s.maSach,s.tenSach,t.tenTG,l.tenTL,COALESCE(n.tenNXB,'')))>0)
     ORDER BY s.maSach LIMIT ?`,
    [query, query, limit]
  );
  return rows;
}

async function createBook(db, input) {
  if (!input.maSach) input = { ...input, maSach: 'S' + randomBytes(4).toString('hex').toUpperCase() };
  const item = bookInput(input);
  const meta = await setBook(db, item);
  await db.execute(
    `INSERT INTO Sach(maSach,tenSach,isbn,anhBia,maTL,maTG,maNXB,namXuatBan,viTriKe,soLuongTong,soLuongCon)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    [item.maSach, item.tenSach, item.isbn, item.anhBia, meta.maTL, meta.maTG, meta.maNXB, item.namXuatBan, item.viTriKe, item.soLuongTong, item.soLuongTong]
  );
  await recordEvent(db, {
    type: 'BookCreated',
    aggregateType: 'Book',
    aggregateId: item.maSach,
    payload: { maSach: item.maSach }
  });
  return item.maSach;
}

async function updateBook(db, id, input) {
  const [[exists]] = await db.execute('SELECT maSach FROM Sach WHERE maSach=?', [id]);
  if (!exists) throw new HttpError(404, 'Không tìm thấy sách.');
  const item = bookInput({ ...input, maSach: id });
  const [[current]] = await db.execute(
    'SELECT soLuongTong,soLuongCon FROM Sach WHERE maSach=? FOR UPDATE',
    [id]
  );
  if (!current) throw new HttpError(404, 'Không tìm thấy sách.');
  const onLoan = Number(current.soLuongTong) - Number(current.soLuongCon);
  const [[reservedRow]] = await db.execute(
    "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai='SAN_SANG'",
    [id]
  );
  const reserved = Number(reservedRow.total);
  const minimum = onLoan + reserved;
  if (item.soLuongTong < minimum) {
    throw new HttpError(
      409,
      `Không thể giảm tổng số thấp hơn ${minimum} cuốn (${onLoan} đang mượn, ${reserved} đang giữ cho độc giả).`
    );
  }
  const meta = await setBook(db, item);
  await db.execute(
    'UPDATE Sach SET tenSach=?,isbn=?,anhBia=?,maTL=?,maTG=?,maNXB=?,namXuatBan=?,viTriKe=?,soLuongTong=?,soLuongCon=? WHERE maSach=?',
    [item.tenSach, item.isbn, item.anhBia, meta.maTL, meta.maTG, meta.maNXB, item.namXuatBan, item.viTriKe, item.soLuongTong, item.soLuongTong - onLoan, id]
  );
  await recordEvent(db, {
    type: 'BookUpdated',
    aggregateType: 'Book',
    aggregateId: id,
    payload: { maSach: id }
  });
  await recordEvent(db, {
    type: 'BookAvailabilityChanged',
    aggregateType: 'Book',
    aggregateId: id,
    payload: { maSach: id }
  });
  return id;
}

async function protectLastAdmin(db, id, actor) {
  if (Number(id) === Number(actor)) {
    throw new HttpError(409, 'Không thể tự xóa hoặc hạ quyền tài khoản đang đăng nhập.');
  }
  const [admins] = await db.execute("SELECT maND FROM NguoiDung WHERE vaiTro='ADMIN' FOR UPDATE");
  if (admins.length <= 1 && Number(admins[0]?.maND) === Number(id)) {
    throw new HttpError(409, 'Phải giữ lại ít nhất một tài khoản Admin.');
  }
}

export function registerAdmin(api, pool, today) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (req.user?.vaiTro === 'ADMIN') return next();
    next(new HttpError(403, 'Chức năng này chỉ dành cho Admin.'));
  });

  router.get('/overview', async (req, res) => {
    const [[books]] = await pool.execute('SELECT COUNT(*) AS total FROM Sach');
    const [[readers]] = await pool.execute("SELECT COUNT(*) AS total FROM DocGia WHERE trangThaiThe='HOAT_DONG'");
    const [[staff]] = await pool.execute("SELECT COUNT(*) AS total FROM NguoiDung WHERE vaiTro IN ('ADMIN','THU_THU')");
    const [[loans]] = await pool.execute(
      'SELECT COUNT(DISTINCT p.maPhieu) AS total FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu) WHERE c.ngayTra IS NULL'
    );
    const [[holds]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE trangThai IN ('CHO_SACH','SAN_SANG')"
    );
    res.json({
      books: Number(books.total),
      readers: Number(readers.total),
      staff: Number(staff.total),
      openLoans: Number(loans.total),
      activeHolds: Number(holds.total)
    });
  });

  router.get('/books', async (req, res) => {
    res.json(await listBooks(pool, searchText(req.query.q), listLimit(req.query.limit)));
  });

  router.post('/books/import', async (req, res) => {
    const items = Array.isArray(req.body?.books) ? req.body.books : [];
    const results = { created: 0, skipped: 0, errors: [] };
    for (let i = 0; i < items.length; i += 1) {
      const raw = items[i];
      try {
        const id = await transaction(pool, db => createBook(db, raw || {}));
        await logAction(pool, req.user.maND, 'IMPORT', 'Sach', id, raw || {});
        results.created += 1;
      } catch (error) {
        results.skipped += 1;
        results.errors.push({ row: i + 1, maSach: raw?.maSach, message: error.message });
      }
    }
    res.json(results);
  });

  router.get('/books/export', async (req, res) => {
    const rows = await listBooks(pool, '', 1000);
    const header = 'maSach,tenSach,isbn,tenTG,tenTL,tenNXB,namXuatBan,viTriKe,soLuongTong,soLuongCon';
    const lines = rows.map(row => [
      row.maSach, row.tenSach, row.isbn || '', row.tenTG, row.tenTL, row.tenNXB || '', row.namXuatBan || '', row.viTriKe || '', row.soLuongTong, row.soLuongCon
    ].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','));
    res.type('text/csv').send([header, ...lines].join('\n'));
  });

  router.post('/books', async (req, res) => {
    const provided = req.body?.maSach;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const body = { ...(req.body || {}) };
        if (!provided) body.maSach = 'S' + randomBytes(4).toString('hex').toUpperCase();
        const id = await transaction(pool, db => createBook(db, body));
        await logAction(pool, req.user.maND, 'CREATE', 'Sach', id, req.body || {});
        return res.status(201).json({ maSach: id });
      } catch (error) {
        if (conflict(error) && !provided) continue;
        if (conflict(error)) throw new HttpError(409, 'Mã sách này đã tồn tại.');
        throw error;
      }
    }
    throw new HttpError(409, 'Không thể tạo mã sách tự động. Vui lòng thử lại.');
  });

  router.put('/books/:code', async (req, res) => {
    const id = code(req.params.code, 'sách');
    await transaction(pool, db => updateBook(db, id, req.body || {}));
    await logAction(pool, req.user.maND, 'UPDATE', 'Sach', id, req.body || {});
    res.json({ maSach: id });
  });

  router.delete('/books/:code', async (req, res) => {
    const id = code(req.params.code, 'sách');
    const [[active]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maSach=? AND trangThai IN ('CHO_SACH','SAN_SANG')",
      [id]
    );
    if (Number(active.total)) {
      throw new HttpError(409, 'Không thể xóa sách đang có yêu cầu giữ. Hãy xử lý các yêu cầu trước.');
    }
    try {
      const [result] = await pool.execute('DELETE FROM Sach WHERE maSach=?', [id]);
      if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy sách.');
      await logAction(pool, req.user.maND, 'DELETE', 'Sach', id);
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) {
        throw new HttpError(409, 'Không thể xóa sách đã có lịch sử mượn hoặc yêu cầu giữ sách.');
      }
      throw error;
    }
  });

  router.get('/readers', async (req, res) => {
    const query = searchText(req.query.q);
    const limit = listLimit(req.query.limit);
    const [rows] = await pool.execute(
      `SELECT d.maDG,d.tenTrenThe,d.trangThaiThe,d.lyDoKhoa,d.anhDaiDien,COUNT(DISTINCT p.maPhieu) AS soPhieu
       FROM DocGia d LEFT JOIN PhieuMuon p USING(maDG)
       WHERE (?='' OR LOCATE(?,CONCAT_WS(' ',d.maDG,d.tenTrenThe))>0)
       GROUP BY d.maDG ORDER BY d.maDG LIMIT ?`,
      [query, query, limit]
    );
    res.json(rows);
  });

  router.get('/readers/:code', async (req, res) => {
    const id = code(req.params.code, 'thẻ');
    const [[reader]] = await pool.execute(
      'SELECT maDG,tenTrenThe,trangThaiThe,lyDoKhoa,anhDaiDien FROM DocGia WHERE maDG=?',
      [id]
    );
    if (!reader) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
    const [loans] = await pool.execute(
      `SELECT p.maPhieu,p.ngayMuon,p.ngayHenTra,
        COUNT(c.maSach) AS soCuon,COUNT(c.ngayTra) AS daTra,
        CASE WHEN COUNT(c.maSach)=COUNT(c.ngayTra) THEN 'DA_TRA'
             WHEN p.ngayHenTra<? THEN 'QUA_HAN' ELSE 'DANG_MUON' END AS trangThai
       FROM PhieuMuon p JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.maDG=? GROUP BY p.maPhieu ORDER BY p.maPhieu DESC`,
      [today(), id]
    );
    res.json({ ...reader, loans });
  });

  router.post('/readers', async (req, res) => {
    const input = req.body || {};
    const provided = input.maDG;
    const id = provided ? code(provided, 'thẻ') : 'DG' + randomBytes(4).toString('hex').toUpperCase();
    const name = text(input.tenTrenThe, 'tên độc giả', 120);
    const status = input.trangThaiThe ? readerStatus(input.trangThaiThe) : 'HOAT_DONG';
    const avatar = safeImageUrl(input.anhDaiDien, 255);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const currentId = provided ? id : 'DG' + randomBytes(4).toString('hex').toUpperCase();
      try {
        await pool.execute(
          'INSERT INTO DocGia(maDG,tenTrenThe,trangThaiThe,anhDaiDien) VALUES (?,?,?,?)',
          [currentId, name, status, avatar]
        );
        return res.status(201).json({ maDG: currentId });
      } catch (error) {
        if (conflict(error) && !provided) continue;
        if (conflict(error)) throw new HttpError(409, 'Mã thẻ đã tồn tại.');
        throw error;
      }
    }
    throw new HttpError(409, 'Không thể tạo mã thẻ tự động. Vui lòng thử lại.');
  });

  router.put('/readers/:code', async (req, res) => {
    const id = code(req.params.code, 'thẻ');
    const [[existing]] = await pool.execute('SELECT maDG FROM DocGia WHERE maDG=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
    const input = req.body || {};
    const name = text(input.tenTrenThe, 'tên độc giả', 120);
    const status = readerStatus(input.trangThaiThe);
    const avatar = safeImageUrl(input.anhDaiDien, 255);
    const reason = optionalText(input.lyDoKhoa, 255);
    await pool.execute('UPDATE DocGia SET tenTrenThe=?,trangThaiThe=?,anhDaiDien=?,lyDoKhoa=? WHERE maDG=?', [name, status, avatar, status === 'KHOA' ? reason : null, id]);
    await logAction(pool, req.user.maND, 'UPDATE', 'DocGia', id, { tenTrenThe: name, trangThaiThe: status, lyDoKhoa: status === 'KHOA' ? reason : null });
    res.json({ maDG: id, trangThaiThe: status, lyDoKhoa: status === 'KHOA' ? reason : null });
  });

  router.delete('/readers/:code', async (req, res) => {
    const id = code(req.params.code, 'thẻ');
    try {
      await transaction(pool, async db => {
        const [[card]] = await db.execute('SELECT maDG,maND FROM DocGia WHERE maDG=? FOR UPDATE', [id]);
        if (!card) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
        const [[loans]] = await db.execute('SELECT COUNT(*) AS total FROM PhieuMuon WHERE maDG=?', [id]);
        if (Number(loans.total)) {
          throw new HttpError(409, 'Không thể xóa thẻ đã có phiếu mượn. Hãy khóa thẻ nếu không còn sử dụng.');
        }
        const [[holds]] = await db.execute('SELECT COUNT(*) AS total FROM YeuCauGiuSach WHERE maDG=?', [id]);
        if (Number(holds.total)) {
          throw new HttpError(409, 'Không thể xóa thẻ đã có yêu cầu giữ sách. Hãy khóa thẻ nếu không còn sử dụng.');
        }
        await db.execute('DELETE FROM DocGia WHERE maDG=?', [id]);
        await logAction(db, req.user.maND, 'DELETE', 'DocGia', id);
        if (card.maND) {
          await db.execute("DELETE FROM NguoiDung WHERE maND=? AND vaiTro='DOC_GIA'", [card.maND]);
        }
      });
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) {
        throw new HttpError(409, 'Không thể xóa thẻ đã có dữ liệu liên quan. Hãy khóa thẻ nếu không còn sử dụng.');
      }
      throw error;
    }
  });

  router.get('/users', async (req, res) => {
    const query = searchText(req.query.q);
    const limit = listLimit(req.query.limit);
    const [rows] = await pool.execute(
      `SELECT maND,tenDangNhap,hoTen,vaiTro,anhDaiDien FROM NguoiDung
       WHERE vaiTro IN ('ADMIN','THU_THU')
         AND (?='' OR LOCATE(?,CONCAT_WS(' ',tenDangNhap,hoTen))>0)
       ORDER BY hoTen LIMIT ?`,
      [query, query, limit]
    );
    res.json(rows);
  });

  router.post('/users', async (req, res) => {
    const input = req.body || {};
    const username = staffUsername(input.tenDangNhap);
    const name = text(input.hoTen, 'họ tên', 120);
    const userRole = role(input.vaiTro);
    const rawPassword = password(input.matKhau);
    const avatar = safeImageUrl(input.anhDaiDien, 255);
    try {
      const [result] = await pool.execute(
        'INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro,anhDaiDien) VALUES (?,?,?,?,?)',
        [username, await hashPassword(rawPassword), name, userRole, avatar]
      );
      await logAction(pool, req.user.maND, 'CREATE', 'NguoiDung', result.insertId, { tenDangNhap: username, vaiTro: userRole });
      res.status(201).json({ maND: result.insertId });
    } catch (error) {
      if (conflict(error)) throw new HttpError(409, 'Tên đăng nhập đã được sử dụng.');
      throw error;
    }
  });

  router.put('/users/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tài khoản');
    const [[target]] = await pool.execute("SELECT maND,vaiTro FROM NguoiDung WHERE maND=? AND vaiTro IN ('ADMIN','THU_THU')", [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy tài khoản nhân viên.');
    const input = req.body || {};
    const username = staffUsername(input.tenDangNhap);
    const name = text(input.hoTen, 'họ tên', 120);
    const userRole = role(input.vaiTro);
    const rawPassword = input.matKhau === '' || input.matKhau == null ? null : password(input.matKhau);
    const avatar = safeImageUrl(input.anhDaiDien, 255);
    try {
      await transaction(pool, async db => {
        const [[existing]] = await db.execute('SELECT vaiTro FROM NguoiDung WHERE maND=? FOR UPDATE', [id]);
        if (!existing || !['ADMIN', 'THU_THU'].includes(existing.vaiTro)) {
          throw new HttpError(404, 'Không tìm thấy tài khoản nhân viên.');
        }
        if (existing.vaiTro === 'ADMIN' && userRole !== 'ADMIN') {
          await protectLastAdmin(db, id, req.user.maND);
        }
        const hash = rawPassword ? await hashPassword(rawPassword) : null;
        await db.execute(
          'UPDATE NguoiDung SET tenDangNhap=?,hoTen=?,vaiTro=?,matKhauBam=COALESCE(?,matKhauBam),anhDaiDien=? WHERE maND=?',
          [username, name, userRole, hash, avatar, id]
        );
      });
      await logAction(pool, req.user.maND, 'UPDATE', 'NguoiDung', id, { tenDangNhap: username, vaiTro: userRole });
      res.json({ maND: id });
    } catch (error) {
      if (conflict(error)) throw new HttpError(409, 'Tên đăng nhập đã được sử dụng.');
      throw error;
    }
  });

  router.delete('/users/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tài khoản');
    if (id === Number(req.user.maND)) {
      throw new HttpError(409, 'Không thể xóa tài khoản đang đăng nhập.');
    }
    try {
      await transaction(pool, async db => {
        const [[existing]] = await db.execute('SELECT vaiTro FROM NguoiDung WHERE maND=? FOR UPDATE', [id]);
        if (!existing || !['ADMIN', 'THU_THU'].includes(existing.vaiTro)) {
          throw new HttpError(404, 'Không tìm thấy tài khoản nhân viên.');
        }
        if (existing.vaiTro === 'ADMIN') await protectLastAdmin(db, id, req.user.maND);
        const [result] = await db.execute('DELETE FROM NguoiDung WHERE maND=?', [id]);
        if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy tài khoản.');
        await logAction(db, req.user.maND, 'DELETE', 'NguoiDung', id);
      });
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) {
        throw new HttpError(409, 'Tài khoản đã tham gia giao dịch lịch sử và không thể xóa.');
      }
      throw error;
    }
  });

  router.get('/authors', async (req, res) => {
    const [rows] = await pool.execute('SELECT maTG,tenTG,moTa,anhDaiDien,ngaySinh,website FROM TacGia ORDER BY tenTG');
    res.json(rows);
  });
  router.post('/authors', async (req, res) => {
    const name = text(req.body?.tenTG, 'tên tác giả', 120);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const birthDate = optionalText(req.body?.ngaySinh, 10);
    const website = optionalText(req.body?.website, 255);
    const id = await metadataId(pool, 'TacGia', 'tenTG', name);
    await pool.execute('UPDATE TacGia SET moTa=?,anhDaiDien=?,ngaySinh=?,website=? WHERE maTG=?', [description, avatar, birthDate, website, id]);
    await logAction(pool, req.user.maND, 'CREATE', 'TacGia', id, { tenTG: name });
    res.status(201).json({ maTG: id, tenTG: name, moTa: description, anhDaiDien: avatar, ngaySinh: birthDate, website });
  });
  router.put('/authors/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tác giả');
    const [[target]] = await pool.execute('SELECT maTG FROM TacGia WHERE maTG=?', [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy tác giả.');
    const name = text(req.body?.tenTG, 'tên tác giả', 120);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const birthDate = optionalText(req.body?.ngaySinh, 10);
    const website = optionalText(req.body?.website, 255);
    const [result] = await pool.execute('UPDATE TacGia SET tenTG=?,moTa=?,anhDaiDien=?,ngaySinh=?,website=? WHERE maTG=?', [name, description, avatar, birthDate, website, id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy tác giả.');
    await logAction(pool, req.user.maND, 'UPDATE', 'TacGia', id, { tenTG: name });
    res.json({ maTG: id, tenTG: name, moTa: description, anhDaiDien: avatar, ngaySinh: birthDate, website });
  });
  router.get('/genres', async (req, res) => {
    const [rows] = await pool.execute('SELECT maTL,tenTL,moTa FROM TheLoai ORDER BY tenTL');
    res.json(rows);
  });
  router.post('/genres', async (req, res) => {
    const name = text(req.body?.tenTL, 'tên thể loại', 100);
    const description = optionalText(req.body?.moTa, 4000);
    const id = await metadataId(pool, 'TheLoai', 'tenTL', name);
    await pool.execute('UPDATE TheLoai SET moTa=? WHERE maTL=?', [description, id]);
    await logAction(pool, req.user.maND, 'CREATE', 'TheLoai', id, { tenTL: name });
    res.status(201).json({ maTL: id, tenTL: name, moTa: description });
  });
  router.put('/genres/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'thể loại');
    const [[target]] = await pool.execute('SELECT maTL FROM TheLoai WHERE maTL=?', [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy thể loại.');
    const name = text(req.body?.tenTL, 'tên thể loại', 100);
    const description = optionalText(req.body?.moTa, 4000);
    const [result] = await pool.execute('UPDATE TheLoai SET tenTL=?,moTa=? WHERE maTL=?', [name, description, id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy thể loại.');
    await logAction(pool, req.user.maND, 'UPDATE', 'TheLoai', id, { tenTL: name });
    res.json({ maTL: id, tenTL: name, moTa: description });
  });
  router.get('/publishers', async (req, res) => {
    const [rows] = await pool.execute('SELECT maNXB,tenNXB,moTa,anhDaiDien,website,diaChi FROM NhaXuatBan ORDER BY tenNXB');
    res.json(rows);
  });
  router.post('/publishers', async (req, res) => {
    const name = text(req.body?.tenNXB, 'tên nhà xuất bản', 150);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const website = optionalText(req.body?.website, 255);
    const address = optionalText(req.body?.diaChi, 255);
    const id = await metadataId(pool, 'NhaXuatBan', 'tenNXB', name);
    await pool.execute('UPDATE NhaXuatBan SET moTa=?,anhDaiDien=?,website=?,diaChi=? WHERE maNXB=?', [description, avatar, website, address, id]);
    await logAction(pool, req.user.maND, 'CREATE', 'NhaXuatBan', id, { tenNXB: name });
    res.status(201).json({ maNXB: id, tenNXB: name, moTa: description, anhDaiDien: avatar, website, diaChi: address });
  });
  router.put('/publishers/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'nhà xuất bản');
    const [[target]] = await pool.execute('SELECT maNXB FROM NhaXuatBan WHERE maNXB=?', [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy nhà xuất bản.');
    const name = text(req.body?.tenNXB, 'tên nhà xuất bản', 150);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const website = optionalText(req.body?.website, 255);
    const address = optionalText(req.body?.diaChi, 255);
    const [result] = await pool.execute('UPDATE NhaXuatBan SET tenNXB=?,moTa=?,anhDaiDien=?,website=?,diaChi=? WHERE maNXB=?', [name, description, avatar, website, address, id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy nhà xuất bản.');
    await logAction(pool, req.user.maND, 'UPDATE', 'NhaXuatBan', id, { tenNXB: name });
    res.json({ maNXB: id, tenNXB: name, moTa: description, anhDaiDien: avatar, website, diaChi: address });
  });
  router.delete('/authors/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tác giả');
    try {
      const [result] = await pool.execute('DELETE FROM TacGia WHERE maTG=?', [id]);
      if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy tác giả.');
      await logAction(pool, req.user.maND, 'DELETE', 'TacGia', id);
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) throw new HttpError(409, 'Tác giả đã được dùng trong sách, không thể xóa.');
      throw error;
    }
  });
  router.delete('/genres/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'thể loại');
    try {
      const [result] = await pool.execute('DELETE FROM TheLoai WHERE maTL=?', [id]);
      if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy thể loại.');
      await logAction(pool, req.user.maND, 'DELETE', 'TheLoai', id);
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) throw new HttpError(409, 'Thể loại đã được dùng trong sách, không thể xóa.');
      throw error;
    }
  });
  router.delete('/publishers/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'nhà xuất bản');
    try {
      const [result] = await pool.execute('DELETE FROM NhaXuatBan WHERE maNXB=?', [id]);
      if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy nhà xuất bản.');
      await logAction(pool, req.user.maND, 'DELETE', 'NhaXuatBan', id);
      res.sendStatus(204);
    } catch (error) {
      if (referenced(error)) throw new HttpError(409, 'Nhà xuất bản đã được dùng trong sách, không thể xóa.');
      throw error;
    }
  });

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
    res.json({ maBanSao: id });
  });
  router.delete('/copies/:id', async (req, res) => {
    const id = code(req.params.id, 'bản sao');
    const [result] = await pool.execute('DELETE FROM BanSao WHERE maBanSao=?', [id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy bản sao.');
    await logAction(pool, req.user.maND, 'DELETE', 'BanSao', id);
    res.sendStatus(204);
  });

  router.get('/config', async (req, res) => {
    const [rows] = await pool.execute('SELECT khoa,giaTri,moTa FROM CauHinh ORDER BY khoa');
    res.json(rows);
  });
  router.put('/config/:key', async (req, res) => {
    const key = String(req.params.key || '').trim();
    if (!key) throw new HttpError(400, 'Khóa cấu hình không hợp lệ.');
    const [[target]] = await pool.execute('SELECT khoa FROM CauHinh WHERE khoa=?', [key]);
    if (!target) throw new HttpError(404, 'Không tìm thấy cấu hình.');
    const value = String(req.body?.giaTri ?? '').trim();
    if (!value) throw new HttpError(400, 'Giá trị cấu hình không hợp lệ.');
    const [result] = await pool.execute('UPDATE CauHinh SET giaTri=? WHERE khoa=?', [value, key]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy cấu hình.');
    clearSystemConfigCache();
    await logAction(pool, req.user.maND, 'UPDATE', 'CauHinh', key, { giaTri: value });
    res.json({ khoa: key, giaTri: value });
  });

  router.get('/audit', async (req, res) => {
    const action = searchText(req.query.action);
    const entity = searchText(req.query.entity);
    const limit = listLimit(req.query.limit);
    const [rows] = await pool.execute(
      `SELECT a.maNhatKy,a.hanhDong,a.doiTuong,a.maDoiTuong,a.chiTiet,a.thoiGian,u.hoTen,u.tenDangNhap
       FROM NhatKyThaoTac a LEFT JOIN NguoiDung u USING(maND)
       WHERE (?='' OR a.hanhDong=?) AND (?='' OR a.doiTuong=?)
       ORDER BY a.maNhatKy DESC LIMIT ?`,
      [action, action, entity, entity, limit]
    );
    res.json(rows);
  });

  router.get('/news', async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const allowed = ['TIN_TUC','NOI_QUY','GIO_MO_CUA','FAQ','LIEN_HE','BANNER'];
    if (type && !allowed.includes(type)) throw new HttpError(400, 'Loại thông tin không hợp lệ.');
    const [rows] = await pool.execute(
      `SELECT maTin,tieuDe,noiDung,loai,hienThi,ngayDang,maND FROM TinTuc ${type ? 'WHERE loai=?' : ''} ORDER BY maTin DESC`,
      type ? [type] : []
    );
    res.json(rows);
  });
  router.post('/news', async (req, res) => {
    const input = req.body || {};
    const title = text(input.tieuDe, 'tiêu đề', 200);
    const content = text(input.noiDung, 'nội dung', 10000);
    const type = ['TIN_TUC','NOI_QUY','GIO_MO_CUA','FAQ','LIEN_HE','BANNER'].includes(input.loai) ? input.loai : 'TIN_TUC';
    const visible = input.hienThi === false ? 0 : 1;
    const date = input.ngayDang || new Date().toISOString().slice(0, 10);
    const [result] = await pool.execute(
      'INSERT INTO TinTuc(tieuDe,noiDung,loai,hienThi,ngayDang,maND) VALUES (?,?,?,?,?,?)',
      [title, content, type, visible, date, req.user.maND]
    );
    await logAction(pool, req.user.maND, 'CREATE', 'TinTuc', result.insertId, { tieuDe: title, loai: type });
    res.status(201).json({ maTin: result.insertId });
  });
  router.put('/news/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tin tức');
    const [[target]] = await pool.execute('SELECT maTin FROM TinTuc WHERE maTin=?', [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy nội dung.');
    const input = req.body || {};
    const title = text(input.tieuDe, 'tiêu đề', 200);
    const content = text(input.noiDung, 'nội dung', 10000);
    const type = ['TIN_TUC','NOI_QUY','GIO_MO_CUA','FAQ','LIEN_HE','BANNER'].includes(input.loai) ? input.loai : 'TIN_TUC';
    const visible = input.hienThi === false ? 0 : 1;
    const date = input.ngayDang || new Date().toISOString().slice(0, 10);
    const [result] = await pool.execute(
      'UPDATE TinTuc SET tieuDe=?,noiDung=?,loai=?,hienThi=?,ngayDang=? WHERE maTin=?',
      [title, content, type, visible, date, id]
    );
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy nội dung.');
    await logAction(pool, req.user.maND, 'UPDATE', 'TinTuc', id, { tieuDe: title, loai: type });
    res.json({ maTin: id });
  });
  router.delete('/news/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tin tức');
    const [result] = await pool.execute('DELETE FROM TinTuc WHERE maTin=?', [id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy nội dung.');
    await logAction(pool, req.user.maND, 'DELETE', 'TinTuc', id);
    res.sendStatus(204);
  });

    router.get('/backup', async (req, res) => {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const mysqldump = process.env.MYSQLDUMP_PATH || 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqldump.exe';
    const args = [
      '-h', process.env.DB_HOST || '127.0.0.1',
      '-P', String(process.env.DB_PORT || 3306),
      '-u', process.env.DB_USER,
      '--password=' + (process.env.DB_PASSWORD || ''),
      '--single-transaction',
      '--routines',
      process.env.DB_NAME
    ];
    const { stdout } = await exec(mysqldump, args, { maxBuffer: 50 * 1024 * 1024 });
    res.type('application/sql');
    res.set('Content-Disposition', 'attachment; filename="libaryxxx-backup.sql"');
    res.send(stdout);
  });

  router.get('/backups', async (req, res) => {
    const { readdir, stat } = await import('node:fs/promises');
    const path = await import('node:path');
    const dir = path.resolve('backups');
    let files = [];
    try {
      const names = await readdir(dir);
      for (const name of names.filter(n => n.endsWith('.sql'))) {
        const full = path.join(dir, name);
        const info = await stat(full);
        files.push({ filename: name, size: info.size, mtime: info.mtime });
      }
    } catch {}
    files.sort((a, b) => new Date(b.mtime) - new Date(a.mtime));
    res.json(files);
  });

  router.post('/restore', async (req, res) => {
    const confirm = String(req.body?.confirm || '').trim();
    const filename = String(req.body?.filename || '').trim();
    const pathMod = await import('node:path');
    if (confirm !== 'RESTORE') throw new HttpError(400, 'Cần xác nhận RESTORE để khôi phục.');
    if (!filename || filename !== pathMod.basename(filename) || !filename.endsWith('.sql')) {
      throw new HttpError(400, 'Tên file backup không hợp lệ.');
    }
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const { readFile, mkdir, writeFile } = await import('node:fs/promises');
    const exec = promisify(execFile);
    const dir = pathMod.resolve('backups');
    const full = pathMod.join(dir, filename);
    let sql;
    try { sql = await readFile(full, 'utf8'); } catch { throw new HttpError(404, 'Không tìm thấy file backup.'); }

    setRestoring(true);
    try {
      const mysqldump = process.env.MYSQLDUMP_PATH || 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqldump.exe';
      const dumpArgs = ['-h', process.env.DB_HOST || '127.0.0.1', '-P', String(process.env.DB_PORT || 3306), '-u', process.env.DB_USER, '--password=' + (process.env.DB_PASSWORD || ''), '--single-transaction', '--routines', process.env.DB_NAME];
      const { stdout: pre } = await exec(mysqldump, dumpArgs, { maxBuffer: 50 * 1024 * 1024 });
      await mkdir(dir, { recursive: true });
      const preName = `pre-restore-${Date.now()}.sql`;
      await writeFile(pathMod.join(dir, preName), pre);

      const mysql = process.env.MYSQL_PATH || 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysql.exe';
      const mysqlArgs = ['-h', process.env.DB_HOST || '127.0.0.1', '-P', String(process.env.DB_PORT || 3306), '-u', process.env.DB_USER, '--password=' + (process.env.DB_PASSWORD || ''), process.env.DB_NAME];
      await exec(mysql, mysqlArgs, { input: sql, maxBuffer: 50 * 1024 * 1024 });
      // kiểm tra hậu restore
      await pool.execute('SELECT 1');
      await logAction(pool, req.user.maND, 'RESTORE', 'Database', filename, { preRestoreBackup: preName });
      res.json({ ok: true, restored: filename, preRestoreBackup: preName, verified: true });
    } finally {
      setRestoring(false);
    }
  });

router.get('/suggestions', async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT d.maDeXuat,d.tenSach,d.tenTG,d.lyDo,d.trangThai,d.ngayDeXuat,g.tenTrenThe,u.hoTen AS nguoiXuLy
       FROM DeXuatMua d JOIN DocGia g USING(maDG) LEFT JOIN NguoiDung u ON u.maND=d.maNDXuLy ORDER BY d.maDeXuat DESC`
    );
    res.json(rows);
  });
  router.put('/suggestions/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'đề xuất');
    const [[target]] = await pool.execute('SELECT maDeXuat FROM DeXuatMua WHERE maDeXuat=?', [id]);
    if (!target) throw new HttpError(404, 'Không tìm thấy đề xuất.');
    const status = ['CHO_XU_LY','DA_MUA','TU_CHOI'].includes(req.body?.trangThai) ? req.body.trangThai : 'CHO_XU_LY';
    const [result] = await pool.execute('UPDATE DeXuatMua SET trangThai=?,maNDXuLy=?,ngayXuLy=? WHERE maDeXuat=?', [status, req.user.maND, today(), id]);
    if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy đề xuất.');
    await logAction(pool, req.user.maND, 'UPDATE', 'DeXuatMua', id, { trangThai: status });
    res.json({ maDeXuat: id, trangThai: status });
  });

  router.get('/reviews', async (req, res) => {
    const status = ['CHO_DUYET','DA_DUYET','TU_CHOI'].includes(req.query.trangThai) ? req.query.trangThai : null;
    const [rows] = await pool.execute(
      `SELECT r.maDanhGia,r.maDG,d.tenTrenThe,r.maSach,s.tenSach,r.diem,r.noiDung,r.ngayDanhGia,r.trangThai,r.lyDoTuChoi,r.ngayDuyet
       FROM DanhGia r
       JOIN DocGia d USING(maDG)
       JOIN Sach s USING(maSach)
       ${status ? 'WHERE r.trangThai=?' : ''}
       ORDER BY FIELD(r.trangThai,'CHO_DUYET','TU_CHOI','DA_DUYET'), r.ngayDanhGia DESC, r.maDanhGia DESC
       LIMIT 200`,
      status ? [status] : []
    );
    res.json(rows);
  });
  router.put('/reviews/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'đánh giá');
    const [[existing]] = await pool.execute('SELECT maDanhGia FROM DanhGia WHERE maDanhGia=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy đánh giá.');
    const status = ['DA_DUYET','TU_CHOI'].includes(req.body?.trangThai) ? req.body.trangThai : null;
    if (!status) throw new HttpError(400, 'Trạng thái duyệt không hợp lệ.');
    const reason = optionalText(req.body?.lyDoTuChoi, 255);
    await pool.execute(
      'UPDATE DanhGia SET trangThai=?,lyDoTuChoi=?,ngayDuyet=? WHERE maDanhGia=?',
      [status, status === 'TU_CHOI' ? reason : null, today(), id]
    );
    await logAction(pool, req.user.maND, 'REVIEW_MODERATE', 'DanhGia', id, { trangThai: status, lyDoTuChoi: reason });
    res.json({ maDanhGia: id, trangThai: status });
  });

  router.get('/reports/overdue', async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT p.maPhieu,d.tenTrenThe,p.ngayHenTra,COUNT(c.maSach) AS soCuon
       FROM PhieuMuon p JOIN DocGia d USING(maDG) JOIN ChiTietPhieuMuon c USING(maPhieu)
       WHERE p.trangThaiPhieu IN ('DANG_MUON','QUA_HAN') AND p.ngayHenTra < CURDATE() AND c.ngayTra IS NULL
       GROUP BY p.maPhieu ORDER BY p.ngayHenTra`
    );
    res.json(rows);
  });

  router.get('/reports/top-books', async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT s.maSach,s.tenSach,t.tenTG,COUNT(c.maSach) AS luotMuon
       FROM Sach s JOIN TacGia t USING(maTG) LEFT JOIN ChiTietPhieuMuon c ON c.maSach=s.maSach
       GROUP BY s.maSach ORDER BY luotMuon DESC, s.tenSach LIMIT 10`
    );
    res.json(rows);
  });

  router.get('/reports/fines', async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT p.maPhieu,d.tenTrenThe,
        COALESCE((SELECT SUM(GREATEST(0,DATEDIFF(COALESCE(c.ngayTra,CURDATE()),p.ngayHenTra))*p.mucPhatNgay) FROM ChiTietPhieuMuon c WHERE c.maPhieu=p.maPhieu AND c.ngayTra IS NOT NULL),0) AS tongPhat,
        COALESCE((SELECT SUM(soTien) FROM ThanhToanPhat t WHERE t.maPhieu=p.maPhieu),0) AS daThanhToan
       FROM PhieuMuon p JOIN DocGia d USING(maDG)
       HAVING tongPhat > 0 ORDER BY tongPhat DESC`
    );
    res.json(rows.map(r => ({ ...r, conLai: Number(r.tongPhat) - Number(r.daThanhToan) })));
  });

  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

  router.post('/books/import-xlsx', upload.single('file'), async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Thiếu file.');
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const results = { created: 0, skipped: 0, errors: [] };
    for (let i = 0; i < rows.length; i += 1) {
      const raw = rows[i];
      const rowNum = i + 2; // header is row 1
      try {
        const item = {
          maSach: raw.maSach || raw['Mã sách'],
          tenSach: raw.tenSach || raw['Tên sách'],
          isbn: raw.isbn || raw.ISBN,
          tenTG: raw.tenTG || raw['Tác giả'],
          tenTL: raw.tenTL || raw['Thể loại'],
          tenNXB: raw.tenNXB || raw['Nhà xuất bản'],
          namXuatBan: raw.namXuatBan || raw['Năm xuất bản'],
          viTriKe: raw.viTriKe || raw['Vị trí kệ'],
          soLuongTong: raw.soLuongTong || raw['Tổng số'] || 1,
          moTa: raw.moTa || raw['Mô tả'],
          anhBia: raw.anhBia || raw['Ảnh bìa']
        };
        const id = await transaction(pool, db => createBook(db, item));
        await logAction(pool, req.user.maND, 'IMPORT_XLSX', 'Sach', id, item);
        results.created += 1;
      } catch (error) {
        results.skipped += 1;
        results.errors.push({ row: rowNum, maSach: raw?.maSach || raw?.['Mã sách'], message: error.message });
      }
    }
    res.json(results);
  });

  router.get('/books/export-xlsx', async (req, res) => {
    const rows = await listBooks(pool, '', 1000);
    const data = rows.map(row => ({
      'Mã sách': row.maSach,
      'Tên sách': row.tenSach,
      'ISBN': row.isbn || '',
      'Tác giả': row.tenTG,
      'Thể loại': row.tenTL,
      'Nhà xuất bản': row.tenNXB || '',
      'Năm xuất bản': row.namXuatBan || '',
      'Vị trí kệ': row.viTriKe || '',
      'Tổng số': row.soLuongTong,
      'Còn lại': row.soLuongCon,
      'Mô tả': row.moTa || '',
      'Ảnh bìa': row.anhBia || ''
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sach');
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', 'attachment; filename="books.xlsx"');
    res.send(buffer);
  });

  api.use('/admin', router);
}
