function integer(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} phải là số nguyên từ ${min} đến ${max}.`);
  }
  return value;
}

function boolean(name, fallback = false) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

export const config = Object.freeze({
  env: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  host: process.env.HOST || '127.0.0.1',
  port: integer('PORT', 3100, 1, 65535),
  trustProxy: boolean('TRUST_PROXY'),
  sessionHours: integer('SESSION_HOURS', 8, 1, 168),
  sessionCleanupMinutes: integer('SESSION_CLEANUP_MINUTES', 60, 5, 1440),
  loanPeriodDays: integer('LOAN_PERIOD_DAYS', 14, 1, 14),
  dailyFineRate: integer('DAILY_FINE_RATE', 2000, 0, 1000000),
  businessTimeZone: process.env.BUSINESS_TIMEZONE || 'Asia/Ho_Chi_Minh',
  loginMaxAttempts: integer('LOGIN_MAX_ATTEMPTS', 20, 3, 1000),
  loginWindowMinutes: integer('LOGIN_WINDOW_MINUTES', 15, 1, 1440),
  registerPerHour: integer('REGISTER_PER_HOUR', 12, 1, 1000),
  dbConnectionLimit: integer('DB_CONNECTION_LIMIT', 12, 1, 100),
  dbConnectTimeoutMs: integer('DB_CONNECT_TIMEOUT_MS', 10000, 1000, 60000),
  transactionRetries: integer('TRANSACTION_RETRIES', 3, 1, 10)
});

export function assertConfig() {
  const missing = ['DB_NAME', 'DB_USER'].filter(name => !process.env[name]);
  if (missing.length) {
    throw new Error('Thiếu cấu hình MySQL trong .env: ' + missing.join(', '));
  }
}
