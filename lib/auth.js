const crypto = require('node:crypto');

const COOKIE_NAME = 'lc_dispatch_auth';
const MAX_AGE_SECONDS = 8 * 60 * 60;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) throw new Error('SESSION_SECRET must be set to a random value of at least 32 characters.');
  return value;
}
function sign(value) { return crypto.createHmac('sha256', secret()).update(value).digest('base64url'); }
function createToken(user) {
  const payload = Buffer.from(JSON.stringify({
    sub: user.id, email: user.email, role: user.role,
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS
  })).toString('base64url');
  return payload + '.' + sign(payload);
}
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Number.isFinite(data.exp) && data.exp > Math.floor(Date.now() / 1000) ? data : null;
  } catch { return null; }
}
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(v => v.trim()).filter(Boolean).map(part => {
    const i = part.indexOf('=');
    return i < 0 ? [part, ''] : [part.slice(0, i), decodeURIComponent(part.slice(i + 1))];
  }));
}
function setAuthCookie(res, user) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', COOKIE_NAME + '=' + encodeURIComponent(createToken(user)) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + MAX_AGE_SECONDS + secure);
}
function clearAuthCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', COOKIE_NAME + '=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' + secure);
}
function getSession(req) { return verifyToken(parseCookies(req.headers.cookie)[COOKIE_NAME]); }
function isAuthenticated(req) { return !!getSession(req); }
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}
module.exports = { setAuthCookie, clearAuthCookie, isAuthenticated, getSession, checkOrigin };
