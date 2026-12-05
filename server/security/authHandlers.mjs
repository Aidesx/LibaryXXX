// Handler thuần (không phụ thuộc Express) để dễ unit test.
import { promisify } from 'node:util';
import { issueCaptcha, consumeCaptcha } from './verification.mjs';
import { csrfToken } from './csrf.mjs';

export function createAuthHandlers({ service, now = Date.now }) {
  const regenerate = (req) => promisify(req.session.regenerate.bind(req.session))();

  return {
    captcha(req, res) {
      const { question, record } = issueCaptcha(now());
      req.session.captcha = record;
      res.status(200).json({ question });
    },

    async login(req, res) {
      const { username, password, captcha } = req.body ?? {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        return res.status(400).json({ error: 'Thiếu tên đăng nhập hoặc mật khẩu' });
      }
      if (service.captchaRequired(username)) {
        const ok = consumeCaptcha(req.session.captcha, captcha, now());
        req.session.captcha = null; // dùng một lần
        if (!ok) return res.status(400).json({ error: 'Mã xác nhận không đúng', code: 'CAPTCHA_INVALID', captchaRequired: true });
      }
      const result = await service.login({ username, password, ip: req.ip });
      if (!result.ok) {
        if (result.code === 'LOCKED') {
          res.set?.('Retry-After', String(result.retryAfterSec));
          return res.status(429).json({ error: 'Tài khoản tạm khóa do đăng nhập sai nhiều lần', retryAfterSec: result.retryAfterSec });
        }
        return res.status(401).json({ error: 'Sai tên đăng nhập hoặc mật khẩu', captchaRequired: service.captchaRequired(username) });
      }
      await regenerate(req); // chống session fixation
      req.session.user = result.user;
      return res.status(200).json({ user: result.user, csrfToken: csrfToken(req) });
    },

    async register(req, res) {
      const b = req.body ?? {};
      const ok = consumeCaptcha(req.session.captcha, b.captcha, now());
      req.session.captcha = null;
      if (!ok) return res.status(400).json({ error: 'Mã xác nhận không đúng', code: 'CAPTCHA_INVALID' });
      const result = await service.register(b);
      if (result.ok) return res.status(201).json({ user: result.user });
      if (result.code === 'USERNAME_TAKEN') return res.status(409).json({ error: 'Tên đăng nhập đã tồn tại' });
      return res.status(400).json({ error: 'Dữ liệu không hợp lệ', details: result.errors });
    },

    logout(req, res) {
      req.session.destroy(() => {
        res.clearCookie('sid');
        res.status(200).json({ ok: true });
      });
    },

    me(req, res) {
      res.status(200).json({ user: req.session.user });
    },
  };
}
