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
  ['Branch', 'DRIVER_BRANCH_SELECTOR']
];

async function extractDrivers(credentials = {}) {
  const portalUsername = typeof credentials.username === 'string' ? credentials.username.trim() : '';
  const portalPassword = typeof credentials.password === 'string' ? credentials.password : '';
  if (!credentials.storageState && (!portalUsername || !portalPassword)) {
    throw new Error('A valid Dispatching session is required. Please sign in again.');
  }
  const chromiumModule = await import('@sparticuz/chromium');
  const chromium = chromiumModule.default ?? chromiumModule;
  const url = process.env.DISPATCH_URL || 'https://dispatching.londoncabeg.com/AGM/191/UsersAvailability';
  const executablePath = await chromium.executablePath();
  const browser = await playwrightChromium.launch({
    args: chromium.args,
    executablePath,
    headless: true,
    defaultViewport: chromium.defaultViewport
  });

  let context;
  try {
    context = await browser.newContext(credentials.storageState ? { storageState: credentials.storageState } : {});
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });

    // Authenticate for this extraction only. Credentials arrive in the request
    // body and are never written to storage, environment variables, or logs.
    if (!credentials.storageState) {
    const passwordInput = page.locator('input[type="password"]').first();
    if (await passwordInput.count()) {
      const usernameCandidates = [
        'input[name*="user" i]',
        'input[id*="user" i]',
        'input[placeholder*="user" i]',
        'input[type="text"]',
        'input[type="email"]'
      ];
      let usernameInput = null;
      for (const selector of usernameCandidates) {
        const candidate = page.locator(selector).filter({ visible: true }).first();
        if (await candidate.count()) { usernameInput = candidate; break; }
      }
      if (!usernameInput) throw new Error('Could not identify the Dispatching username field on the sign-in page.');
      await usernameInput.fill(portalUsername);
      await passwordInput.fill(portalPassword);

      const submitCandidates = [
        'button[type="submit"]',
        'input[type="submit"]',
        'button:has-text("Sign in")',
        'button:has-text("Log in")',
        'button:has-text("Login")',
        'input[value*="Login" i]',
        'input[value*="Sign in" i]'
      ];
      let submitted = false;
      for (const selector of submitCandidates) {
        const candidate = page.locator(selector).filter({ visible: true }).first();
        if (await candidate.count()) {
          await candidate.click({ timeout: 10000, noWaitAfter: true });
          submitted = true;
          break;
        }
      }
      if (!submitted) throw new Error('Could not identify the Dispatching sign-in button.');
      // The portal may complete its postback/redirect after the click promise
      // resolves. Wait for the visible sign-in form to disappear instead of
      // treating any password element (including hidden/stale markup) as failure.
      await page.waitForFunction(() => {
        const password = [...document.querySelectorAll('input[type="password"]')];
        const visiblePassword = password.some(el => {
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' &&
            el.getClientRects().length > 0;
        });
        return !visiblePassword;
      }, { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(700);
      if (await page.locator('input[type="password"]:visible').count()) {
        const loginDetails = await page.evaluate(() => {
          const messages = [...document.querySelectorAll(
            '.validation-summary-errors, .field-validation-error, [role="alert"], .alert, .error'
          )].filter(el => {
            const style = getComputedStyle(el);
            return style.display !== 'none' && style.visibility !== 'hidden' &&
              el.getClientRects().length > 0;
          }).map(el => (el.innerText || el.textContent || '').trim())
            .filter(Boolean).slice(0, 3);
          return {
            title: document.title,
            url: location.href,
            messages
          };
        });
        throw new Error(
          'Dispatching sign-in page remained visible after submitting. ' +
          'Page: ' + loginDetails.title + '; URL: ' + loginDetails.url +
          (loginDetails.messages.length ? '; Message: ' + loginDetails.messages.join(' | ') : '')
        );
      }
    }


    }

    // Dispatching commonly sends a successful login to the default Tickets List
    // page even when the original request targeted UsersAvailability. Re-open
    // the requested page in the same authenticated browser context so cookies
    // and server session state are preserved.
    const targetPath = new URL(url).pathname.replace(/\/+$/, '');
    const currentPath = new URL(page.url()).pathname.replace(/\/+$/, '');
    if (currentPath !== targetPath) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForTimeout(900);
    }

    const availabilityPath = new URL(page.url()).pathname.replace(/\/+$/, '');
    if (availabilityPath !== targetPath) {
      throw new Error(
        'Dispatching redirected away from the requested Users Availability page. ' +
        'Requested path: ' + targetPath + '; final page: ' + page.url() +
        '; title: ' + (await page.title()) +
        '. This usually means the account cannot access that page or the portal route changed.'
      );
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
    const loginLikely = /login|signin/i.test(pageUrl) ||
      await page.locator('input[type="password"]:visible').count() > 0;
    if (loginLikely) {
      throw new Error('Dispatching is still showing its sign-in page. Check the username and password, then try again.');
    }

    const drivers = await page.evaluate(() => {
      const clean = value => String(value || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .trim();
      const read = (anchor, suffix) => {
        // All fields for a driver share the exact same ASP.NET control prefix
        // (for example ...ctl04_hlnk_DriverName / ...ctl04_lbl_Cellphone).
        // Resolve by that prefix to avoid accidentally reading another nested
        // driver's controls from a broad ancestor query.
        const prefix = anchor.id.replace(/_hlnk_DriverName$/, '');
        const el = document.getElementById(prefix + suffix);
        return clean(el?.innerText || el?.textContent || '');
      };
      const normalizeRamp = raw => {
        const value = clean(raw).toLowerCase();
        if (!value) return '';
        if (value.includes('بدون') || value.includes('لا يوجد') ||
            value.includes('ليس بها') || value.includes('لا تحتوي') ||
            /\b(no|false|without|not equipped)\b/i.test(value)) return 'No';
        // The live portal uses the exact Arabic label "السيارة بها سلم صعود"
        // and includes a wheelchair symbol. Both explicitly mean the car has a ramp.
        if (value.includes('سلم') || value.includes('♿') || value.includes('ramp') ||
            /\b(yes|true|with|equipped)\b/i.test(value)) return 'Yes';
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

        const rampDetails = read(anchor, '_lbl_CarHasRamp');
        const shiftName = shiftFor(anchor);
        const shift = parseShift(shiftName);
        const row = {
          'Driver Name': clean(anchor.innerText || anchor.textContent || ''),
          'Phone Number': read(anchor, '_lbl_Cellphone'),
          'Car Details': read(anchor, '_lbl_CarDetails'),
          // The portal's circled R marker in Car Details explicitly identifies a ramp-equipped vehicle.
          'Has Ramp': (read(anchor, '_lbl_CarDetails').includes('Ⓡ') || normalizeRamp(rampDetails) === 'Yes')
            ? 'Yes'
            : (normalizeRamp(rampDetails) || 'Unknown'),
          'Ramp Details': rampDetails,
          'Airport Permit': read(anchor, '_lbl_HasAirportPermit'),
          'Car Airport Permit': read(anchor, '_lbl_CarAirportPermit'),
          'Shift Start': shift.start,
          'Shift End': shift.end,
          'Day Off': read(anchor, '_lbl_DayOff'),
          'Branch': read(anchor, '_lbl_Branch'),
          'Shift Name': shiftName
        };

        if ((row['Car Details'] || '').includes('Ⓡ')) {
          row['Has Ramp'] = 'Yes';
        } else if (row['Ramp Details']) {
          row['Has Ramp'] = normalizeRamp(row['Ramp Details']) || 'Unknown';
        }
        return row;
      }).filter(row => row && (row['Driver Name'] || row['Phone Number']));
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


async function authenticateDispatching(username, password) {
  if (typeof username !== 'string' || !/^[^\s]{2,100}$/.test(username.trim()) ||
      typeof password !== 'string' || !password.length || password.length > 200) {
    throw new Error('Enter a valid Dispatching username and password.');
  }
  const chromiumModule = await import('@sparticuz/chromium');
  const chromium = chromiumModule.default ?? chromiumModule;
  const url = process.env.DISPATCH_URL || 'https://dispatching.londoncabeg.com/AGM/191/UsersAvailability';
  const executablePath = await chromium.executablePath();
  const browser = await playwrightChromium.launch({
    args: chromium.args, executablePath, headless: true, defaultViewport: chromium.defaultViewport
  });
  let context;
  try {
    context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
    const passwordInput = page.locator('input[type="password"]:visible').first();
    if (!(await passwordInput.count())) {
      throw new Error('Dispatching did not show a sign-in form. Confirm the portal URL and try again.');
    }
    const usernameSelectors = ['input[name*="user" i]','input[id*="user" i]','input[placeholder*="user" i]','input[type="text"]','input[type="email"]'];
    let usernameInput = null;
    for (const selector of usernameSelectors) {
      const candidate = page.locator(selector).filter({ visible: true }).first();
      if (await candidate.count()) { usernameInput = candidate; break; }
    }
    if (!usernameInput) throw new Error('Could not identify the Dispatching username field.');
    await usernameInput.fill(username.trim());
    await passwordInput.fill(password);
    const submitSelectors = ['button[type="submit"]','input[type="submit"]','button:has-text("Sign in")','button:has-text("Log in")','button:has-text("Login")','input[value*="Login" i]','input[value*="Sign in" i]'];
    let submitted = false;
    for (const selector of submitSelectors) {
      const candidate = page.locator(selector).filter({ visible: true }).first();
      if (await candidate.count()) { await candidate.click({ timeout: 10000, noWaitAfter: true }); submitted = true; break; }
    }
    if (!submitted) throw new Error('Could not identify the Dispatching sign-in button.');
    await page.waitForFunction(() => ![...document.querySelectorAll('input[type="password"]')].some(el => {
      const s=getComputedStyle(el); return s.display!=='none' && s.visibility!=='hidden' && el.getClientRects().length>0;
    }), { timeout: 20000 }).catch(() => {});
    if (await page.locator('input[type="password"]:visible').count()) {
      throw new Error('Dispatching rejected the username or password, or requires an additional sign-in step.');
    }
    const targetPath = new URL(url).pathname.replace(/\/+$/, '');
    if (new URL(page.url()).pathname.replace(/\/+$/, '') !== targetPath) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForTimeout(900);
    }
    if (new URL(page.url()).pathname.replace(/\/+$/, '') !== targetPath) {
      throw new Error('Dispatching sign-in succeeded but the account cannot open Users Availability.');
    }
    const storageState = await context.storageState();
    return { storageState, username: username.trim() };
  } finally {
    await context?.close().catch(() => {});
    await browser.close();
  }
}



async function extractTrips(credentials = {}) {
  if (!credentials.storageState) throw new Error('A valid Dispatching session is required. Please sign in again.');
  const chromiumModule = await import('@sparticuz/chromium');
  const chromium = chromiumModule.default ?? chromiumModule;
  const url = process.env.TRIPS_URL || 'https://dispatching.londoncabeg.com/AGM/294/Tickets/List';
  const browser = await playwrightChromium.launch({
    args: chromium.args, executablePath: await chromium.executablePath(),
    headless: true, defaultViewport: chromium.defaultViewport
  });
  let context;
  try {
    context = await browser.newContext({ storageState: credentials.storageState });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.waitForTimeout(900);
    if (/login|signin/i.test(page.url()) || await page.locator('input[type="password"]:visible').count()) {
      throw new Error('Dispatching session expired. Sign in again to continue.');
    }
    const targetPath = '/' + new URL(url).pathname.split('/').filter(Boolean).join('/');
    if ('/' + new URL(page.url()).pathname.split('/').filter(Boolean).join('/') !== targetPath) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 35000 });
      await page.waitForTimeout(900);
    }
    if ('/' + new URL(page.url()).pathname.split('/').filter(Boolean).join('/') !== targetPath) {
      throw new Error('Your Dispatching account could not open the Trips List page. Check page access or the portal route.');
    }

    let searchTriggered = false;
    for (const selector of ['input[type="submit"][value="Search" i]','input[type="button"][value="Search" i]','button:has-text("Search")','input[value="Search" i]']) {
      const control = page.locator(selector).filter({ visible: true }).first();
      if (await control.count()) {
        await control.click({ timeout: 10000, noWaitAfter: true });
        searchTriggered = true;
        await page.waitForLoadState('domcontentloaded', { timeout: 8000 }).catch(() => {});
        await page.waitForTimeout(1200);
        break;
      }
    }

    const provinceCombo = page.locator('input[id*="Governorate" i],input[name*="Governorate" i],input[id*="Province" i],input[name*="Province" i]').filter({visible:true}).first();
    if (await provinceCombo.count()) {
      await provinceCombo.click({timeout:3000}).catch(()=>{});
      await page.waitForTimeout(650);
    }
    const provinceOptions = await page.evaluate(() => {
      const clean = v => String(v || '').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
      const fields = [...document.querySelectorAll('input,select,[role="combobox"]')].filter(el =>
        /province|governorate/i.test((el.id||'')+' '+(el.name||'')+' '+(el.getAttribute('aria-label')||''))
      );
      const values = new Set();
      for (const field of fields) {
        if (field.tagName === 'SELECT') {
          [...field.options].forEach(option => { const value=clean(option.text); if(value && !/select|choose/i.test(value)) values.add(value); });
          continue;
        }
        const root=field.closest('.RadComboBox,.rcbSlide,[class*="RadComboBox"]')||field.parentElement?.parentElement;
        [...(root?.querySelectorAll('li,.rcbItem,.rcbHovered,[role="option"]')||[])].forEach(item=>{
          const value=clean(item.innerText||item.textContent); if(value&&!/select|choose/i.test(value))values.add(value);
        });
        const prefix=(field.id||field.name||'').replace(/_Input$|_ClientState$|_Arrow$|_Image$|_Label$/,'');
        if(prefix && window.CSS?.escape) document.querySelectorAll('[id^="'+CSS.escape(prefix)+'"]').forEach(node=>{
          if(node.matches('li,.rcbItem,[role="option"]')){const value=clean(node.innerText||node.textContent);if(value)values.add(value);}
        });
      }
      return [...values].sort((a,b)=>a.localeCompare(b));
    });
    const readCurrentGrid = () => page.evaluate(() => {
      const clean = v => String(v || '').replace(/\u00a0/g,' ').replace(/[\t ]+/g,' ').trim();
      const tables = [...document.querySelectorAll('table')].map(table => {
        const headers = [...table.querySelectorAll('thead tr:last-child th, tr.rgHeader th, tr:first-child th')]
          .map(cell => clean(cell.innerText || cell.textContent));
        const rows = [...table.querySelectorAll('tbody tr, tr.rgRow, tr.rgAltRow')]
          .filter(row => !row.querySelector('th') && row.querySelectorAll('td').length > 1)
          .map(row => ({
            values: [...row.querySelectorAll(':scope > td')].map(cell => clean(cell.innerText || cell.textContent)),
            detailsUrl: row.querySelector('a[href*="Details"], a[id*="Details"], a[title*="Details" i]')?.href || '',
            rowText: clean(row.innerText || row.textContent)
          })).filter(row => row.values.some(Boolean));
        const score = rows.length * 100 + headers.length * 5;
        return { headers, rows, score, id: table.id || '', className: String(table.className || '') };
      }).sort((x,y)=>y.score-x.score);
      const best = tables[0] || {headers:[],rows:[],id:'',className:''};
      const filters = [...document.querySelectorAll('input,select')].filter(el => {
        const s=getComputedStyle(el); return s.display!=='none' && s.visibility!=='hidden' && el.getClientRects().length;
      }).map(el => ({id:el.id||'',name:el.name||'',type:el.type||el.tagName.toLowerCase(),label:clean(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.name || el.id)})).slice(0,60);
      return {
        title:document.title,url:location.href,headers:best.headers,rows:best.rows,
        gridId:best.id,gridClass:best.className,
        candidateTables:tables.slice(0,5).map(t=>({id:t.id,rows:t.rows.length,headers:t.headers})),
        visibleFilters:filters,
        pager:[...document.querySelectorAll('.rgPager, [id*="Pager"], .RadGridPager')].map(el=>clean(el.innerText)).filter(Boolean).slice(0,5),
        noRecords:clean(document.querySelector('.rgNoRecords, .rgNoRecords td, .empty')?.innerText || '')
      };
    });

    const allRows = [];
    const seen = new Set();
    const pages = [];
    let pagesVisited = 0;
    for (let pageNo=0; pageNo<100; pageNo++) {
      const snapshot = await readCurrentGrid();
      if (pageNo===0) pages.push({headers:snapshot.headers,gridId:snapshot.gridId,candidateTables:snapshot.candidateTables,visibleFilters:snapshot.visibleFilters,pager:snapshot.pager,noRecords:snapshot.noRecords});
      const headers = snapshot.headers;
      for (const row of snapshot.rows) {
        const record = {};
        row.values.forEach((value,index)=>{ record[headers[index] || ('Column '+(index+1))] = value; });
        record.__detailsUrl = row.detailsUrl;
        const key = row.detailsUrl || JSON.stringify(row.values);
        if (!seen.has(key)) { seen.add(key); allRows.push(record); }
      }
      const next = page.locator('input.rgPageNext, a.rgPageNext, button.rgPageNext').filter({visible:true}).first();
      if (!(await next.count())) break;
      const canAdvance = await next.evaluate(el => {
        const parent=el.closest('td,span,div') || el.parentElement;
        const cls=((el.className||'')+' '+(parent?.className||'')).toLowerCase();
        return !el.disabled && el.getAttribute('aria-disabled')!=='true' &&
          !/rgpagedisabled|disabled/.test(cls) && getComputedStyle(el).visibility!=='hidden';
      }).catch(()=>false);
      if (!canAdvance) break;
      await next.click({timeout:8000,noWaitAfter:true}).catch(()=>{});
      await page.waitForTimeout(900);
      const changed = await readCurrentGrid();
      if (changed.rows.length===snapshot.rows.length &&
          JSON.stringify(changed.rows.map(r=>r.values))===JSON.stringify(snapshot.rows.map(r=>r.values))) break;
    }
    const diagnostics = {
      title:await page.title(),url:page.url(),searchTriggered,
      pagesVisited,rowsDetected:allRows.length,
      grid:pages[0] || {headers:[],candidateTables:[],visibleFilters:[]}
    };
    if (!allRows.length) {
      return { trips:[], provinces:provinceOptions, warnings:['No trip rows were detected. The page structure was inspected; review the diagnostics before adjusting the grid selectors.'], diagnostics };
    }
    return { trips:allRows, provinces:provinceOptions, warnings:[], diagnostics };
  } finally {
    await context?.close().catch(()=>{});
    await browser.close();
  }
}

async function inspectTripControls(credentials = {}) {
  if (!credentials.storageState) throw new Error('A valid Dispatching session is required. Please sign in again.');
  const ticketId = String(credentials.ticketId || '').trim();
  if (!ticketId) throw new Error('Ticket ID is required.');
  const chromiumModule = await import('@sparticuz/chromium');
  const chromium = chromiumModule.default ?? chromiumModule;
  const listUrl = process.env.TRIPS_URL || 'https://dispatching.londoncabeg.com/AGM/294/Tickets/List';
  const browser = await playwrightChromium.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true, defaultViewport: chromium.defaultViewport });
  let context;
  try {
    context = await browser.newContext({ storageState: credentials.storageState });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(listUrl, { waitUntil:'domcontentloaded', timeout:35000 });
    await page.waitForTimeout(700);
    if (/login|signin/i.test(page.url()) || await page.locator('input[type="password"]:visible').count()) throw new Error('Dispatching session expired. Sign in again to continue.');
    for (const selector of ['input[type="submit"][value="Search" i]','input[type="button"][value="Search" i]','button:has-text("Search")','input[value="Search" i]']) {
      const control=page.locator(selector).filter({visible:true}).first();
      if (await control.count()) {
        await control.click({timeout:10000,noWaitAfter:true}).catch(()=>{});
        await page.waitForLoadState('domcontentloaded',{timeout:7000}).catch(()=>{});
        await page.waitForTimeout(900); break;
      }
    }
    let row=null;
    for(let pageNo=0;pageNo<100;pageNo++){
      const candidate=page.locator('tr').filter({hasText:ticketId}).filter({has:page.locator('td')}).first();
      if(await candidate.count()){row=candidate;break;}
      const before=await page.locator('tr.rgRow, tr.rgAltRow').allInnerTexts().catch(()=>[]);
      const next=page.locator('input.rgPageNext, a.rgPageNext, button.rgPageNext').filter({visible:true}).first();
      if(!(await next.count()))break;
      const canAdvance=await next.evaluate(el=>{
        const parent=el.closest('td,span,div')||el.parentElement;
        const cls=((el.className||'')+' '+(parent?.className||'')).toLowerCase();
        return !el.disabled&&el.getAttribute('aria-disabled')!=='true'&&!/rgpagedisabled|disabled/.test(cls)&&getComputedStyle(el).visibility!=='hidden';
      }).catch(()=>false);
      if(!canAdvance)break;
      await next.click({timeout:8000,noWaitAfter:true}).catch(()=>{});
      await page.waitForTimeout(850);
      const after=await page.locator('tr.rgRow, tr.rgAltRow').allInnerTexts().catch(()=>[]);
      if(JSON.stringify(before)===JSON.stringify(after))break;
    }
    if(!row)return{ticketId,found:false,openedDetails:false,pageUrl:new URL(page.url()).pathname,message:'Ticket not found after checking the available Trips List pages.'};
    const rowInfo=await row.evaluate(el=>{
      const clean=v=>String(v||'').replace(/\s+/g,' ').trim();
      return{text:clean(el.innerText),id:el.id||'',className:String(el.className||''),
        links:[...el.querySelectorAll('a')].map(a=>({text:clean(a.innerText),title:a.title||'',href:a.href||'',path:(a.getAttribute('href')||'').split('?')[0],onclick:a.getAttribute('onclick')||''})),
        buttons:[...el.querySelectorAll('button,input[type="button"],input[type="submit"]')].map(b=>({text:clean(b.innerText||b.value),id:b.id||'',name:b.name||'',onclick:b.getAttribute('onclick')||''}))};
    });
    const listSnapshot={title:await page.title(),url:new URL(page.url()).pathname,row:rowInfo};
    const detailsLink=rowInfo.links.find(x=>/\/AGM\/181\/Tickets\/Details\//i.test(x.path));
    let openedDetails=false,detailsNavigationError='',detailsSnapshot=null;
    if(!detailsLink?.href)detailsNavigationError='The matching row does not contain a Details URL under /AGM/181/Tickets/Details/.';
    else{
      try{
        await page.goto(new URL(detailsLink.href,listUrl).href,{waitUntil:'domcontentloaded',timeout:25000});
        await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});
        await page.waitForTimeout(650);
        const actualPath=new URL(page.url()).pathname;
        openedDetails=/\/AGM\/181\/Tickets\/Details\//i.test(actualPath);
        if(!openedDetails)detailsNavigationError='Dispatching did not navigate to the ticket Details route. Final page: '+actualPath;
        else {
          const requestedDriver = String(credentials.driverName || '').trim();
          if (requestedDriver) {
            const driverInput = page.locator('input[id*="RadComboBox_AllDrivers"][id$="_Input"]').first();
            if (!(await driverInput.count())) throw new Error('Dispatching All Drivers control was not found.');
            await driverInput.click();
            await page.waitForTimeout(250);
            const driverOptions = page.locator('.rcbSlide:visible li.rcbItem, .rcbSlide:visible li[role="option"]');
            const selected = await driverOptions.evaluateAll((items, name) => {
              const clean = value => String(value || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
              const match = items.find(item => clean(item.innerText || item.textContent) === name);
              if (match) { match.click(); return true; }
              return false;
            }, requestedDriver);
            if (!selected) throw new Error('Driver was not found in Dispatching All Drivers: ' + requestedDriver);
            await page.waitForTimeout(500);
            const updateCars = page.locator('#MainContent_btn_HiddenUpdateCars').first();
            if (await updateCars.count()) {
              await updateCars.evaluate(el => el.click());
              await page.waitForTimeout(1000);
              await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
            }
          }
          // Telerik RadComboBox options are populated only after opening each dropdown.
          const comboArrows=page.locator('.RadComboBox .rcbArrow, .rcbArrowCell a, [id*="RadComboBox_"] .rcbArrow');
          const arrowCount=Math.min(await comboArrows.count(),20);
          for(let i=0;i<arrowCount;i++){
            await comboArrows.nth(i).click({timeout:1500}).catch(()=>{});
            await page.waitForTimeout(120);
          }
          detailsSnapshot=await page.evaluate(()=>{
          const clean=v=>String(v||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
          const visible=el=>{const s=getComputedStyle(el);return s.display!=='none'&&s.visibility!=='hidden'&&el.getClientRects().length>0;};
          const controls=[...document.querySelectorAll('input,select,textarea,button')].filter(visible).map(el=>{
            const tag=el.tagName.toLowerCase(),type=(el.type||tag).toLowerCase();
            const sensitive=/password|hidden/i.test(type)||/viewstate|eventvalidation|eventtarget|eventargument|auth|token|csrf|cookie|session/i.test((el.name||'')+' '+(el.id||''));
            return{tag,type,id:el.id||'',name:el.name||'',label:clean(el.labels?.[0]?.innerText||el.getAttribute('aria-label')||el.getAttribute('placeholder')||el.name||el.id),
              value:sensitive||tag==='select'?undefined:clean(el.value||''),disabled:!!el.disabled,
              options:tag==='select'?[...el.options].map(o=>({text:clean(o.text),value:o.value,selected:o.selected,disabled:o.disabled})).slice(0,150):undefined,
              text:tag==='button'?clean(el.innerText||el.value):undefined,onclick:el.getAttribute('onclick')||''};
          }).slice(0,220);
          const forms=[...document.forms].map(f=>({id:f.id||'',name:f.name||'',method:(f.method||'GET').toUpperCase(),action:new URL(f.action,location.href).pathname,
            controls:[...f.querySelectorAll('input,select,textarea,button')].map(el=>({tag:el.tagName.toLowerCase(),type:(el.type||'').toLowerCase(),id:el.id||'',name:el.name||'',disabled:!!el.disabled}))}));
          const scripts=[...document.scripts].map(s=>s.textContent||'').join('\n');
          const postbackScripts=[...new Set(scripts.match(/__doPostBack\s*\([^)]{0,300}\)/g)||[])].slice(0,50);
          const comboOptions={};
          for (const combo of document.querySelectorAll('.RadComboBox[id], [id*="RadComboBox_"]')) {
            const id=combo.id||'';
            const key=id.replace(/^ctl00_MainContent_RadComboBox_/,'').replace(/Panel$/,'');
            if (!key) continue;
            const items=[...combo.querySelectorAll('li.rcbItem, li[role="option"], .rcbList li')]
              .map(item=>clean(item.innerText||item.textContent))
              .filter(value=>value && !/^select$/i.test(value));
            if (items.length) comboOptions[key]=[...new Set(items)];
          }
          const htmlSnippets=[...document.querySelectorAll('select,[id*="Driver"],[id*="Car"],[id*="Status"],[id*="Cancel"],button,input[type="submit"]')].filter(visible).slice(0,35).map(el=>{
            const clone=el.cloneNode(true);
            clone.querySelectorAll('input').forEach(x=>x.removeAttribute('value'));
            clone.querySelectorAll('option').forEach(x=>x.removeAttribute('value'));
            clone.querySelectorAll('input[type="hidden"]').forEach(x=>x.remove());
            return clone.outerHTML.slice(0,1200);
          });
          return{title:document.title,url:new URL(location.href).pathname,controls,forms,postbackScripts,htmlSnippets,comboOptions};
        });
        }
      }catch(error){detailsNavigationError=String(error?.message||error).slice(0,500);}
    }
    return{ticketId,found:true,openedDetails,detailsNavigationError:detailsNavigationError||undefined,listSnapshot,detailsSnapshot,snapshot:detailsSnapshot||listSnapshot};
  }finally{await context?.close().catch(()=>{});await browser.close();}
}


async function saveTripChanges(credentials = {}) {
  if (!credentials.storageState) throw new Error('A valid Dispatching session is required. Please sign in again.');
  const ticketId=String(credentials.ticketId||'').trim();
  if(!ticketId) throw new Error('Ticket ID is required.');
  const changes=credentials.changes||{};
  const expected=credentials.expected||{};
  const chromiumModule=await import('@sparticuz/chromium');
  const chromium=chromiumModule.default??chromiumModule;
  const listUrl=process.env.TRIPS_URL||'https://dispatching.londoncabeg.com/AGM/294/Tickets/List';
  const browser=await playwrightChromium.launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:true,defaultViewport:chromium.defaultViewport});
  let context;
  try{
    context=await browser.newContext({storageState:credentials.storageState});
    const page=await context.newPage();page.setDefaultTimeout(12000);
    await page.goto(listUrl,{waitUntil:'domcontentloaded',timeout:35000});await page.waitForTimeout(700);
    if(/login|signin/i.test(page.url())||await page.locator('input[type="password"]:visible').count())throw new Error('Dispatching session expired. Sign in again to continue.');
    for(const selector of ['input[type="submit"][value="Search" i]','input[type="button"][value="Search" i]','button:has-text("Search")','input[value="Search" i]']){
      const control=page.locator(selector).filter({visible:true}).first();
      if(await control.count()){await control.click({timeout:10000,noWaitAfter:true}).catch(()=>{});await page.waitForTimeout(900);break;}
    }
    let row=null;
    for(let pageNo=0;pageNo<100;pageNo++){
      const candidate=page.locator('tr').filter({hasText:ticketId}).filter({has:page.locator('td')}).first();
      if(await candidate.count()){row=candidate;break;}
      const next=page.locator('input.rgPageNext, a.rgPageNext, button.rgPageNext').filter({visible:true}).first();
      if(!(await next.count()))break;
      if(!(await next.isEnabled().catch(()=>false)))break;
      await next.click({noWaitAfter:true}).catch(()=>{});await page.waitForTimeout(700);
    }
    if(!row)throw new Error('Trip not found in Dispatching. No changes were made.');
    const href=await row.locator('a[href*="/AGM/181/Tickets/Details/"]').first().getAttribute('href').catch(()=>null);
    if(!href)throw new Error('Trip Details link was not found. No changes were made.');
    const detailsUrl=new URL(href,listUrl).href;
    await page.goto(detailsUrl,{waitUntil:'domcontentloaded',timeout:25000});await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});await page.waitForTimeout(700);
    if(!/\/AGM\/181\/Tickets\/Details\//i.test(page.url()))throw new Error('Could not open the real Trip Details page. No changes were made.');
    const readValue=async key=>{
      const input=page.locator('input[id*="RadComboBox_'+key+'"][id$="_Input"],input[id*="RadComboBox_'+key+'"]').first();
      return await input.count()?String(await input.inputValue()).replace(/\\s+/g,' ').trim():'';
    };
    const current={driver:await readValue('AllDrivers'),car:await readValue('Cars'),status:await readValue('TicketStatus')};
    const norm=v=>String(v||'').replace(/\\s+/g,' ').trim().toLowerCase();
    for(const key of ['driver','car','status']){
      if(Object.prototype.hasOwnProperty.call(expected,key) && norm(current[key])!==norm(expected[key])){
        throw new Error('This trip changed in Dispatching after it was opened. Current '+key+': "'+current[key]+'". Reload the trip before saving. No changes were made.');
      }
    }
    const selectComboOption=async(key,value)=>{
      const input=page.locator('input[id*="RadComboBox_'+key+'"][id$="_Input"],input[id*="RadComboBox_'+key+'"]').first();
      if(!(await input.count()))throw new Error('Dispatching control '+key+' was not found. No changes were saved.');
      await input.click();await page.waitForTimeout(250);
      const items=page.locator('.rcbSlide:visible li.rcbItem,.rcbSlide:visible li[role="option"]');
      const clicked=await items.evaluateAll((els,wanted)=>{
        const clean=v=>String(v||'').replace(/\\u00a0/g,' ').replace(/\\s+/g,' ').trim();
        const exact=els.find(el=>clean(el.innerText||el.textContent)===wanted);
        if(exact){exact.click();return true;}return false;
      },String(value).replace(/\\s+/g,' ').trim());
      if(!clicked)throw new Error('Exact option not found in Dispatching '+key+': '+value+'. No changes were saved.');
      await page.waitForTimeout(400);
    };
    const changedDriver=String(changes.driver||'').trim() && norm(changes.driver)!==norm(current.driver);
    if(changedDriver){
      await selectComboOption('AllDrivers',changes.driver);
      const reason=String(changes.driverChangeReason||'').trim();
      const reasonInput=page.locator('input[id*="ChangeDriverReasonPanel"],textarea[id*="ChangeDriverReasonPanel"]').first();
      if(await reasonInput.count()){
        if(!reason)throw new Error('Dispatching requires a reason for changing the assigned driver. Enter the reason before saving.');
        await reasonInput.fill(reason);
      }
      const updateCars=page.locator('#MainContent_btn_HiddenUpdateCars').first();
      if(await updateCars.count()){
        await updateCars.evaluate(el=>el.click());
        await page.waitForTimeout(1000);
        await page.waitForLoadState('networkidle',{timeout:2500}).catch(()=>{});
      }
    }
    if(String(changes.car||'').trim() && norm(changes.car)!==norm(current.car)) await selectComboOption('Cars',changes.car);
    if(String(changes.status||'').trim() && norm(changes.status)!==norm(current.status)) await selectComboOption('TicketStatus',changes.status);
    if(String(changes.cancellationReason||'').trim()) await selectComboOption('CancellationReason',changes.cancellationReason);
    const requested=[['AllDrivers',changes.driver],['Cars',changes.car],['TicketStatus',changes.status],['CancellationReason',changes.cancellationReason]]
      .filter(([,v])=>String(v||'').trim());
    if(!requested.length)throw new Error('There are no changes to save.');
    const save=page.locator('#MainContent_btn_Save,input[type="submit"][value*="Save" i],button:has-text("Save")').first();
    if(!(await save.count()))throw new Error('Save button was not found. No changes were submitted.');
    await save.click({timeout:12000,noWaitAfter:true});
    await page.waitForTimeout(1300);
    const validation=await page.locator('.validation-summary-errors,.field-validation-error,[role="alert"]').filter({visible:true}).allInnerTexts().catch(()=>[]);
    if(validation.some(v=>String(v||'').trim()))throw new Error('Dispatching validation: '+validation.join(' | ')+'. The trip was not confirmed as saved.');
    await page.goto(detailsUrl,{waitUntil:'domcontentloaded',timeout:25000}).catch(()=>{});
    await page.waitForTimeout(900);
    if(!/\/AGM\/181\/Tickets\/Details\//i.test(page.url()))throw new Error('Save was submitted, but the trip Details page could not be reopened for verification. Check Dispatching before retrying.');
    const verified=await page.evaluate(({requested})=>{
      const clean=v=>String(v||'').replace(/\\s+/g,' ').trim();
      const read=key=>{const el=document.querySelector('input[id*="RadComboBox_'+key+'"][id$="_Input"],input[id*="RadComboBox_'+key+'"]');return el?clean(el.value):'';};
      const checks=requested.map(([key,value])=>({key,expected:value,actual:read(key),ok:read(key).toLowerCase()===String(value).replace(/\\s+/g,' ').trim().toLowerCase()}));
      return{checks,verified:checks.length>0&&checks.every(x=>x.ok)};
    },{requested});
    if(!verified.verified)throw new Error('Save was submitted, but Dispatching did not confirm all requested values. Check the trip in Dispatching before retrying.');
    return{ticketId,verified:true,checks:verified.checks};
  }finally{await context?.close().catch(()=>{});await browser.close();}
}

module.exports = { extractDrivers, extractTrips, inspectTripControls, saveTripChanges, authenticateDispatching };
