const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  const session = requireAdmin(req, res);
  if (!session) return;
  const { id } = req.query;
  const pool = getPool();
  try {
    if (req.method === 'PUT') {
      const { category, sku = '', part = '', name, carton } = req.body || {};
      if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
      const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
      const { rows } = await pool.query(
        'UPDATE products SET category=$1, sku=$2, part=$3, name=$4, carton=$5 WHERE id=$6 RETURNING id, category, sku, part, name, carton',
        [String(category).trim(), String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null, id]
      );
      if (!rows[0]) return res.status(404).json({ error: 'Product not found' });
      return res.status(200).json({ product: rows[0] });
    }
    if (req.method === 'DELETE') {
      await pool.query('DELETE FROM products WHERE id=$1', [id]);
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
