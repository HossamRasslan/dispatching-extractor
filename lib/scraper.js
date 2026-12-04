const { chromium: playwrightChromium } = require('playwright-core');

const FIELDS = [
  ['Driver Name', 'DRIVER_NAME_SELECTOR'],
  ['Phone Number', 'DRIVER_PHONE_SELECTOR'],
  ['Car Details', 'DRIVER_CAR_SELECTOR'],
  ['Has Ramp', 'DRIVER_RAMP_SELECTOR'],
  ['Ramp Details', 'DRIVER_RAMP_DETAILS_SELECTOR'],
  ['Airport Permit', 'DRIVER_AIRPORT_PERMIT_SELECTOR'],
  ['Car Airport Permit', 'DRIVER_CAR_AIRPORT_PERMIT_SELECTOR'],
  ['Shift Start', 'DRIVER_SHIFT_START_SELECTOR'],
  ['Shift End', 'DRIVER_SHIFT_END_SELECTOR'],
  ['Day Off', 'DRIVER_DAY_OFF_SELECTOR'],
  ['Branch', 'DRIVER_BRANCH_SELECTOR']
];

function storageStateFromEnv() {
  if (!process.env.PORTAL_STORAGE_STATE_B64) return undefined;
  try {
    return JSON.parse(Buffer.from(process.env.PORTAL_STORAGE_STATE_B64, 'base64').toString('utf8'));
  } catch {
    throw new Error('PORTAL_STORAGE_STATE_B64 is not valid base64-encoded Playwright storage-state JSON.');
  }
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

    if (process.env.PORTAL_USERNAME && process.env.PORTAL_PASSWORD &&
        process.env.LOGIN_USERNAME_SELECTOR && process.env.LOGIN_PASSWORD_SELECTOR &&
        process.env.LOGIN_SUBMIT_SELECTOR) {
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

    // The Availability page requires an explicit Search before the Telerik
    // shift grid is populated. Try common ASP.NET/Telerik Search controls.
    let searchTriggered = false;
    const searchSelectors = [
      'input[type="submit"][value="Search" i]',
      'input[type="button"][value="Search" i]',
      'button:has-text("Search")',
      'input[value="Search" i]'
    ];
    for (const selector of searchSelectors) {
      const control = page.locator(selector).filter({ visible: true }).first();
      if (await control.count()) {
        // ASP.NET __doPostBack may keep navigation pending while the
        // server processes the Telerik grid. Do not let Playwright's
        // navigation auto-wait turn a successful click into a timeout.
        await control.click({ timeout: 10000, noWaitAfter: true });
        searchTriggered = true;
        await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
        // Allow either a full postback or Telerik asynchronous postback to
        // finish updating the shift grid.
        await page.waitForTimeout(1800);
        break;
      }
    }
    await page.waitForTimeout(900);

    // Telerik RadGrid uses rgExpand for collapsed shift rows and rgCollapse
    // for rows that are already expanded. Expand every collapsed shift group
    // before looking for the nested driver-name links.
    let expandedShiftGroups = 0;
    for (let attempt = 0; attempt < 150; attempt++) {
      const expandButton = page.locator('input.rgExpand').first();
      if (!(await expandButton.count())) break;
      try {
        await expandButton.click({ timeout: 5000 });
        expandedShiftGroups++;
        // Telerik may update the nested grid through an asynchronous postback.
        await page.waitForTimeout(450);
      } catch (error) {
        // A postback can replace the button during the click. Retry the
        // current DOM rather than treating a transient detach as fatal.
        await page.waitForTimeout(500);
      }
    }

    // Wait for at least one driver row after expanding the shift groups.
    await page.waitForFunction(
      () => document.querySelectorAll("a[id$='_hlnk_DriverName']").length > 0 ||
            document.querySelectorAll('input.rgExpand').length === 0,
      { timeout: 12000 }
    ).catch(() => {});
    await page.waitForTimeout(500);

    const pageUrl = page.url();
    const loginLikely = /login|signin|account/i.test(pageUrl) ||
      await page.locator('input[type="password"]').count() > 0;
    if (loginLikely) {
      throw new Error('The dispatching portal appears to require authentication. Configure PORTAL_STORAGE_STATE_B64 or the confirmed portal login selectors and credentials in Vercel.');
    }

    const drivers = await page.evaluate(({ fieldSelectors }) => {
      const clean = value => String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
      const read = (root, suffix) => {
        const el = root?.querySelector(`[id$="${suffix}"]`);
        return clean(el?.innerText || el?.textContent || '');
      };
      const normalizeRamp = raw => {
        const value = clean(raw).toLowerCase();
        if (!value) return '';
        if (value.includes('بدون') || value.includes('لا يوجد') ||
            /\b(no|false|without)\b/i.test(value)) return 'No';
        if (value.includes('لديه سلم') || value.includes('يوجد سلم') ||
            value.includes('بسلم') || /\b(yes|true|with)\b/i.test(value)) return 'Yes';
        return '';
      };
      const shiftFor = anchor => {
        // Each expanded driver grid is rendered in a sibling detail row
        // immediately after its parent shift row. Its ID uses ctl114 while
        // the shift link may use ctl112, so IDs must not be matched.
        const grid = anchor.closest("div[id*='_grd_Users']");
        const detailRow = grid?.closest('tr');
        const shiftRow = detailRow?.previousElementSibling;
        const link = shiftRow?.querySelector("a[id$='_hlnk_ShiftName']");
        return clean(link?.innerText || link?.textContent || '');
      };
      const parseShift = value => {
        const match = value.match(/\bFrom\s+(\d{1,2}:\d{2})\s+to\s+(\d{1,2}:\d{2})\b/i);
        return match ? { start: match[1].padStart(5, '0'), end: match[2].padStart(5, '0') } : { start: '', end: '' };
      };

      const anchors = [...document.querySelectorAll("a[id$='_hlnk_DriverName']")];
      return anchors.map(anchor => {
        // Driver details span several rows inside innerDriverTable. The
        // nearest tbody belongs only to the first nested row and misses the
        // phone, car, permit, ramp, day-off and branch fields.
        const driverRoot = anchor.closest('table.innerDriverTable') || anchor.closest('tr');
        if (!driverRoot) return null;

        const rampDetails = read(driverRoot, '_lbl_CarHasRamp');
        const shiftName = shiftFor(anchor);
        const shift = parseShift(shiftName);
        const row = {
          'Driver Name': clean(anchor.innerText || anchor.textContent || ''),
          'Phone Number': read(driverRoot, '_lbl_Cellphone'),
          'Car Details': read(driverRoot, '_lbl_CarDetails'),
          'Has Ramp': normalizeRamp(rampDetails),
          'Ramp Details': rampDetails,
          'Airport Permit': read(driverRoot, '_lbl_HasAirportPermit'),
          'Car Airport Permit': read(driverRoot, '_lbl_CarAirportPermit'),
          'Shift Start': shift.start,
          'Shift End': shift.end,
          'Day Off': read(driverRoot, '_lbl_DayOff'),
          'Branch': read(driverRoot, '_lbl_Branch'),
          'Shift Name': shiftName
        };

        // Optional verified selectors can override individual values.
        for (const [field, selector] of Object.entries(fieldSelectors || {})) {
          if (!selector) continue;
          const element = driverRoot.querySelector(selector);
          if (element) row[field] = clean(element.innerText || element.textContent || '');
        }
        if (row['Ramp Details'] && !row['Has Ramp']) {
          row['Has Ramp'] = normalizeRamp(row['Ramp Details']);
        }
        return row;
      }).filter(row => row && (row['Driver Name'] || row['Phone Number']));
    }, {
      fieldSelectors: Object.fromEntries(FIELDS.map(([field, env]) => [field, process.env[env] || '']))
    });

    const unique = [...new Map(
      drivers.map(driver => [
        ((driver['Phone Number'] || '') + '|' + (driver['Driver Name'] || '')).toLowerCase(),
        driver
      ])
    ).values()];

    const diagnostics = await page.evaluate(() => ({
      title: document.title,
      url: location.href,
      shiftLinks: document.querySelectorAll("a[id$='_hlnk_ShiftName']").length,
      collapsedShiftGroups: document.querySelectorAll('input.rgExpand').length,
      expandedShiftGroups: document.querySelectorAll('input.rgCollapse').length,
      driverGrids: document.querySelectorAll("div[id*='_grd_Users']").length,
      driverNameLinks: document.querySelectorAll("a[id$='_hlnk_DriverName']").length,
      passwordInputs: document.querySelectorAll('input[type="password"]').length
    }));

    const warnings = [];
    if (!unique.length) {
      warnings.push(
        'No driver records were detected. ' +
        `Diagnostics: Search triggered=${searchTriggered}; shift links=${diagnostics.shiftLinks}; ` +
        `expanded groups=${diagnostics.expandedShiftGroups}; collapsed groups=${diagnostics.collapsedShiftGroups}; ` +
        `nested driver grids=${diagnostics.driverGrids}; driver links=${diagnostics.driverNameLinks}; ` +
        `page=${diagnostics.url}; title=${diagnostics.title}.`
      );
    }
    if (unique.some(driver => !driver['Shift Start'] || !driver['Shift End'])) {
      warnings.push('Shift times were not detected for some records. Confirm that each driver grid is nested inside its parent shift row and that the shift link contains “From HH:MM to HH:MM”.');
    }
    if (unique.some(driver => !driver['Has Ramp'])) {
      warnings.push('Ramp availability is unknown for some records. Blank does not mean No.');
    }
    return { drivers: unique, warnings, diagnostics };
  } finally {
    await context?.close().catch(() => {});
    await browser.close();
  }
}

module.exports = { extractDrivers };
