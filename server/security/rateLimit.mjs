// Giới hạn số request theo IP trong một khoảng thời gian (chống spam/DoS nhẹ).
export function rateLimit({ windowMs = 60_000, max = 100, keyFn = (req) => req.ip || 'unknown', now = Date.now } = {}) {
  const hits = new Map();
  return (req, res, next) => {
    const t = now();
    const key = keyFn(req);
    let e = hits.get(key);
    if (!e || t - e.start >= windowMs) { e = { start: t, count: 0 }; hits.set(key, e); }
    e.count += 1;
    if (hits.size > 10_000) for (const [k, v] of hits) if (t - v.start >= windowMs) hits.delete(k);
    if (e.count > max) {
      res.setHeader?.('Retry-After', String(Math.ceil((e.start + windowMs - t) / 1000)));
      return res.status(429).json({ error: 'Quá nhiều yêu cầu, vui lòng thử lại sau' });
    }
    return next();
  };
}
