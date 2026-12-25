const { Pool } = require('pg');

let pool;
function getPool() {
  if (!pool) {
    const rawUrl =
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL_NON_POOLING ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL;

    if (!rawUrl) {
      throw new Error('Missing database URL env var (DATABASE_URL or POSTGRES_URL).');
    }

    let connectionString = rawUrl;
    let isLocal = false;
    try {
      const u = new URL(rawUrl);
      isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      // Let the explicit ssl option below control TLS for Supabase/Neon poolers
      u.searchParams.delete('sslmode');
      u.searchParams.delete('supa');
      connectionString = u.toString();
    } catch {}

    pool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 5,
    });
  }
  return pool;
}

module.exports = { getPool };
