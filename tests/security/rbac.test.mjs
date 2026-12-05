import test from 'node:test';
import assert from 'node:assert/strict';
import { can, requireAuth, requireRole, requirePermission, isOwnerOrStaff, ROLES } from '../../server/security/rbac.mjs';
import { fakeRes } from './helpers.mjs';

const run = (mw, user) => { const res = fakeRes(); let called = false; mw({ session: { user } }, res, () => { called = true; }); return { res, called }; };

test('requireAuth: 401 khi chưa đăng nhập', () => {
  const r = run(requireAuth, undefined);
  assert.equal(r.res.statusCode, 401); assert.equal(r.called, false);
});
test('requireRole: đúng vai trò đi tiếp, sai vai trò 403', () => {
  assert.equal(run(requireRole(ROLES.ADMIN), { role: 'admin' }).called, true);
  const r = run(requireRole(ROLES.ADMIN), { role: 'docgia' });
  assert.equal(r.res.statusCode, 403); assert.equal(r.called, false);
  assert.equal(run(requireRole(ROLES.ADMIN), undefined).res.statusCode, 401);
});
test('quyền theo vai trò', () => {
  assert.equal(can('admin', 'anything'), true);
  assert.equal(can('thuthu', 'loans:manage'), true);
  assert.equal(can('docgia', 'loans:manage'), false);
  assert.equal(can('khong-co', 'books:read'), false);
  assert.equal(run(requirePermission('loans:manage'), { role: 'docgia' }).res.statusCode, 403);
});
test('chống IDOR', () => {
  assert.equal(isOwnerOrStaff({ id: 5, role: 'docgia' }, '5'), true);
  assert.equal(isOwnerOrStaff({ id: 5, role: 'docgia' }, 6), false);
  assert.equal(isOwnerOrStaff({ id: 1, role: 'thuthu' }, 6), true);
  assert.equal(isOwnerOrStaff(null, 6), false);
});
