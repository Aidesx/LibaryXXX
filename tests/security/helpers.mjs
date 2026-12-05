export function fakeRes() {
  return {
    statusCode: 200, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    set(k, v) { this.headers[k] = v; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    clearCookie() {},
  };
}
export function fakeSession(initial = {}) {
  const s = { ...initial };
  s.regenerate = (cb) => { for (const k of Object.keys(s)) if (typeof s[k] !== 'function') delete s[k]; cb(); };
  s.destroy = (cb) => { cb(); };
  return s;
}
export function memoryUsers(seed = []) {
  const list = [...seed];
  return {
    list,
    async findByUsername(n) { return list.find((u) => u.username === n) ?? null; },
    async create(d) { const u = { id: list.length + 1, ...d }; list.push(u); return u; },
  };
}
