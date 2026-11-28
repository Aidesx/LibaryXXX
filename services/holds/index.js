import express from 'express';
import { makePool } from '../../server/db/index.js';
import { businessDay } from '../../server/db/index.js';
import { registerAuth } from '../../server/modules/auth/index.js';
import { registerCirculationHolds } from '../../server/modules/holds/routes.js';

const port = Number(process.env.HOLDS_PORT || 3103);
const host = process.env.HOST || '127.0.0.1';
const pool = makePool();

function sameOrigin(req) {
  const origin = req.get('Origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.get('Host'); } catch { return false; }
}

const app = express();
app.disable('x-powered-by');
const api = express.Router();
app.use('/api', api);
api.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) {
    return res.status(403).json({ message: 'Nguồn yêu cầu không hợp lệ.' });
  }
  next();
}, express.json({ limit: '24kb' }));
registerAuth(api, pool);
registerCirculationHolds(api, pool, businessDay);
api.use((req, res) => res.status(404).json({ message: 'Không tìm thấy chức năng.' }));

app.get('/health', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, service: 'holds' }); }
  catch { res.status(503).json({ ok: false }); }
});

const server = app.listen(port, host, () => console.log(`Holds service: http://${host}:${port}`));
function stop() { server.close(async () => await pool.end()); }
process.on('SIGTERM', stop);
process.on('SIGINT', stop);