import express from 'express';
import pino from 'pino';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { businessDay } from './db/index.js';
import { HttpError } from './errors.js';
import { registerAuth } from './modules/auth/index.js';
import { registerUploads } from './modules/uploads/index.js';
import { registerAdmin } from './modules/admin/index.js';
import { registerPublic } from './modules/public/index.js';
import { registerReaderPortal } from './modules/reader-portal/index.js';
import { registerCirculationHolds } from './modules/holds/routes.js';
import { registerCirculation } from './modules/loans/routes.js';
import { isRestoring } from './shared/maintenance.js';

function sameOrigin(req) {
  const origin = req.get('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === req.get('Host');
  } catch {
    return false;
  }
}

export function createApp(pool, today = businessDay) {
  const app = express();
  const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  const metrics = { requests: 0, errors: 0 };
  app.use((req, res, next) => {
    const requestId = req.get('x-request-id') || Math.random().toString(36).slice(2) + Date.now().toString(36);
    req.requestId = requestId;
    res.set('x-request-id', requestId);
    metrics.requests += 1;
    res.on('finish', () => {
      if (res.statusCode >= 400) metrics.errors += 1;
      logger.info({ requestId, method: req.method, url: req.originalUrl, status: res.statusCode }, 'request');
    });
    next();
  });

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) {
      throw new HttpError(403, 'Nguồn yêu cầu không hợp lệ.');
    }
    next();
  }, express.json({ limit: '24kb' }));

  api.use((req, res, next) => {
    if (isRestoring()) throw new HttpError(503, 'Hệ thống đang bảo trì phục hồi dữ liệu. Vui lòng thử lại sau.');
    next();
  });

  // Thứ tự có chủ đích: route công khai trước, middleware xác thực của auth
  // đăng ký trước các router cần đăng nhập.
  registerPublic(api, pool);
  registerAuth(api, pool);
  registerUploads(api, pool);
  registerReaderPortal(api, pool, today);
  registerAdmin(api, pool, today);
  registerCirculationHolds(api, pool, today);
  registerCirculation(api, pool, today);

  api.use((req, res) => res.status(404).json({ message: 'Không tìm thấy chức năng.' }));

  app.get('/metrics', (req, res) => {
    const ip = req.ip || req.socket?.remoteAddress || '';
    const privateRanges = ['127.', '::1', '10.', '192.168.', '172.16.', '172.17.', '172.18.', '172.19.', '172.20.', '172.21.', '172.22.', '172.23.', '172.24.', '172.25.', '172.26.', '172.27.', '172.28.', '172.29.', '172.30.', '172.31.', '169.254.'];
    const internal = privateRanges.some(range => ip.startsWith(range));
    if (!internal) {
      return res.status(403).json({ message: 'Chức năng này chỉ dành cho nội bộ.' });
    }
    res.type('text/plain').send(
      '# HELP http_requests_total Total HTTP requests\\n' +
      '# TYPE http_requests_total counter\\n' +
      'http_requests_total ' + metrics.requests + '\\n' +
      '# HELP http_errors_total Total HTTP errors\\n' +
      '# TYPE http_errors_total counter\\n' +
      'http_errors_total ' + metrics.errors + '\\n'
    );
  });

  app.get('/health', async (req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.get('/icons.svg', (req, res) => {
    res.sendFile(fileURLToPath(new URL('../node_modules/@coreui/icons/sprites/free.svg', import.meta.url)));
  });
  app.use(express.static(fileURLToPath(new URL('../public/', import.meta.url))));

  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || /\.[a-z0-9]+$/i.test(req.path)) return next();
    res.sendFile(fileURLToPath(new URL('../public/index.html', import.meta.url)));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) {
      const body = { message: error.message };
      if (error.retryAfter != null) body.retryAfter = error.retryAfter;
      if (error.code) body.code = error.code;
      return res.status(error.status).json(body);
    }
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Dữ liệu JSON không hợp lệ.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Yêu cầu quá lớn.' });
    logger.error({ err: error }, 'request failed');
    res.status(500).json({ message: 'Có lỗi khi xử lý. Vui lòng thử lại.' });
  });
  return app;
}
