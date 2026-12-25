const { Pool } = require('pg');

function getPool() {
  if (!globalThis.__stockboxPool) {
    // Prefer pooled Transaction Mode (port 6543) over Session Mode (port 5432, max 15 clients)
    const rawUrl =
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL_NON_POOLING;

    if (!rawUrl) {
      throw new Error('Missing database URL env var (POSTGRES_URL or DATABASE_URL).');
    }

    let connectionString = rawUrl;
    let isLocal = false;
    try {
      const u = new URL(rawUrl);
      isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
      // Switch Supabase pooler from Session Mode (5432) to Transaction Mode (6543)
      if (u.hostname.endsWith('pooler.supabase.com') && u.port === '5432') {
        u.port = '6543';
      }
      // Let explicit ssl option control TLS cleanly for Supabase/Neon poolers
      u.searchParams.delete('sslmode');
      u.searchParams.delete('supa');
      u.searchParams.delete('pgbouncer');
      connectionString = u.toString();
    } catch {}

    globalThis.__stockboxPool = new Pool({
      connectionString,
      ssl: isLocal ? false : { rejectUnauthorized: false },
      max: 1,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
    });
  }
  return globalThis.__stockboxPool;
}

module.exports = { getPool };