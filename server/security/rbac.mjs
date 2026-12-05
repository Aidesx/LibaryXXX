// Phân quyền theo vai trò (RBAC). Giá trị role phải khớp cột `role` trong DB.
export const ROLES = Object.freeze({ ADMIN: 'admin', LIBRARIAN: 'thuthu', READER: 'docgia' });

export const PERMISSIONS = Object.freeze({
  [ROLES.ADMIN]: ['*'],
  [ROLES.LIBRARIAN]: ['books:read', 'readers:read', 'loans:manage', 'reservations:manage', 'fines:manage'],
  [ROLES.READER]: ['books:read', 'reservations:create', 'loans:read_own', 'fines:read_own'],
});

export function can(role, permission) {
  const list = PERMISSIONS[role];
  return Array.isArray(list) && (list.includes('*') || list.includes(permission));
}

const deny = (res, status, error) => res.status(status).json({ error });

export function requireAuth(req, res, next) {
  if (!req.session?.user) return deny(res, 401, 'Chưa đăng nhập');
  return next();
}

export function requireRole(...roles) {
  return (req, res, next) => {
    const user = req.session?.user;
    if (!user) return deny(res, 401, 'Chưa đăng nhập');
    if (!roles.includes(user.role)) return deny(res, 403, 'Không đủ quyền truy cập');
    return next();
  };
}

export function requirePermission(permission) {
  return (req, res, next) => {
    const user = req.session?.user;
    if (!user) return deny(res, 401, 'Chưa đăng nhập');
    if (!can(user.role, permission)) return deny(res, 403, 'Không đủ quyền truy cập');
    return next();
  };
}

// Chống IDOR: độc giả chỉ được xem dữ liệu của chính mình; nhân viên xem được tất cả.
export function isOwnerOrStaff(user, ownerId) {
  return !!user && (user.role === ROLES.ADMIN || user.role === ROLES.LIBRARIAN || String(user.id) === String(ownerId));
}
