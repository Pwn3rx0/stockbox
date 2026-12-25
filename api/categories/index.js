const { getPool } = require('../_lib/db');
const { requireAuth, requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  const pool = getPool();
  if (req.method === 'GET') {
    const session = requireAuth(req, res);
    if (!session) return;
    const { rows } = await pool.query('SELECT name, color, keywords, sort_order FROM categories ORDER BY sort_order ASC, name ASC');
    return res.status(200).json({ categories: rows });
  }
  if (req.method === 'POST') {
    const session = requireAdmin(req, res);
    if (!session) return;
    try {
      const { name, color = 'teal', keywords = [] } = req.body || {};
      const cleanName = String(name || '').trim();
      if (!cleanName) return res.status(400).json({ error: 'Category name is required' });
      const { rows: maxRows } = await pool.query('SELECT COALESCE(MAX(sort_order), -1) AS max_ord FROM categories WHERE name <> $1', ['Other']);
      const nextOrd = Number(maxRows[0].max_ord) + 1;
      // Push 'Other' to the end if it exists
      await pool.query("UPDATE categories SET sort_order = $1 WHERE name = 'Other'", [nextOrd + 1]);
      const kwArr = Array.isArray(keywords) ? keywords.map(k => String(k).trim()).filter(Boolean) : [];
      const { rows } = await pool.query(
        'INSERT INTO categories (name, color, keywords, sort_order) VALUES ($1, $2, $3, $4) RETURNING name, color, keywords, sort_order',
        [cleanName, String(color), kwArr, nextOrd]
      );
      return res.status(201).json({ category: rows[0] });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'Category already exists' });
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  }
  return res.status(405).json({ error: 'Method not allowed' });
};
