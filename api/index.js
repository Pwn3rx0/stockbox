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
    }

    // PRODUCTS
    if (pathname === '/api/products') {
      const pool = getPool();
      if (method === 'GET') {
        if (!requireAuth(req, res)) return;
        const { rows } = await pool.query('SELECT id, category, sku, part, name, carton FROM products ORDER BY carton ASC NULLS LAST, sku ASC');
        return res.status(200).json({ products: rows });
      }
      if (method === 'POST') {
        if (!requireAdmin(req, res)) return;
        const { category, sku = '', part = '', name, carton } = body;
        if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
        const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
        const { rows } = await pool.query(
          'INSERT INTO products (id, category, sku, part, name, carton) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, category, sku, part, name, carton',
          [id, String(category).trim(), String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null]
        );
        return res.status(201).json({ product: rows[0] });
      }
    }

    if (pathname.startsWith('/api/products/')) {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/products/'.length));
      const pool = getPool();
      if (method === 'PUT') {
        const { category, sku = '', part = '', name, carton } = body;
        if (!category || !name) return res.status(400).json({ error: 'Category and name are required' });
        const cartonNum = (carton === null || carton === undefined || carton === '') ? null : Number(carton);
        const { rows } = await pool.query(
          'UPDATE products SET category=$1, sku=$2, part=$3, name=$4, carton=$5 WHERE id=$6 RETURNING id, category, sku, part, name, carton',
          [String(category).trim(), String(sku).trim(), String(part).trim(), String(name).trim(), Number.isFinite(cartonNum) ? cartonNum : null, id]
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
      const { category } = body;
      if (!category) return res.status(400).json({ error: 'Category required' });
      const result = await getPool().query('DELETE FROM products WHERE category=$1', [String(category)]);
      return res.status(200).json({ ok: true, deleted: result.rowCount });
    }

    if (pathname === '/api/categories/import' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const { items, targetCategory = 'AUTO', mode = 'append' } = body;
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
        throw err;
      } finally {
        client.release();
      }
    }

    if (pathname === '/api/categories/export' && method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const name = url.searchParams.get('name') || '';
      const { rows } = await getPool().query(
        'SELECT sku, name, part, carton FROM products WHERE category=$1 ORDER BY carton ASC NULLS LAST, sku ASC',
        [name]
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
