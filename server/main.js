import { assertConfig, config } from './config.js';
import { makePool } from './db/index.js';
import { createApp } from './app.js';
import { cleanupExpiredSessions } from './modules/auth/index.js';
import { startOutboxWorker } from './shared/events/consumer.js';

assertConfig();
const pool = makePool();

try {
  await pool.query('SELECT 1 FROM PhienDangNhap LIMIT 1');
} catch (error) {
  console.error('Không kết nối được MySQL hoặc chưa chạy npm run db:setup.');
  console.error(error.message);
  await pool.end();
  process.exit(1);
}

const server = createApp(pool).listen(config.port, config.host, () => {
  console.log(`Quầy thư viện: http://${config.host}:${config.port}`);
});

const cleanup = setInterval(() => {
  cleanupExpiredSessions(pool).catch(error => console.error('Dọn phiên lỗi:', error.message));
}, config.sessionCleanupMinutes * 60 * 1000);
cleanup.unref();

const outboxWorker = startOutboxWorker(pool, {}, 5000);
outboxWorker.unref();

function stop() {
  clearInterval(cleanup);
  clearInterval(outboxWorker);
  server.close(async () => {
    await pool.end();
  });
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
