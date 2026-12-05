// Repository MySQL dùng truy vấn tham số hóa (chống SQL injection).
// GIẢ ĐỊNH bảng `users(id, username, email, full_name, password_hash, role)` — sửa tên cột cho khớp DB của bạn.
export function createUserRepo(pool) {
  return {
    async findByUsername(username) {
      const [rows] = await pool.execute(
        'SELECT id, username, password_hash, role FROM users WHERE username = ? LIMIT 1', [username]);
      const r = rows[0];
      return r ? { id: r.id, username: r.username, passwordHash: r.password_hash, role: r.role } : null;
    },
    async create({ username, email, fullName, passwordHash, role }) {
      const [res] = await pool.execute(
        'INSERT INTO users (username, email, full_name, password_hash, role) VALUES (?, ?, ?, ?, ?)',
        [username, email, fullName, passwordHash, role]);
      return { id: res.insertId };
    },
  };
}
