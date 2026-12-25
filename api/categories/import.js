const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const session = requireAdmin(req, res);
  if (!session) return;
  const { items, targetCategory = 'AUTO', mode = 'append' } = req.body || {};
  if (!Array.isArray(items)) return res.status(400).json({ error: 'Items array required' });

  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    if (mode === 'replace' && targetCategory !== 'AUTO') {
      await client.query('DELETE FROM products WHERE category=$1', [String(targetCategory)]);
    }
    let inserted = 0;
    const now = Date.now();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it || (!it.name && !it.sku && !it.part)) continue;
      const id = `imp-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      const cat = String(it.category || targetCategory || 'Other');
      const sku = String(it.sku || '').trim();
      const part = String(it.part || '').trim();
      const name = String(it.name || (part ? `Part ${part}` : sku)).trim();
      const cartonNum = (it.carton === null || it.carton === undefined || it.carton === '') ? null : Number(it.carton);
      await client.query(
        'INSERT INTO products (id, category, sku, part, name, carton) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, cat, sku, part, name, Number.isFinite(cartonNum) ? cartonNum : null]
      );
      inserted++;
    }
    await client.query('COMMIT');
    return res.status(200).json({ ok: true, inserted });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error(err);
    return res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
};
