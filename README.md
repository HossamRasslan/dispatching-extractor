# London Cab Egypt — Vercel Dispatching Extractor

A private driver-availability dashboard deployed entirely on Vercel. The dashboard and API use Node.js serverless functions; browser automation uses Playwright Core with the serverless Chromium binary from `@sparticuz/chromium`; extraction results are stored in Neon PostgreSQL.

## Included driver columns

- Driver Name
- Phone Number
- Car Details
- Has Ramp
- Shift Start
- Shift End
- Day Off
- Branch

## Architecture

- `public/` — static dashboard UI
- `api/[...route].js` — Vercel serverless API (login, session, extract, drivers, CSV export)
- `lib/scraper.js` — Playwright + serverless Chromium automation
- `lib/auth.js` — signed, HttpOnly, SameSite=Strict authentication cookie
- `lib/db.js` — Neon PostgreSQL persistence; schema is initialized automatically
- `vercel.json` — function duration and security headers

The Vercel filesystem is not used for persistent data. Latest extraction results are stored in the `dispatch_state` PostgreSQL table. The portal login state is supplied as a Vercel environment secret, not written to disk.

## Deploy to Vercel

### 1. Create a Neon database

1. Create a PostgreSQL project in [Neon](https://neon.tech/).
2. Copy its pooled connection string from the Neon Connect panel.
3. Keep the `DATABASE_URL` private. The app creates its `dispatch_state` table automatically on the first API request.

Neon is used because Vercel function instances are ephemeral and local files are not a durable database. See [Neon's serverless driver documentation](https://github.com/neondatabase/serverless) and [Vercel's Neon integration](https://vercel.com/marketplace/neon/neon).

### 2. Push this folder to GitHub

Create a new private GitHub repository and upload the contents of this folder (not the parent folder). Do not commit `.env`, portal credentials, cookies, or Playwright storage-state files.

### 3. Import into Vercel

1. Open [Vercel](https://vercel.com/).
2. Select **Add New → Project** and import the GitHub repository.
3. Keep the project root as the repository root. No build command is required; Vercel serves `public/` and detects the `api/` functions.
4. Set the Node.js version to **22.x** in Project Settings if it is not selected automatically.
5. Add the environment variables listed below for Production, Preview, and Development as appropriate.
6. Deploy.

### 4. Set Vercel environment variables

Required:

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon PostgreSQL pooled connection string |
| `DASHBOARD_PASSWORD` | Strong unique dashboard password (at least 14 characters) |
| `SESSION_SECRET` | Random secret of at least 32 characters |
| `DISPATCH_URL` | `https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability` |

Generate a signing secret locally with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Do not use the example values from `.env.example` in production.

### 5. Configure dispatching portal authentication

Preferred option: use Playwright locally on a trusted computer to sign in to the portal and save a storage-state JSON file. Then base64-encode the JSON and add the result as the Vercel environment variable `PORTAL_STORAGE_STATE_B64`.

Example (macOS/Linux):

```bash
npx playwright install chromium
node -e "const { chromium } = require('playwright'); (async()=>{ const b=await chromium.launch({headless:true}); const c=await b.newContext(); const p=await c.newPage(); await p.goto('https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability'); console.log('Sign in in the opened browser, then press Enter here.'); process.stdin.once('data', async()=>{ const s=await c.storageState(); require('fs').writeFileSync('portal-state.json', JSON.stringify(s)); await b.close(); }); })();"
base64 -w 0 portal-state.json
```

The browser login flow above is a starting point; adapt it to the portal's actual sign-in sequence. Paste the base64 output into Vercel as `PORTAL_STORAGE_STATE_B64`, then delete the local `portal-state.json` securely. Storage state contains active session credentials. Never commit it, paste it into chat, or expose it in frontend code.

Alternative: configure `PORTAL_USERNAME`, `PORTAL_PASSWORD`, `LOGIN_USERNAME_SELECTOR`, `LOGIN_PASSWORD_SELECTOR`, and `LOGIN_SUBMIT_SELECTOR`, but only after confirming the login form's actual selectors. Credentials remain server-side Vercel environment variables.

### 6. Configure exact driver selectors

The dispatching URL alone does not reveal the authenticated page's HTML/DOM. The scraper includes generic table/card and labeled-text fallbacks, but reliable extraction requires checking the portal's authenticated DOM and configuring the correct selectors in Vercel:

- `DRIVER_CARD_SELECTOR`
- `DRIVER_NAME_SELECTOR`
- `DRIVER_PHONE_SELECTOR`
- `DRIVER_CAR_SELECTOR`
- `DRIVER_RAMP_SELECTOR`
- `DRIVER_SHIFT_START_SELECTOR`
- `DRIVER_SHIFT_END_SELECTOR`
- `DRIVER_DAY_OFF_SELECTOR`
- `DRIVER_BRANCH_SELECTOR`
- `AVAILABILITY_FILTER_SELECTOR` (only if the page requires selecting an availability filter)

These values are intentionally blank in `.env.example`; no CSS selectors have been verified against the live portal. Redeploy after changing environment variables.

### 7. Test

1. Open the deployed Vercel URL.
2. Sign in with `DASHBOARD_PASSWORD`.
3. Click **Extract Available Drivers**.
4. Check the extracted rows and any warnings. Missing values remain blank; an unknown ramp value is not treated as `No`.
5. Use **Export CSV** to download the current result.

## Local development

Requires Node.js 22+ and a Vercel CLI account:

```bash
npm install
cp .env.example .env.local
# Fill in the required environment variables in .env.local
npx vercel dev
```

Open the local URL printed by Vercel CLI. Never commit `.env.local`.

## Vercel runtime considerations

- The extraction function is configured for a maximum of 60 seconds, which is the conservative limit compatible with Hobby projects without relying on longer-duration settings. If the portal takes longer or has many pages, the request may time out; at that point the extraction should be converted to a queued/background workflow or moved to a long-running worker.
- Chromium startup and the dispatching portal's response time affect cold-start latency. The first extraction may take longer.
- Do not run overlapping extraction requests. The current dashboard is designed for a manual, one-at-a-time extraction.
- Vercel function logs may contain error messages. The code does not intentionally log passwords, storage state, or extracted driver rows.
- Function bundle-size and runtime limits apply; verify the deployment build output if Vercel reports a Chromium package-size issue.

## Security and privacy

- Keep this Vercel project private where possible and restrict access to trusted staff.
- Use a strong dashboard password and unique signing secret.
- Keep portal credentials and storage state in Vercel encrypted environment variables only.
- Use HTTPS (Vercel provides it for deployed domains).
- Driver phone numbers and availability are personal/workforce information. Store and expose only what is required for authorized dispatch operations.
- Rotate the portal session state if it is exposed or revoked.

## Important verification status

This package is prepared for Vercel deployment, but it has **not** been deployed to your Vercel account and has **not** been tested against an authenticated live dispatching page. The supplied dispatching URL and screenshot do not expose the portal's authenticated DOM. Before relying on the data, configure portal authentication and the actual CSS selectors, then compare extracted rows against the portal manually.
