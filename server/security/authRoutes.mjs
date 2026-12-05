import { Router } from 'express';
import { createAuthHandlers } from './authHandlers.mjs';
import { requireAuth } from './rbac.mjs';
import { rateLimit } from './rateLimit.mjs';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function createAuthRouter({ service }) {
  const h = createAuthHandlers({ service });
  const r = Router();
  const strict = rateLimit({ windowMs: 60_000, max: 10 });
  r.get('/captcha', strict, h.captcha);
  r.post('/login', strict, wrap(h.login));
  r.post('/register', strict, wrap(h.register));
  r.post('/logout', requireAuth, h.logout);
  r.get('/me', requireAuth, h.me);
  return r;
}
