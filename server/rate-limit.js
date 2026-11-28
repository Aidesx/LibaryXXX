import { HttpError } from './errors.js';

/**
 * Giới hạn tần suất trong bộ nhớ tiến trình. Phù hợp cho một máy chủ demo;
 * khi chạy nhiều instance cần thay bằng Redis hoặc giới hạn ở reverse proxy.
 */
export function createRateLimiter({ windowMs, max, message }) {
  const buckets = new Map();

  function limit(key = 'unknown') {
    const now = Date.now();
    if (buckets.size > 5000) {
      for (const [bucket, stamps] of buckets) {
        if (!stamps.some(stamp => now - stamp < windowMs)) buckets.delete(bucket);
      }
    }
    const recent = (buckets.get(key) || []).filter(stamp => now - stamp < windowMs);
    if (recent.length >= max) {
      throw new HttpError(429, message || 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.');
    }
    recent.push(now);
    buckets.set(key, recent);
  }

  limit.reset = key => buckets.delete(key);
  return limit;
}
