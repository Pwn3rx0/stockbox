const { getPool } = require('../_lib/db');
const { requireAdmin, hashPassword } = require('../_lib/auth');

module.exports = async (req, res) => {
  const session = requireAdmin(req, res);
  if (!session) return;
  const pool = getPool();
  if (req.method === 'GET') {
    const { rows } = await pool.query('SELECT username, role FROM users ORDER BY username ASC');
    return res.status(200).json({ users: rows });
  }
  if (req.method === 'POST') {
    try {
      const { username, password, role = 'user' } = req.body || {};
      const cleanUser = String(username || '').trim();
      if (!cleanUser || !password) return res.status(400).json({ error: 'Username and password required' });
      const cleanRole = role === 'admin' ? 'admin' : 'user';
      const pwHash = hashPassword(password);
      await pool.query(
        'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)',
        [cleanUser, pwHash, cleanRole]
      );
      return res.status(201).json({ user: { username: cleanUser, role: cleanRole } });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'Username already exists' });
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  }
  return res.status(405).json({ error: 'Method not allowed' });
};
