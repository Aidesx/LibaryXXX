import express from 'express';
import { HttpError } from '../../errors.js';
import { transaction } from '../../db/index.js';
import { positiveId } from '../../validation.js';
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
      'SELECT maDG,tenTrenThe,trangThaiThe,anhDaiDien FROM DocGia WHERE maND=?' + (lock ? ' FOR UPDATE' : ''),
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
    const avatar = input.anhDaiDien === '' || input.anhDaiDien == null ? null : String(input.anhDaiDien).trim().slice(0, 255);
    await transaction(pool, async db => {
      const card = await member(db, req.user.maND, true);
      await db.execute('UPDATE DocGia SET tenTrenThe=?,anhDaiDien=? WHERE maDG=?', [name, avatar, card.maDG]);
    });
    res.json(await member(pool, req.user.maND));
  });

  router.get('/loans', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      `SELECT p.maPhieu,p.ngayMuon,p.ngayHenTra,p.mucPhatNgay,c.maSach,s.tenSach,c.ngayTra,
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

  router.get('/holds', async (req, res) => {
    const card = await member(pool, req.user.maND);
    const [rows] = await pool.execute(
      `SELECT h.maYeuCauGiu,h.maSach,s.tenSach,t.tenTG,h.trangThai,h.ngayYeuCau,h.maPhieu,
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
      await cancelHoldInTransaction(db, id, card.maDG);
    });
    res.sendStatus(204);
  });

  api.use('/reader', router);
}
