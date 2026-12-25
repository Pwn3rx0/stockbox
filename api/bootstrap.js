const { getPool } = require('./_lib/db');
const { requireAuth } = require('./_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const session = requireAuth(req, res);
  if (!session) return;
  try {
    const pool = getPool();
    const [catRes, prodRes] = await Promise.all([
      pool.query('SELECT name, color, keywords, sort_order FROM categories ORDER BY sort_order ASC, name ASC'),
      pool.query('SELECT id, category, sku, part, name, carton FROM products ORDER BY carton ASC NULLS LAST, sku ASC, name ASC')
    ]);
    let users = [];
    if (session.role === 'admin') {
      const userRes = await pool.query('SELECT username, role FROM users ORDER BY username ASC');
      users = userRes.rows;
    }
    return res.status(200).json({
      user: { username: session.username, role: session.role },
      categories: catRes.rows.map(c => ({ name: c.name, color: c.color, keywords: c.keywords || [] })),
      catalog: prodRes.rows,
      users
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message || 'Database error' });
  }
};
