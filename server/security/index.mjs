// Gắn toàn bộ lớp bảo mật vào app Express.
// Cần: npm i express-session   (production nên thêm store, vd: express-mysql-session)
import express from 'express';
import session from 'express-session';
import { securityHeaders } from './headers.mjs';
import { rateLimit } from './rateLimit.mjs';
import { csrfProtection, csrfToken } from './csrf.mjs';
import { createAuthService } from './authService.mjs';
import { createUserRepo } from './userRepo.mjs';
import { createAuthRouter } from './authRoutes.mjs';

export function applySecurity(app, { pool, sessionSecret, isProd = process.env.NODE_ENV === 'production', sessionStore }) {
  if (!sessionSecret || sessionSecret.length < 32) throw new Error('SESSION_SECRET phải dài ít nhất 32 ký tự');
  app.disable('x-powered-by');
  if (isProd) app.set('trust proxy', 1);

  app.use(securityHeaders({ hsts: isProd }));
  app.use(express.json({ limit: '100kb' }));
  app.use(session({
    name: 'sid', secret: sessionSecret, resave: false, saveUninitialized: false, store: sessionStore,
    cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 2 * 60 * 60 * 1000 },
  }));
  app.use('/api', rateLimit({ windowMs: 60_000, max: 300 }));
  app.get('/api/csrf-token', (req, res) => res.json({ csrfToken: csrfToken(req) }));
  app.use('/api', csrfProtection());

  const service = createAuthService({ users: createUserRepo(pool) });
  app.use('/api/auth', createAuthRouter({ service }));
  return { service };
}
