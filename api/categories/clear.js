const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = requireAdmin(req, res);
  if (!session) return;
  const { category } = req.body || {};
  if (!category) return res.status(400).json({ error: 'Category required' });
  try {
    const result = await getPool().query('DELETE FROM products WHERE category=$1', [String(category)]);
    return res.status(200).json({ ok: true, deleted: result.rowCount });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
