import mysql from 'mysql2/promise';
import { config } from '../config.js';

export function makePool(database = process.env.DB_NAME, options = {}) {
  const host = options.host || process.env.DB_HOST || '127.0.0.1';
  const port = Number(options.port || process.env.DB_PORT || 3306);
  const user = options.user || process.env.DB_USER;
  const password = options.password != null ? options.password : process.env.DB_PASSWORD;
  if (!database || !user) throw new Error('Thiếu cấu hình MySQL trong .env');
  const pool = mysql.createPool({
    host,
    port,
    user,
    password,
    database,
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectionLimit: options.connectionLimit || config.dbConnectionLimit,
    connectTimeout: config.dbConnectTimeoutMs,
    waitForConnections: true,
    timezone: 'Z'
  });
  // Mọi phiên MySQL dùng UTC để CURRENT_TIMESTAMP/UTC_TIMESTAMP không lệch nhau.
  pool.on('connection', connection => {
    connection.query("SET time_zone = '+00:00'");
  });
  return pool;
}

const retryable = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

function sleep(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

export async function transaction(pool, work) {
  let attempt = 0;
  while (true) {
    attempt += 1;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      if (retryable.has(error.code) && attempt < config.transactionRetries) {
        await sleep(20 * attempt);
        continue;
      }
      throw error;
    } finally {
      connection.release();
    }
  }
}

export function makeReadPool(database = process.env.DB_NAME) {
  return makePool(database, {
    host: process.env.DB_READ_HOST || process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_READ_PORT || process.env.DB_PORT || 3306),
    user: process.env.DB_READ_USER || process.env.DB_USER,
    password: process.env.DB_READ_PASSWORD != null ? process.env.DB_READ_PASSWORD : process.env.DB_PASSWORD,
    connectionLimit: config.dbConnectionLimit
  });
}

export function businessDay() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: config.businessTimeZone }).format(new Date());
}

export function addDays(day, count) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
