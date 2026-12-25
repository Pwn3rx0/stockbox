const { getPool } = require('./_lib/db');
const {
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  getSession,
  requireAuth,
  requireAdmin
} = require('./_lib/auth');

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body;
}

function cleanLot(val, fallback = '34') {
  const s = String(val == null ? '' : val).trim();
  return s || fallback;
}

async function ensureLotExists(client, lotCode) {
  if (!lotCode || lotCode === 'ALL') return;
  await client.query(
    'INSERT INTO lots (code, note) VALUES ($1, $2) ON CONFLICT (code) DO NOTHING',
    [lotCode, '']
  );
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();
    const body = parseBody(req);

    // AUTH
    if (pathname === '/api/auth/login' && method === 'POST') {
      const { username, password } = body;
      if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
      const { rows } = await getPool().query(
        'SELECT username, password_hash, role FROM users WHERE LOWER(username) = LOWER($1) LIMIT 1',
        [String(username).trim()]
      );
      const user = rows[0];
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: 'Invalid username or password' });
      }
      setSessionCookie(res, user);
      return res.status(200).json({ user: { username: user.username, role: user.role } });
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      clearSessionCookie(res);
      return res.status(200).json({ ok: true });
    }

    if (pathname === '/api/auth/me' && method === 'GET') {
      const session = getSession(req);
      return res.status(200).json({ user: session ? { username: session.username, role: session.role } : null });
    }

    // BOOTSTRAP
    if (pathname === '/api/bootstrap' && method === 'GET') {
      const session = requireAuth(req, res);
      if (!session) return;
      const pool = getPool();
      const [catRes, lotRes, prodRes] = await Promise.all([
        pool.query('SELECT name, color, keywords, sort_order FROM categories ORDER BY sort_order ASC, name ASC'),
        pool.query('SELECT code, note FROM lots ORDER BY CASE WHEN code ~ \'^[0-9]+$\' THEN code::bigint ELSE -1 END DESC, code ASC'),
        pool.query('SELECT id, category, lot, sku, part, name, carton FROM products ORDER BY carton ASC NULLS LAST, sku ASC, name ASC')
      ]);
      let users = [];
      if (session.role === 'admin') {
        const userRes = await pool.query('SELECT username, role FROM users ORDER BY username ASC');
        users = userRes.rows;
      }
      return res.status(200).json({
        user: { username: session.username, role: session.role },
        categories: catRes.rows.map(c => ({ name: c.name, color: c.color, keywords: c.keywords || [] })),
        lots: lotRes.rows.map(l => ({ code: l.code, note: l.note || '' })),
        catalog: prodRes.rows.map(p => ({ ...p, lot: cleanLot(p.lot, '34') })),
        users
      });
    }

    // LOTS
    if (pathname === '/api/lots') {
      const pool = getPool();
      if (method === 'GET') {
        if (!requireAuth(req, res)) return;
        const { rows } = await pool.query('SELECT code, note FROM lots ORDER BY CASE WHEN code ~ \'^[0-9]+$\' THEN code::bigint ELSE -1 END DESC, code ASC');
        return res.status(200).json({ lots: rows });
      }
      if (method === 'POST') {
        if (!requireAdmin(req, res)) return;
        const code = cleanLot(body.code, '');
        const note = String(body.note || '').trim();
        if (!code) return res.status(400).json({ error: 'Lot number/code is required' });
        const { rows } = await pool.query(
          'INSERT INTO lots (code, note) VALUES ($1, $2) RETURNING code, note',
          [code, note]
        );
        return res.status(201).json({ lot: rows[0] });
      }
    }

    if (pathname.startsWith('/api/lots/')) {
      if (!requireAdmin(req, res)) return;
      const origCode = decodeURIComponent(pathname.slice('/api/lots/'.length));
      const pool = getPool();
      if (method === 'PUT') {
        const newCode = cleanLot(body.code, origCode);
        const note = String(body.note || '').trim();
        if (!newCode) return res.status(400).json({ error: 'Lot number/code is required' });
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const { rows } = await client.query(
            'UPDATE lots SET code=$1, note=$2 WHERE code=$3 RETURNING code, note',
            [newCode, note, origCode]
          );
          if (!rows[0]) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Lot not found' });
          }
          if (newCode !== origCode) {
            await client.query('UPDATE products SET lot=$1 WHERE lot=$2', [newCode, origCode]);
          }
          await client.query('COMMIT');
          return res.status(200).json({ lot: rows[0] });
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
      if (method === 'DELETE') {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const { rows: countRows } = await client.query('SELECT COUNT(*)::int AS cnt FROM lots');
          if (countRows[0].cnt <= 1) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Cannot delete the last remaining lot' });
          }
          await client.query('DELETE FROM products WHERE lot=$1', [origCode]);
          await client.query('DELETE FROM lots WHERE code=$1', [origCode]);
          await client.query('COMMIT');
          return res.status(200).json({ ok: true });
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
    }

    // PRODUCTS
    if (pathname === '/api/products') {
      const pool = getPool();
      if (method === 'GET') {
        if (!requireAuth(req, res)) return;
        const lotFilter = url.searchParams.get('lot');
        if (lotFilter && lotFilter !== 'ALL') {
          const { rows } = await pool.query(
            'SELECT id, category, lot, sku, part, name, carton FROM products WHERE lot=$1 ORDER BY carton ASC NULLS LAST, sku ASC',
            [lotFilter]
          );
          return res.status(200).json({ products: rows });
        }
        const { rows } = await pool.query('SELECT id, category, lot, sku, part, name, carton FROM products ORDER BY carton ASC NULLS LAST, sku ASC');
        return res.status(200).json({ products: rows });
      }
      if (method === 'POST') {
        if (!requireAdmin(req, res)) return;
        const { category, lot, sku = '', part = '', name, carton } = body;
        if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
        const lotCode = cleanLot(lot, '34');
        const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
        await ensureLotExists(pool, lotCode);
        const { rows } = await pool.query(
          'INSERT INTO products (id, category, lot, sku, part, name, carton) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, category, lot, sku, part, name, carton',
          [id, String(category).trim(), lotCode, String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null]
        );
        return res.status(201).json({ product: rows[0] });
      }
    }

    if (pathname.startsWith('/api/products/')) {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/products/'.length));
      const pool = getPool();
      if (method === 'PUT') {
        const { category, lot, sku = '', part = '', name, carton } = body;
        if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
        const lotCode = cleanLot(lot, '34');
        const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
        await ensureLotExists(pool, lotCode);
        const { rows } = await pool.query(
          'UPDATE products SET category=$1, lot=$2, sku=$3, part=$4, name=$5, carton=$6 WHERE id=$7 RETURNING id, category, lot, sku, part, name, carton',
          [String(category).trim(), lotCode, String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null, id]
        );
        if (!rows[0]) return res.status(404).json({ error: 'Product not found' });
        return res.status(200).json({ product: rows[0] });
      }
      if (method === 'DELETE') {
        await pool.query('DELETE FROM products WHERE id=$1', [id]);
        return res.status(200).json({ ok: true });
      }
    }

    // CATEGORIES (special subroutes before :name)
    if (pathname === '/api/categories/reorder' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const { order } = body;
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
        throw err;
      } finally {
        client.release();
      }
    }

    if (pathname === '/api/categories/clear' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const { category, lot } = body;
      if (!category) return res.status(400).json({ error: 'Category required' });
      let result;
      if (lot && lot !== 'ALL') {
        result = await getPool().query('DELETE FROM products WHERE category=$1 AND lot=$2', [String(category), String(lot)]);
      } else {
        result = await getPool().query('DELETE FROM products WHERE category=$1', [String(category)]);
      }
      return res.status(200).json({ ok: true, deleted: result.rowCount });
    }

    if (pathname === '/api/categories/import' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const { items, targetCategory = 'AUTO', targetLot = '34', mode = 'append' } = body;
      if (!Array.isArray(items)) return res.status(400).json({ error: 'Items array required' });
      const lotCode = cleanLot(targetLot, '34');
      const client = await getPool().connect();
      try {
        await client.query('BEGIN');
        await ensureLotExists(client, lotCode);
        if (mode === 'replace' && targetCategory !== 'AUTO') {
          await client.query('DELETE FROM products WHERE category=$1 AND lot=$2', [String(targetCategory), lotCode]);
        }
        let inserted = 0;
        const now = Date.now();
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (!it || (!it.name && !it.sku && !it.part)) continue;
          const id = `imp-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`;
          const cat = String(it.category || targetCategory || 'Other');
          const rowLot = cleanLot(it.lot, lotCode);
          if (rowLot !== lotCode) await ensureLotExists(client, rowLot);
          const sku = String(it.sku || '').trim();
          const part = String(it.part || '').trim();
          const name = String(it.name || (part ? `Part ${part}` : sku)).trim();
          const cartonNum = (it.carton === null || it.carton === undefined || it.carton === '') ? null : Number(it.carton);
          await client.query(
            'INSERT INTO products (id, category, lot, sku, part, name, carton) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [id, cat, rowLot, sku, part, name, Number.isFinite(cartonNum) ? cartonNum : null]
          );
          inserted++;
        }
        await client.query('COMMIT');
        return res.status(200).json({ ok: true, inserted, lot: lotCode });
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

    if (pathname === '/api/categories/export' && method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const name = url.searchParams.get('name') || '';
      const lot = url.searchParams.get('lot') || 'ALL';
      let rows;
      if (lot && lot !== 'ALL') {
        ({ rows } = await getPool().query(
          'SELECT lot, sku, name, part, carton FROM products WHERE category=$1 AND lot=$2 ORDER BY carton ASC NULLS LAST, sku ASC',
          [name, lot]
        ));
      } else {
        ({ rows } = await getPool().query(
          'SELECT lot, sku, name, part, carton FROM products WHERE category=$1 ORDER BY lot ASC, carton ASC NULLS LAST, sku ASC',
          [name]
        ));
      }
      const out = rows.map(x => {
        const obj = {
          lot: cleanLot(x.lot, '34'),
          sku: x.sku || null,
          product_name: x.name || null,
          carton_number: (x.carton === null || x.carton === undefined) ? null : Number(x.carton)
        };
        if (x.part) obj.battery_part = x.part;
        return obj;
      });
      const slug = String(name || 'category').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'category';
      const lotSuffix = (lot && lot !== 'ALL') ? `-lot-${String(lot).toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : '';
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${slug}${lotSuffix}-${new Date().toISOString().slice(0, 10)}.json"`);
      return res.status(200).send(JSON.stringify(out, null, 2));
    }

    if (pathname === '/api/categories') {
      const pool = getPool();
      if (method === 'GET') {
        if (!requireAuth(req, res)) return;
        const { rows } = await pool.query('SELECT name, color, keywords, sort_order FROM categories ORDER BY sort_order ASC, name ASC');
        return res.status(200).json({ categories: rows });
      }
      if (method === 'POST') {
        if (!requireAdmin(req, res)) return;
        const { name, color = 'teal', keywords = [] } = body;
        const cleanName = String(name || '').trim();
        if (!cleanName) return res.status(400).json({ error: 'Category name is required' });
        const { rows: maxRows } = await pool.query("SELECT COALESCE(MAX(sort_order), -1) AS max_ord FROM categories WHERE name <> 'Other'");
        const nextOrd = Number(maxRows[0].max_ord) + 1;
        await pool.query("UPDATE categories SET sort_order = $1 WHERE name = 'Other'", [nextOrd + 1]);
        const kwArr = Array.isArray(keywords) ? keywords.map(k => String(k).trim()).filter(Boolean) : [];
        const { rows } = await pool.query(
          'INSERT INTO categories (name, color, keywords, sort_order) VALUES ($1, $2, $3, $4) RETURNING name, color, keywords, sort_order',
          [cleanName, String(color), kwArr, nextOrd]
        );
        return res.status(201).json({ category: rows[0] });
      }
    }

    if (pathname.startsWith('/api/categories/')) {
      if (!requireAdmin(req, res)) return;
      const origName = decodeURIComponent(pathname.slice('/api/categories/'.length));
      const pool = getPool();
      if (method === 'PUT') {
        const { name, color = 'slate', keywords = [] } = body;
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
      if (method === 'DELETE') {
        await pool.query('DELETE FROM categories WHERE name=$1', [origName]);
        return res.status(200).json({ ok: true });
      }
    }

    // USERS
    if (pathname === '/api/users') {
      if (!requireAdmin(req, res)) return;
      const pool = getPool();
      if (method === 'GET') {
        const { rows } = await pool.query('SELECT username, role FROM users ORDER BY username ASC');
        return res.status(200).json({ users: rows });
      }
      if (method === 'POST') {
        const { username, password, role = 'user' } = body;
        const cleanUser = String(username || '').trim();
        if (!cleanUser || !password) return res.status(400).json({ error: 'Username and password required' });
        const cleanRole = role === 'admin' ? 'admin' : 'user';
        await pool.query(
          'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)',
          [cleanUser, hashPassword(password), cleanRole]
        );
        return res.status(201).json({ user: { username: cleanUser, role: cleanRole } });
      }
    }

    if (pathname.startsWith('/api/users/')) {
      const session = requireAdmin(req, res);
      if (!session) return;
      const origUser = decodeURIComponent(pathname.slice('/api/users/'.length));
      const pool = getPool();
      if (method === 'PUT') {
        const { username, password, role = 'user' } = body;
        const cleanUser = String(username || origUser).trim();
        const cleanRole = role === 'admin' ? 'admin' : 'user';
        if (password && String(password).trim() !== '') {
          await pool.query(
            'UPDATE users SET username=$1, password_hash=$2, role=$3 WHERE username=$4',
            [cleanUser, hashPassword(password), cleanRole, origUser]
          );
        } else {
          await pool.query(
            'UPDATE users SET username=$1, role=$2 WHERE username=$3',
            [cleanUser, cleanRole, origUser]
          );
        }
        return res.status(200).json({ user: { username: cleanUser, role: cleanRole } });
      }
      if (method === 'DELETE') {
        if (origUser === session.username) return res.status(400).json({ error: 'Cannot delete your own account' });
        await pool.query('DELETE FROM users WHERE username=$1', [origUser]);
        return res.status(200).json({ ok: true });
      }
    }

    return res.status(404).json({ error: `Not found: ${method} ${pathname}` });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Record already exists' });
    console.error(err);
    return res.status(500).json({ error: err.message || 'Server error' });
  }
};
