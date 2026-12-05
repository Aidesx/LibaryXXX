// Giới hạn đăng nhập sai: khóa tạm thời sau N lần sai (chống brute-force).
// Lưu trong bộ nhớ; muốn chạy nhiều instance thì thay Map bằng Redis/DB.
export class LoginLimiter {
  constructor({ maxAttempts = 5, windowMs = 15 * 60_000, lockMs = 15 * 60_000, now = Date.now } = {}) {
    Object.assign(this, { maxAttempts, windowMs, lockMs, now });
    this.entries = new Map();
  }

  _get(key) {
    const e = this.entries.get(key);
    if (!e) return null;
    const t = this.now();
    if (e.lockedUntil && e.lockedUntil <= t) { this.entries.delete(key); return null; }
    if (!e.lockedUntil && t - e.first > this.windowMs) { this.entries.delete(key); return null; }
    return e;
  }

  status(key) {
    const e = this._get(key);
    if (!e) return { locked: false, failures: 0, retryAfterMs: 0 };
    if (e.lockedUntil) return { locked: true, failures: e.count, retryAfterMs: e.lockedUntil - this.now() };
    return { locked: false, failures: e.count, retryAfterMs: 0 };
  }

  recordFailure(key) {
    let e = this._get(key);
    if (!e) { e = { count: 0, first: this.now(), lockedUntil: 0 }; this.entries.set(key, e); }
    e.count += 1;
    if (e.count >= this.maxAttempts) e.lockedUntil = this.now() + this.lockMs;
    return this.status(key);
  }

  recordSuccess(key) { this.entries.delete(key); }
}
