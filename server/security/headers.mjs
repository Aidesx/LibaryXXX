// Header bảo mật (tương tự helmet). Nếu dùng Vite dev, cần nới script-src cho môi trường dev.
export function securityHeaders({ hsts = false } = {}) {
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:", "object-src 'none'", "base-uri 'self'",
    "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  return (req, res, next) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (hsts) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    res.removeHeader?.('X-Powered-By');
    next();
  };
}
