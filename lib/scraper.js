const { chromium: playwrightChromium } = require('playwright-core');

const FIELDS = [
  ['Driver Name', 'DRIVER_NAME_SELECTOR'], ['Phone Number', 'DRIVER_PHONE_SELECTOR'],
  ['Car Details', 'DRIVER_CAR_SELECTOR'], ['Has Ramp', 'DRIVER_RAMP_SELECTOR'],
  ['Shift Start', 'DRIVER_SHIFT_START_SELECTOR'], ['Shift End', 'DRIVER_SHIFT_END_SELECTOR'],
  ['Day Off', 'DRIVER_DAY_OFF_SELECTOR'], ['Branch', 'DRIVER_BRANCH_SELECTOR']
];

function storageStateFromEnv() {
  if (!process.env.PORTAL_STORAGE_STATE_B64) return undefined;
  try { return JSON.parse(Buffer.from(process.env.PORTAL_STORAGE_STATE_B64, 'base64').toString('utf8')); }
  catch { throw new Error('PORTAL_STORAGE_STATE_B64 is not valid base64-encoded Playwright storage-state JSON.'); }
}

async function extractDrivers() {
  const chromiumModule = await import('@sparticuz/chromium');
  const chromium = chromiumModule.default ?? chromiumModule;
  const url = process.env.DISPATCH_URL || 'https://dispatching.londoncabegypt.com/AGM/191/UsersAvailability';
  const executablePath = await chromium.executablePath();
  const browser = await playwrightChromium.launch({
    args: chromium.args,
    executablePath,
    headless: true,
    defaultViewport: chromium.defaultViewport
  });
  let context;
  try {
    const state = storageStateFromEnv();
    context = await browser.newContext(state ? { storageState: state } : {});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });

    if (process.env.PORTAL_USERNAME && process.env.PORTAL_PASSWORD && process.env.LOGIN_USERNAME_SELECTOR && process.env.LOGIN_PASSWORD_SELECTOR && process.env.LOGIN_SUBMIT_SELECTOR) {
      const username = page.locator(process.env.LOGIN_USERNAME_SELECTOR).first();
      if (await username.count()) {
        await username.fill(process.env.PORTAL_USERNAME);
        await page.locator(process.env.LOGIN_PASSWORD_SELECTOR).first().fill(process.env.PORTAL_PASSWORD);
        await page.locator(process.env.LOGIN_SUBMIT_SELECTOR).first().click();
        await page.waitForLoadState('domcontentloaded').catch(() => {});
      }
    }

    if (process.env.AVAILABILITY_FILTER_SELECTOR) {
      await page.locator(process.env.AVAILABILITY_FILTER_SELECTOR).click();
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(700);

    const pageUrl = page.url();
    const loginLikely = /login|signin|account/i.test(pageUrl) || await page.locator('input[type="password"]').count() > 0;
    if (loginLikely) throw new Error('The dispatching portal appears to require authentication. Configure PORTAL_STORAGE_STATE_B64 or the confirmed PORTAL_LOGIN selectors and credentials in Vercel.');

    const drivers = await page.evaluate(({ cardSelector, fieldSelectors }) => {
      const clean = s => (s || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
      const text = el => clean(el?.innerText || el?.textContent || '');
      const valueFor = (root, selector) => selector ? text(root.querySelector(selector)) : '';
      const labelValue = (txt, labels) => {
        for (const label of labels) {
          const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const match = txt.match(new RegExp('(?:^|\\n)\\s*' + escaped + '\\s*[:：-]?\\s*([^\\n]+)', 'i'));
          if (match) return clean(match[1]);
        }
        return '';
      };
      const normalizeRamp = raw => {
        const value = (raw || '').toLowerCase();
        if (/\b(no|false|without|لا|بدون)\b/.test(value)) return 'No';
        if (/\b(yes|true|with|نعم|يوجد)\b/.test(value)) return 'Yes';
        return '';
      };
      const fromText = root => {
        const value = text(root);
        const phone = (value.match(/(?:\+?\d[\d ()-]{7,}\d)/) || [])[0] || '';
        let name = labelValue(value, ['Driver Name', 'Name', 'اسم السائق']);
        if (!name) name = text(root.querySelector('a, h1, h2, h3, h4, strong, b'));
        const car = labelValue(value, ['Car Details', 'Car Detail', 'Vehicle', 'السيارة']);
        const ramp = labelValue(value, ['Has Ramp', 'Ramp', 'Wheelchair Ramp', 'رامب']);
        const start = labelValue(value, ['Shift Start', 'Start Time', 'From', 'بداية الوردية', 'من']);
        const end = labelValue(value, ['Shift End', 'End Time', 'To', 'نهاية الوردية', 'إلى']);
        const day = labelValue(value, ['Day Off', 'Off Day', 'يوم الإجازة']);
        const branch = labelValue(value, ['Branch', 'الفرع']);
        return { 'Driver Name': name, 'Phone Number': phone, 'Car Details': car, 'Has Ramp': normalizeRamp(ramp), 'Shift Start': start, 'Shift End': end, 'Day Off': day, 'Branch': branch };
      };
      let roots = cardSelector ? [...document.querySelectorAll(cardSelector)] : [];
      if (!roots.length) {
        const tableRows = [...document.querySelectorAll('table tr')].filter(row => row.querySelectorAll('td').length >= 2);
        if (tableRows.length) {
          return tableRows.map(row => {
            const cells = [...row.querySelectorAll('td')].map(text);
            const joined = cells.join('\n');
            const find = regex => cells.find(value => regex.test(value)) || '';
            const phone = (joined.match(/(?:\+?\d[\d ()-]{7,}\d)/) || [])[0] || '';
            const rowData = {
              'Driver Name': cells[0] || '', 'Phone Number': phone,
              'Car Details': find(/\b(car|vehicle|LEVC|TX|سيارة)\b/i),
              'Has Ramp': normalizeRamp(find(/ramp|رامب/i)),
              'Shift Start': '', 'Shift End': '', 'Day Off': '', 'Branch': ''
            };
            for (const [field, selector] of Object.entries(fieldSelectors || {})) {
              if (selector) {
                const matched = row.querySelector(selector);
                if (matched) rowData[field] = text(matched);
              }
            }
            return rowData;
          });
        }
        const candidates = [...document.querySelectorAll('article, li, section, div')].filter(el => {
          const value = text(el);
          return /(?:\+?\d[\d ()-]{7,}\d)/.test(value) && value.length > 25 && value.length < 1800;
        });
        roots = candidates.filter(el => ![...el.children].some(child => /(?:\+?\d[\d ()-]{7,}\d)/.test(text(child)) && text(child).length > 25));
      }
      return roots.map(root => {
        const row = fromText(root);
        for (const [field, selector] of Object.entries(fieldSelectors || {})) if (selector) row[field] = valueFor(root, selector) || row[field];
        if (row['Has Ramp']) row['Has Ramp'] = normalizeRamp(row['Has Ramp']) || row['Has Ramp'];
        return row;
      }).filter(row => row['Driver Name'] || row['Phone Number']);
    }, {
      cardSelector: process.env.DRIVER_CARD_SELECTOR || '',
      fieldSelectors: Object.fromEntries(FIELDS.map(([field, env]) => [field, process.env[env] || '']))
    });

    const unique = [...new Map(drivers.map(driver => [((driver['Phone Number'] || '') + '|' + (driver['Driver Name'] || '')).toLowerCase(), driver])).values()];
    const warnings = [];
    if (!unique.length) warnings.push('No driver records were detected. Confirm that the account can access the availability page and configure the portal CSS selectors.');
    if (unique.some(driver => !driver['Shift Start'] || !driver['Shift End'])) warnings.push('Some shift times were not detected. Configure the matching selectors using the authenticated portal DOM.');
    if (unique.some(driver => !driver['Has Ramp'])) warnings.push('Ramp availability is unknown for some records. Blank does not mean No.');
    return { drivers: unique, warnings };
  } finally {
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

module.exports = { extractDrivers };
