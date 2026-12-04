const { readState, saveState } = require('../lib/db');
const { extractDrivers } = require('../lib/scraper');
const { setAuthCookie, clearAuthCookie, isAuthenticated, checkOrigin } = require('../lib/auth');

const HEADERS = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8' };
const FIELDS = [
  'Driver Name', 'Phone Number', 'Car Details', 'Has Ramp', 'Ramp Details',
  'Airport Permit', 'Car Airport Permit', 'Shift Start', 'Shift End', 'Day Off', 'Branch'
];

function json(res, status, body) { res.writeHead(status, HEADERS); res.end(JSON.stringify(body)); }
function getRoute(req) { return (req.url || '/').split('?')[0].replace(/^\/api\/?/, '').replace(/\/$/, ''); }
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; if (data.length > 16_384) reject(new Error('Request body too large.')); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('Invalid JSON body.')); } });
    req.on('error', reject);
  });
}

module.exports = async function handler(req, res) {
  const route = getRoute(req);
  try {
    if (req.method === 'GET' && route === 'session') return json(res, 200, { authenticated: isAuthenticated(req) });
    if (req.method === 'POST' && !checkOrigin(req)) return json(res, 403, { error: 'Request origin rejected.' });

    if (req.method === 'POST' && route === 'login') {
      const body = await readBody(req);
      const expected = process.env.DASHBOARD_PASSWORD;
      if (!expected || expected.length < 14) return json(res, 503, { error: 'Set a strong DASHBOARD_PASSWORD (at least 14 characters) in Vercel environment variables.' });
      if (typeof body.password !== 'string' || body.password !== expected) return json(res, 401, { error: 'Incorrect password.' });
      setAuthCookie(res);
      return json(res, 200, { ok: true });
    }

    if (req.method === 'POST' && route === 'logout') {
      if (!isAuthenticated(req)) return json(res, 401, { error: 'Please sign in again.' });
      clearAuthCookie(res);
      return json(res, 200, { ok: true });
    }

    if (!isAuthenticated(req)) return json(res, 401, { error: 'Please sign in again.' });

    if (req.method === 'GET' && route === 'drivers') return json(res, 200, await readState());

    if (req.method === 'GET' && route === 'export.csv') {
      const state = await readState();
      const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
      const csv = [FIELDS, ...state.drivers.map(driver => FIELDS.map(field => driver[field] ?? ''))]
        .map(row => row.map(cell).join(',')).join('\r\n');
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="available-drivers.csv"',
        'Cache-Control': 'no-store'
      });
      return res.end('\uFEFF' + csv);
    }

    if (req.method === 'POST' && route === 'extract') {
      const result = await extractDrivers();
      const saved = {
        drivers: result.drivers,
        extractedAt: new Date().toISOString(),
        sourceUrl: process.env.DISPATCH_URL || 'https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability',
        warnings: result.warnings
      };
      await saveState(saved);
      return json(res, 200, { ...saved, count: saved.drivers.length });
    }

    return json(res, 404, { error: 'API route not found.' });
  } catch (error) {
    console.error('Dispatching API error:', error?.message || error);
    const message = error?.message || 'Unexpected server error.';
    return json(res, 500, { error: message });
  }
};
