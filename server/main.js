import { assertConfig, config } from './config.js';
import pino from 'pino';
import { businessDay, makePool } from './db/index.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createApp } from './app.js';
import { cleanupExpiredSessions, cleanupExpiredTokens } from './modules/auth/index.js';
import { expireHolds } from './modules/holds/service.js';
import { startOutboxWorker } from './shared/events/consumer.js';
import { lockOverdueReaders } from './modules/loans/index.js';

assertConfig();
const logger = pino({ level: process.env.LOG_LEVEL || 'info' });
const pool = makePool();

try {
  await pool.query('SELECT 1 FROM PhienDangNhap LIMIT 1');
} catch (error) {
  logger.error('Không kết nối được MySQL hoặc chưa chạy npm run db:setup.');
  logger.error(error.message);
  await pool.end();
  process.exit(1);
}

const server = createApp(pool).listen(config.port, config.host, () => {
  console.log(`Quầy thư viện: http://${config.host}:${config.port}`);
});

const cleanup = setInterval(() => {
  cleanupExpiredSessions(pool).catch(error => logger.error({ err: error }, 'Dọn phiên lỗi'));
  cleanupExpiredTokens(pool).catch(error => logger.error({ err: error }, 'Dọn token lỗi'));
}, config.sessionCleanupMinutes * 60 * 1000);
cleanup.unref();

const holdExpiry = setInterval(() => {
  expireHolds(pool, businessDay()).catch(error => logger.error({ err: error }, 'Hết hạn giữ sách lỗi'));
}, 5 * 60 * 1000);
holdExpiry.unref();

const overdueLock = setInterval(() => {
  lockOverdueReaders(pool, businessDay()).catch(error => logger.error({ err: error }, 'Khóa phiếu quá hạn tự động'));
}, 6 * 60 * 60 * 1000);
overdueLock.unref();

const backupTimer = setInterval(() => { createBackup(); }, 24 * 60 * 60 * 1000);
backupTimer.unref();

const outboxWorker = startOutboxWorker(pool, {}, 5000);
outboxWorker.unref();

async function createBackup() {
  try {
    const exec = promisify(execFile);
    const mysqldump = process.env.MYSQLDUMP_PATH || 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysqldump.exe';
    const args = [
      '-h', process.env.DB_HOST || '127.0.0.1',
      '-P', String(process.env.DB_PORT || 3306),
      '-u', process.env.DB_USER,
      '--password=' + (process.env.DB_PASSWORD || ''),
      '--single-transaction',
      process.env.DB_NAME
    ];
    const { stdout } = await exec(mysqldump, args);
    const dir = path.join(process.cwd(), 'backups');
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, 'backup-' + businessDay() + '.sql');
    await writeFile(file, stdout);
    console.log('Backup created:', file);
  } catch (error) {
    logger.error({ err: error }, 'Backup error');
  }
}

function stop() {
  clearInterval(cleanup);
  clearInterval(outboxWorker);
  clearInterval(holdExpiry);
  clearInterval(overdueLock);
  clearInterval(backupTimer);
  server.close(async () => {
    await pool.end();
  });
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
