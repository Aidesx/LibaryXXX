import express from 'express';
import { transaction } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { positiveId } from '../../validation.js';
import { createLoanFromHold, detail } from '../loans/index.js';
import {
  ACTIVE_HOLD_SQL,
  HOLD_STATUS_LABELS,
  rejectHoldInTransaction
} from './service.js';

export function registerCirculationHolds(api, pool, today) {
  const router = express.Router();
  router.use((req, res, next) => {
    if (['ADMIN', 'THU_THU'].includes(req.user?.vaiTro)) return next();
    next(new HttpError(403, 'Chức năng này chỉ dành cho nhân viên thư viện.'));
  });

  router.get('/holds', async (req, res) => {
    const [rows] = await pool.execute(
      `SELECT h.maYeuCauGiu,h.maDG,d.tenTrenThe,h.maSach,s.tenSach,t.tenTG,h.trangThai,h.ngayYeuCau,h.hanNhanSach
       FROM YeuCauGiuSach h
       JOIN DocGia d USING(maDG)
       JOIN Sach s USING(maSach)
       JOIN TacGia t USING(maTG)
       WHERE h.trangThai IN ${ACTIVE_HOLD_SQL}
       ORDER BY FIELD(h.trangThai,'SAN_SANG','CHO_SACH'),h.ngayYeuCau,h.maYeuCauGiu`
    );
    res.json(rows.map(row => ({ ...row, trangThaiText: HOLD_STATUS_LABELS[row.trangThai] })));
  });

  router.post('/holds/:id/checkout', async (req, res) => {
    const id = positiveId(req.params.id, 'yêu cầu giữ sách');
    const loan = await createLoanFromHold(pool, req.user.maND, id, today());
    const receipt = await transaction(pool, db => detail(db, loan.maPhieu, today()));
    res.status(loan.created ? 201 : 200).json(receipt);
  });

  router.post('/holds/:id/reject', async (req, res) => {
    const id = positiveId(req.params.id, 'yêu cầu giữ sách');
    await transaction(pool, db => rejectHoldInTransaction(db, id, today()));
    res.sendStatus(204);
  });

  api.use(router);
}
