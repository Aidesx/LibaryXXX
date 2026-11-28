import express from 'express';
import { transaction } from '../../db/index.js';
import { HttpError } from '../../errors.js';
import { searchText } from '../../validation.js';
import { reader } from '../readers/index.js';
import { books } from '../catalog/index.js';
import { approveLoan, cancelLoan, createLoan, detail, handoverLoan, list, rejectLoan, returnBooks, rules } from './index.js';

function staffOnly(req, res, next) {
  if (['ADMIN', 'THU_THU'].includes(req.user?.vaiTro)) return next();
  next(new HttpError(403, 'Chức năng này chỉ dành cho nhân viên thư viện.'));
}

export function registerCirculation(api, pool, today) {
  const router = express.Router();
  router.use(staffOnly);

  router.get('/rules', (req, res) => res.json(rules(today())));

  router.get('/readers/:code', async (req, res) => {
    res.json(await reader(pool, req.params.code));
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
    if (!/^[1-9]\d{0,19}$/.test(id)) return next(new HttpError(400, 'Mã phiếu không hợp lệ.'));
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

  api.use(router);
}
