import { config } from '../../config.js';

let cache = null;
let cacheAt = 0;
const TTL = 30000;

export async function getSystemConfig(pool) {
  const now = Date.now();
  if (cache && now - cacheAt < TTL) return cache;
  const [rows] = await pool.execute('SELECT khoa,giaTri FROM CauHinh');
  const map = Object.fromEntries(rows.map(r => [r.khoa, r.giaTri]));
  cache = {
    maxBooksPerLoan: Number(map.MAX_BOOKS_PER_LOAN || 5),
    loanDays: Number(map.LOAN_DAYS || config.loanPeriodDays),
    dailyFine: Number(map.DAILY_FINE || config.dailyFineRate),
    maxRenewals: Number(map.MAX_RENEWALS || 2)
  };
  cacheAt = now;
  return cache;
}

export function clearSystemConfigCache() {
  cache = null;
  cacheAt = 0;
}