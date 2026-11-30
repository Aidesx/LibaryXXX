import { randomBytes } from 'node:crypto';
import { HttpError } from '../../errors.js';
import { transaction } from '../../db/index.js';
import { config } from '../../config.js';
import { createRateLimiter } from '../../rate-limit.js';
import { password, readerUsername, text, code } from '../../validation.js';
import { hashPassword, createEmailVerificationToken } from '../auth/index.js';
import { recordEvent } from '../../shared/events/outbox.js';

const catalogQuery = `SELECT s.maSach,s.tenSach,s.isbn,s.moTa,s.namXuatBan,s.viTriKe,s.anhBia,s.soLuongTong,s.soLuongCon,
    t.tenTG,l.tenTL,n.tenNXB,COALESCE(g.soLuongGiu,0) AS soLuongGiu,
    s.soLuongCon-COALESCE(g.soLuongGiu,0) AS soLuongKhaDung
  FROM Sach s
  JOIN TacGia t USING(maTG)
  JOIN TheLoai l USING(maTL)
  LEFT JOIN NhaXuatBan n USING(maNXB)
  LEFT JOIN (
    SELECT maSach,COUNT(*) AS soLuongGiu
    FROM YeuCauGiuSach
    WHERE trangThai='SAN_SANG'
    GROUP BY maSach
  ) g USING(maSach)`;

function readerId() {
  return 'DG' + randomBytes(8).toString('hex').toUpperCase();
}

const registrationLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: config.registerPerHour,
  message: 'Bạn đã tạo quá nhiều tài khoản trong thời gian ngắn. Vui lòng thử lại sau.'
});

function rateLimit(req) {
  registrationLimiter(req.ip || req.socket.remoteAddress || 'unknown');
}

export function registerPublic(api, pool) {
  api.get('/catalog/categories', async (req, res) => {
    const [rows] = await pool.execute('SELECT maTL,tenTL FROM TheLoai ORDER BY tenTL');
    res.json(rows);
  });

  api.get('/catalog', async (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().slice(0, 100) : '';
    const author = typeof req.query.author === 'string' ? req.query.author.trim().slice(0, 120) : '';
    const publisher = typeof req.query.publisher === 'string' ? req.query.publisher.trim().slice(0, 150) : '';
    const year = typeof req.query.year === 'string' ? req.query.year.trim().slice(0, 4) : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const conditions = [];
    const params = [];
    if (query) {
      conditions.push("LOCATE(?, CONCAT_WS(' ',s.maSach,s.tenSach,t.tenTG,l.tenTL,COALESCE(n.tenNXB,'')))>0");
      params.push(query);
    }
    if (category) { conditions.push('l.tenTL=?'); params.push(category); }
    if (author) { conditions.push('t.tenTG=?'); params.push(author); }
    if (publisher) { conditions.push('n.tenNXB=?'); params.push(publisher); }
    if (year) { conditions.push('s.namXuatBan=?'); params.push(Number(year)); }
    if (status === 'available') { conditions.push('s.soLuongCon-COALESCE(g.soLuongGiu,0) > 0'); }
    if (status === 'out') { conditions.push('s.soLuongCon-COALESCE(g.soLuongGiu,0) <= 0'); }
    const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : '';
    const [rows] = await pool.execute(
      catalogQuery + where + ' ORDER BY s.tenSach,s.maSach LIMIT 200',
      params
    );
    res.json(rows);
  });

  api.get('/info', async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const allowed = ['TIN_TUC','NOI_QUY','GIO_MO_CUA','FAQ','LIEN_HE','BANNER'];
    if (type && !allowed.includes(type)) throw new HttpError(400, 'Loại thông tin không hợp lệ.');
    const [rows] = await pool.execute(
      `SELECT maTin,tieuDe,noiDung,loai,ngayDang FROM TinTuc WHERE hienThi=1 ${type ? 'AND loai=?' : ''} ORDER BY ngayDang DESC, maTin DESC`,
      type ? [type] : []
    );
    res.json(rows);
  });

  api.get('/catalog/new', async (req, res) => {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 6));
    const [rows] = await pool.execute(
      catalogQuery + ' ORDER BY s.maSach DESC LIMIT ?',
      [limit]
    );
    res.json(rows);
  });

  api.get('/catalog/popular', async (req, res) => {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 6));
    const [rows] = await pool.execute(
      `SELECT s.maSach,s.tenSach,s.isbn,s.moTa,s.namXuatBan,s.viTriKe,s.anhBia,s.soLuongTong,s.soLuongCon,
        t.tenTG,l.tenTL,n.tenNXB,COALESCE(g.soLuongGiu,0) AS soLuongGiu,
        s.soLuongCon-COALESCE(g.soLuongGiu,0) AS soLuongKhaDung,
        COUNT(c.maSach) AS luotMuon
      FROM Sach s
      JOIN TacGia t USING(maTG)
      JOIN TheLoai l USING(maTL)
      LEFT JOIN NhaXuatBan n USING(maNXB)
      LEFT JOIN ChiTietPhieuMuon c ON c.maSach=s.maSach
      LEFT JOIN (SELECT maSach,COUNT(*) AS soLuongGiu FROM YeuCauGiuSach WHERE trangThai='SAN_SANG' GROUP BY maSach) g ON g.maSach=s.maSach
      GROUP BY s.maSach,s.tenSach,s.isbn,s.moTa,s.namXuatBan,s.viTriKe,s.anhBia,s.soLuongTong,s.soLuongCon,t.tenTG,l.tenTL,n.tenNXB,g.soLuongGiu
      ORDER BY luotMuon DESC, s.tenSach LIMIT ?`,
      [limit]
    );
    res.json(rows);
  });

  api.get('/reviews', async (req, res) => {
    const id = code(req.query.maSach, 'sách');
    const [rows] = await pool.execute(
      `SELECT r.maDanhGia,r.maDG,d.tenTrenThe,r.diem,r.noiDung,r.ngayDanhGia
       FROM DanhGia r JOIN DocGia d USING(maDG) WHERE r.maSach=? AND r.trangThai='DA_DUYET' ORDER BY r.ngayDanhGia DESC`,
      [id]
    );
    res.json(rows);
  });

  api.get('/catalog/:code', async (req, res) => {
    const id = code(req.params.code, 'sách');
    const [[book]] = await pool.execute(catalogQuery + ' WHERE s.maSach=?', [id]);
    if (!book) throw new HttpError(404, 'Không tìm thấy sách.');
    res.json(book);
  });

  api.post('/register', async (req, res) => {
    rateLimit(req);
    const input = req.body || {};
    const name = text(input.hoTen, 'họ tên', 120);
    const username = readerUsername(input.tenDangNhap);
    const rawPassword = password(input.matKhau);
    const email = input.email ? String(input.email).trim().slice(0, 255) : '';
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'Email không hợp lệ.');
    const hash = await hashPassword(rawPassword);
    const maDG = readerId();
    try {
      const { maND, token } = await transaction(pool, async db => {
        const [created] = await db.execute(
          "INSERT INTO NguoiDung(tenDangNhap,matKhauBam,hoTen,vaiTro,email) VALUES(?,?,?,'DOC_GIA',?)",
          [username, hash, name, email]
        );
        await db.execute(
          "INSERT INTO DocGia(maDG,maND,tenTrenThe,trangThaiThe) VALUES(?,?,?,'HOAT_DONG')",
          [maDG, created.insertId, name]
        );
        await recordEvent(db, {
          type: 'ReaderRegistered',
          aggregateType: 'Reader',
          aggregateId: maDG,
          payload: { maDG, maND: created.insertId, hoTen: name }
        });
        const verificationToken = await createEmailVerificationToken(db, created.insertId, email);
        return { maND: created.insertId, token: verificationToken };
      });
      console.log('[sendCode] register verify for', email, ':', token);
      const payload = { maND, maDG, hoTen: name, vaiTro: 'DOC_GIA' };
      if (process.env.NODE_ENV !== 'production') payload.verificationToken = token;
      res.status(201).json(payload);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Tên đăng nhập hoặc email đã được sử dụng.');
      throw error;
    }
  });
}
