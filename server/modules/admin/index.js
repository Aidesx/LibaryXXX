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
  text
} from '../../validation.js';
import { hashPassword } from '../auth/index.js';
import { recordEvent } from '../../shared/events/outbox.js';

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
    `SELECT s.maSach,s.tenSach,s.isbn,s.namXuatBan,s.viTriKe,s.soLuongTong,s.soLuongCon,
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
    `INSERT INTO Sach(maSach,tenSach,isbn,maTL,maTG,maNXB,namXuatBan,viTriKe,soLuongTong,soLuongCon)
     VALUES(?,?,?,?,?,?,?,?,?,?)`,
    [item.maSach, item.tenSach, item.isbn, meta.maTL, meta.maTG, meta.maNXB, item.namXuatBan, item.viTriKe, item.soLuongTong, item.soLuongTong]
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
    'UPDATE Sach SET tenSach=?,isbn=?,maTL=?,maTG=?,maNXB=?,namXuatBan=?,viTriKe=?,soLuongTong=?,soLuongCon=? WHERE maSach=?',
    [item.tenSach, item.isbn, meta.maTL, meta.maTG, meta.maNXB, item.namXuatBan, item.viTriKe, item.soLuongTong, item.soLuongTong - onLoan, id]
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

  router.post('/books', async (req, res) => {
    const provided = req.body?.maSach;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const body = { ...(req.body || {}) };
        if (!provided) body.maSach = 'S' + randomBytes(4).toString('hex').toUpperCase();
        const id = await transaction(pool, db => createBook(db, body));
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
      `SELECT d.maDG,d.tenTrenThe,d.trangThaiThe,d.anhDaiDien,COUNT(DISTINCT p.maPhieu) AS soPhieu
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
      'SELECT maDG,tenTrenThe,trangThaiThe,anhDaiDien FROM DocGia WHERE maDG=?',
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
    const avatar = optionalText(input.anhDaiDien, 255);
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
    const input = req.body || {};
    const id = code(req.params.code, 'thẻ');
    const name = text(input.tenTrenThe, 'tên độc giả', 120);
    const status = readerStatus(input.trangThaiThe);
    const avatar = optionalText(input.anhDaiDien, 255);
    const [[existing]] = await pool.execute('SELECT maDG FROM DocGia WHERE maDG=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy thẻ độc giả.');
    await pool.execute('UPDATE DocGia SET tenTrenThe=?,trangThaiThe=?,anhDaiDien=? WHERE maDG=?', [name, status, avatar, id]);
    res.json({ maDG: id });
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
    const avatar = optionalText(input.anhDaiDien, 255);
    try {
      const [result] = await pool.execute(
        'INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro,anhDaiDien) VALUES (?,?,?,?,?)',
        [username, await hashPassword(rawPassword), name, userRole, avatar]
      );
      res.status(201).json({ maND: result.insertId });
    } catch (error) {
      if (conflict(error)) throw new HttpError(409, 'Tên đăng nhập đã được sử dụng.');
      throw error;
    }
  });

  router.put('/users/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tài khoản');
    const input = req.body || {};
    const username = staffUsername(input.tenDangNhap);
    const name = text(input.hoTen, 'họ tên', 120);
    const userRole = role(input.vaiTro);
    const rawPassword = input.matKhau === '' || input.matKhau == null ? null : password(input.matKhau);
    const avatar = optionalText(input.anhDaiDien, 255);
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
    const [rows] = await pool.execute('SELECT maTG,tenTG,moTa,anhDaiDien FROM TacGia ORDER BY tenTG');
    res.json(rows);
  });
  router.post('/authors', async (req, res) => {
    const name = text(req.body?.tenTG, 'tên tác giả', 120);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const id = await metadataId(pool, 'TacGia', 'tenTG', name);
    await pool.execute('UPDATE TacGia SET moTa=?,anhDaiDien=? WHERE maTG=?', [description, avatar, id]);
    res.status(201).json({ maTG: id, tenTG: name, moTa: description, anhDaiDien: avatar });
  });
  router.put('/authors/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tác giả');
    const name = text(req.body?.tenTG, 'tên tác giả', 120);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    await pool.execute('UPDATE TacGia SET tenTG=?,moTa=?,anhDaiDien=? WHERE maTG=?', [name, description, avatar, id]);
    res.json({ maTG: id, tenTG: name, moTa: description, anhDaiDien: avatar });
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
    res.status(201).json({ maTL: id, tenTL: name, moTa: description });
  });
  router.put('/genres/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'thể loại');
    const name = text(req.body?.tenTL, 'tên thể loại', 100);
    const description = optionalText(req.body?.moTa, 4000);
    await pool.execute('UPDATE TheLoai SET tenTL=?,moTa=? WHERE maTL=?', [name, description, id]);
    res.json({ maTL: id, tenTL: name, moTa: description });
  });
  router.get('/publishers', async (req, res) => {
    const [rows] = await pool.execute('SELECT maNXB,tenNXB,moTa,anhDaiDien,website FROM NhaXuatBan ORDER BY tenNXB');
    res.json(rows);
  });
  router.post('/publishers', async (req, res) => {
    const name = text(req.body?.tenNXB, 'tên nhà xuất bản', 150);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const website = optionalText(req.body?.website, 255);
    const id = await metadataId(pool, 'NhaXuatBan', 'tenNXB', name);
    await pool.execute('UPDATE NhaXuatBan SET moTa=?,anhDaiDien=?,website=? WHERE maNXB=?', [description, avatar, website, id]);
    res.status(201).json({ maNXB: id, tenNXB: name, moTa: description, anhDaiDien: avatar, website });
  });
  router.put('/publishers/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'nhà xuất bản');
    const name = text(req.body?.tenNXB, 'tên nhà xuất bản', 150);
    const description = optionalText(req.body?.moTa, 4000);
    const avatar = optionalText(req.body?.anhDaiDien, 255);
    const website = optionalText(req.body?.website, 255);
    await pool.execute('UPDATE NhaXuatBan SET tenNXB=?,moTa=?,anhDaiDien=?,website=? WHERE maNXB=?', [name, description, avatar, website, id]);
    res.json({ maNXB: id, tenNXB: name, moTa: description, anhDaiDien: avatar, website });
  });
  router.delete('/authors/:id', async (req, res) => {
    const id = positiveId(req.params.id, 'tác giả');
    try {
      const [result] = await pool.execute('DELETE FROM TacGia WHERE maTG=?', [id]);
      if (!result.affectedRows) throw new HttpError(404, 'Không tìm thấy tác giả.');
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
    const input = req.body || {};
    const condition = ['TOT','HU_HONG','MAT'].includes(input.tinhTrang) ? input.tinhTrang : null;
    const status = ['SAN_CO','DANG_MUON','THANH_LY'].includes(input.trangThai) ? input.trangThai : null;
    const location = optionalText(input.viTri, 40);
    const note = optionalText(input.ghiChu, 255);
    const [[existing]] = await pool.execute('SELECT maBanSao FROM BanSao WHERE maBanSao=?', [id]);
    if (!existing) throw new HttpError(404, 'Không tìm thấy bản sao.');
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
    res.sendStatus(204);
  });

  api.use('/admin', router);
}
