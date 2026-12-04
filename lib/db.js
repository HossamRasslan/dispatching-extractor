const { neon } = require('@neondatabase/serverless');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

function getSql() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Configure the Neon PostgreSQL connection string in Vercel.');
  return neon(process.env.DATABASE_URL);
}
async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, 64);
  return 'scrypt$' + salt + '$' + Buffer.from(derived).toString('hex');
}
async function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [scheme, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const derived = Buffer.from(await scrypt(password, salt, 64)).toString('hex');
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(derived, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function ensureSchema(sql) {
  await sql`CREATE TABLE IF NOT EXISTS dispatch_state (
    id SMALLINT PRIMARY KEY CHECK (id = 1), drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
    extracted_at TIMESTAMPTZ, source_url TEXT, warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`INSERT INTO dispatch_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`;
  await sql`CREATE TABLE IF NOT EXISTS app_users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('super_admin','admin','dispatcher','viewer')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
  await sql`CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY, user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL, used_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
}
async function getDb() { const sql = getSql(); await ensureSchema(sql); return sql; }
async function ensureInitialAdmin() {
  const sql = await getDb();
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  const existing = await sql`SELECT id FROM app_users WHERE email = ${email} LIMIT 1`;
  if (!existing.length) {
    const randomBootstrapPassword = crypto.randomBytes(48).toString('base64url');
    await sql`INSERT INTO app_users (email, password_hash, role) VALUES (${email}, ${await hashPassword(randomBootstrapPassword)}, 'super_admin') ON CONFLICT (email) DO NOTHING`;
  }
}
async function readState() {
  const sql = await getDb();
  const rows = await sql`SELECT drivers, extracted_at, source_url, warnings FROM dispatch_state WHERE id = 1`;
  const row = rows[0] || {};
  return { drivers: row.drivers || [], extractedAt: row.extracted_at ? new Date(row.extracted_at).toISOString() : null,
    sourceUrl: row.source_url || process.env.DISPATCH_URL || 'https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability',
    warnings: row.warnings || [] };
}
async function saveState(state) {
  const sql = await getDb();
  await sql`UPDATE dispatch_state SET drivers = ${JSON.stringify(state.drivers)}::jsonb,
    extracted_at = ${state.extractedAt}, source_url = ${state.sourceUrl},
    warnings = ${JSON.stringify(state.warnings)}::jsonb, updated_at = NOW() WHERE id = 1`;
}
async function findUserByEmail(email) {
  const sql = await getDb();
  const rows = await sql`SELECT id, email, password_hash, role, is_active FROM app_users WHERE email = ${email.toLowerCase()} LIMIT 1`;
  return rows[0] || null;
}
async function getUserById(id) {
  const sql = await getDb();
  const rows = await sql`SELECT id, email, role, is_active FROM app_users WHERE id = ${id} LIMIT 1`;
  return rows[0] || null;
}
async function listUsers() {
  const sql = await getDb();
  return sql`SELECT id, email, role, is_active, created_at FROM app_users ORDER BY created_at ASC`;
}
async function createUser(email, password, role) {
  const sql = await getDb();
  const rows = await sql`INSERT INTO app_users (email, password_hash, role)
    VALUES (${email.toLowerCase()}, ${await hashPassword(password)}, ${role})
    RETURNING id, email, role, is_active, created_at`;
  return rows[0];
}
async function updateUser(id, role, isActive) {
  const sql = await getDb();
  const rows = await sql`UPDATE app_users SET role = COALESCE(${role}, role),
    is_active = COALESCE(${isActive}, is_active), updated_at = NOW()
    WHERE id = ${id} RETURNING id, email, role, is_active, created_at`;
  return rows[0] || null;
}
async function saveResetToken(userId, tokenHash, expiresAt) {
  const sql = await getDb();
  await sql`UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = ${userId} AND used_at IS NULL`;
  await sql`INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (${tokenHash}, ${userId}, ${expiresAt})`;
}
async function consumeResetToken(tokenHash, passwordHash) {
  const sql = await getDb();
  const rows = await sql`UPDATE app_users SET password_hash = ${passwordHash}, updated_at = NOW()
    WHERE id = (SELECT user_id FROM password_reset_tokens WHERE token_hash = ${tokenHash}
      AND used_at IS NULL AND expires_at > NOW() LIMIT 1)
    RETURNING id`;
  if (!rows.length) return false;
  await sql`UPDATE password_reset_tokens SET used_at = NOW() WHERE token_hash = ${tokenHash}`;
  return true;
}
module.exports = { getDb, ensureInitialAdmin, readState, saveState, hashPassword, verifyPassword,
  findUserByEmail, getUserById, listUsers, createUser, updateUser, saveResetToken, consumeResetToken };
