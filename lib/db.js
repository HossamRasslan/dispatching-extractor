const { neon } = require('@neondatabase/serverless');

function getSql() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Connect a Neon Postgres database and add its connection string to Vercel environment variables.');
  return neon(process.env.DATABASE_URL);
}

async function ensureSchema(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS dispatch_state (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
      extracted_at TIMESTAMPTZ,
      source_url TEXT,
      warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`INSERT INTO dispatch_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
}

async function readState() {
  const sql = getSql();
  await ensureSchema(sql);
  const rows = await sql`SELECT drivers, extracted_at, source_url, warnings FROM dispatch_state WHERE id = 1`;
  const row = rows[0] || {};
  return {
    drivers: row.drivers || [],
    extractedAt: row.extracted_at ? new Date(row.extracted_at).toISOString() : null,
    sourceUrl: row.source_url || process.env.DISPATCH_URL || 'https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability',
    warnings: row.warnings || []
  };
}

async function saveState(state) {
  const sql = getSql();
  await ensureSchema(sql);
  await sql`
    UPDATE dispatch_state
    SET drivers = ${JSON.stringify(state.drivers)}::jsonb,
        extracted_at = ${state.extractedAt},
        source_url = ${state.sourceUrl},
        warnings = ${JSON.stringify(state.warnings)}::jsonb,
        updated_at = NOW()
    WHERE id = 1
  `;
}

module.exports = { readState, saveState };
