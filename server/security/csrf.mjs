// CSRF: token lưu trong session, client gửi lại qua header X-CSRF-Token.
import { randomBytes, timingSafeEqual } from 'node:crypto';

export function csrfToken(req) {
  if (!req.session) throw new Error('Cần session middleware trước CSRF');
  if (!req.session.csrfToken) req.session.csrfToken = randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

export function csrfProtection({ ignoreMethods = ['GET', 'HEAD', 'OPTIONS'] } = {}) {
  return (req, res, next) => {
    if (ignoreMethods.includes(req.method)) return next();
    const expected = req.session?.csrfToken;
    const got = req.headers['x-csrf-token'];
    if (typeof expected === 'string' && typeof got === 'string' && got.length === expected.length &&
        timingSafeEqual(Buffer.from(got), Buffer.from(expected))) return next();
    return res.status(403).json({ error: 'CSRF token không hợp lệ' });
  };
}
