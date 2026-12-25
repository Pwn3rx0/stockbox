const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = requireAdmin(req, res);
  if (!session) return;
  const { order } = req.body || {};
  if (!Array.isArray(order)) return res.status(400).json({ error: 'Order array required' });
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < order.length; i++) {
      await client.query('UPDATE categories SET sort_order=$1 WHERE name=$2', [i, String(order[i])]);
    }
    await client.query('COMMIT');
    return res.status(200).json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
};
