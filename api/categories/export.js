const { getPool } = require('../_lib/db');
const { requireAdmin } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const session = requireAdmin(req, res);
  if (!session) return;
  const name = req.query.name;
  try {
    const { rows } = await getPool().query(
      'SELECT sku, name, part, carton FROM products WHERE category=$1 ORDER BY carton ASC NULLS LAST, sku ASC',
      [String(name || '')]
    );
    const out = rows.map(x => {
      const obj = {
        sku: x.sku || null,
        product_name: x.name || null,
        carton_number: (x.carton === null || x.carton === undefined) ? null : Number(x.carton)
      };
      if (x.part) obj.battery_part = x.part;
      return obj;
    });
    const slug = String(name || 'category').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-${new Date().toISOString().slice(0, 10)}.json"`);
    return res.status(200).send(JSON.stringify(out, null, 2));
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};
