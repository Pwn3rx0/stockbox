const { getPool } = require('../_lib/db');
const { requireAuth, requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  const pool = getPool();
  if (req.method === 'GET') {
    const session = requireAuth(req, res);
    if (!session) return;
    const { rows } = await pool.query('SELECT id, category, sku, part, name, carton FROM products ORDER BY carton ASC NULLS LAST, sku ASC');
    return res.status(200).json({ products: rows });
  }
  if (req.method === 'POST') {
    const session = requireAdmin(req, res);
    if (!session) return;
    try {
      const { category, sku = '', part = '', name, carton } = req.body || {};
      if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
      const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
      const { rows } = await pool.query(
        'INSERT INTO products (id, category, sku, part, name, carton) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, category, sku, part, name, carton',
        [id, String(category).trim(), String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null]
      );
      return res.status(201).json({ product: rows[0] });
    } catch (err) {
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  }
  return res.status(405).json({ error: 'Method not allowed' });
};
