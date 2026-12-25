const { getPool } = require('../_lib/db');
const { verifyPassword, setSessionCookie } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required' });
    }
    const pool = getPool();
    const { rows } = await pool.query(
      'SELECT username, password_hash, role FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
      [String(username).trim()]
    );
    const user = rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    setSessionCookie(res, user);
    return res.status(200).json({ user: { username: user.username, role: user.role } });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || 'Server error' });
  }
};
