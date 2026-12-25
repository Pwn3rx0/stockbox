const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  const session = requireAdmin(req, res);
  if (!session) return;
  const origName = decodeURIComponent(req.query.name || '');
  const pool = getPool();
  try {
    if (req.method === 'PUT') {
      const { name, color = 'slate', keywords = [] } = req.body || {};
      const cleanName = String(name || '').trim();
      if (!cleanName) return res.status(400).json({ error: 'Category name is required' });
      const kwArr = Array.isArray(keywords) ? keywords.map(k => String(k).trim()).filter(Boolean) : [];
      const { rows } = await pool.query(
        'UPDATE categories SET name=$1, color=$2, keywords=$3 WHERE name=$4 RETURNING name, color, keywords, sort_order',
        [cleanName, String(color), kwArr, origName]
      );
      if (!rows[0]) return res.status(404).json({ error: 'Category not found' });
      return res.status(200).json({ category: rows[0] });
    }
    if (req.method === 'DELETE') {
      await pool.query('DELETE FROM categories WHERE name=$1', [origName]);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A category with that name already exists' });
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
