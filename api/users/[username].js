const { getPool } = require('../_lib/db');
const { requireAdmin, hashPassword } = require('../_lib/auth');

module.exports = async (req, res) => {
  const session = requireAdmin(req, res);
  if (!session) return;
  const origUser = decodeURIComponent(req.query.username || '');
  const pool = getPool();
  try {
    if (req.method === 'PUT') {
      const { username, password, role = 'user' } = req.body || {};
      const cleanUser = String(username || origUser).trim();
      const cleanRole = role === 'admin' ? 'admin' : 'user';
      if (password && String(password).trim() !== '') {
        const pwHash = hashPassword(password);
        await pool.query(
          'UPDATE users SET username=$1, password_hash=$2, role=$3 WHERE username=$4',
          [cleanUser, pwHash, cleanRole, origUser]
        );
      } else {
        await pool.query(
          'UPDATE users SET username=$1, role=$2 WHERE username=$3',
          [cleanUser, cleanRole, origUser]
        );
      }
      return res.status(200).json({ user: { username: cleanUser, role: cleanRole } });
    }
    if (req.method === 'DELETE') {
      if (origUser === session.username) return res.status(400).json({ error: 'Cannot delete your own account' });
      await pool.query('DELETE FROM users WHERE username=$1', [origUser]);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Username already exists' });
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
