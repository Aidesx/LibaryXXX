import express from 'express';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { businessDay } from './db/index.js';
import { HttpError } from './errors.js';
import { registerAuth } from './modules/auth/index.js';
import { registerAdmin } from './modules/admin/index.js';
import { registerPublic } from './modules/public/index.js';
import { registerReaderPortal } from './modules/reader-portal/index.js';
import { registerCirculationHolds } from './modules/holds/routes.js';
import { registerCirculation } from './modules/loans/routes.js';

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
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) {
      throw new HttpError(403, 'Nguồn yêu cầu không hợp lệ.');
    }
    next();
  }, express.json({ limit: '24kb' }));

  // Thứ tự có chủ đích: route công khai trước, middleware xác thực của auth
  // đăng ký trước các router cần đăng nhập.
  registerPublic(api, pool);
  registerAuth(api, pool);
  registerReaderPortal(api, pool, today);
  registerAdmin(api, pool, today);
  registerCirculationHolds(api, pool, today);
  registerCirculation(api, pool, today);

  api.use((req, res) => res.status(404).json({ message: 'Không tìm thấy chức năng.' }));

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

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) return res.status(error.status).json({ message: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ message: 'Dữ liệu JSON không hợp lệ.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ message: 'Yêu cầu quá lớn.' });
    console.error(error.stack || error);
    res.status(500).json({ message: 'Có lỗi khi xử lý. Vui lòng thử lại.' });
  });
  return app;
}
