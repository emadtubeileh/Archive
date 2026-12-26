const { chromium, devices } = require('playwright');
const ok = (c, m, x='') => console.log(c ? 'PASS' : 'FAIL', m, x);
(async () => { const b = await chromium.launch();
  // 1. no Firebase (preview copy): no sign-in page, avatar menu, profile, settings
  let c = await b.newContext({ ...devices['iPhone 14'] }), p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:8001/'); await p.waitForTimeout(2500);
  ok(await p.locator('#gate').isHidden(), 'preview: no sign-in page');
  await p.locator('.menu summary').click(); await p.waitForTimeout(200);
  ok(await p.locator('#profileBtn').isVisible() && await p.locator('#settingsBtn').isVisible(), 'avatar menu shows Profile and Settings');
  await p.screenshot({ path: 'ac1.png' });
  await p.locator('#profileBtn').click(); await p.waitForTimeout(300);
  ok(await p.locator('#profileDlg').evaluate(d => d.open), 'profile opens');
  const stats = await p.locator('.stat').allInnerTexts(); ok(stats.length === 10 && /103/.test(stats[0]), 'profile shows library numbers', stats.slice(0,3).join(' | ').replace(/\n/g,' '));
  await p.locator('#profName').fill('Madison Example'); await p.locator('#profName').blur(); await p.waitForTimeout(200);
  ok((await p.locator('#avatar').innerText()) === 'ME', 'name gives initials in the header', await p.locator('#avatar').innerText());
  await p.screenshot({ path: 'ac2.png' });
  // photo
  const png = require('fs').readFileSync('dog.png');
  await p.locator('#photoPick').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: png }); await p.waitForTimeout(700); await p.locator('#cropSave').click(); await p.waitForTimeout(300);
  ok(await p.locator('#avatar img').count() === 1, 'uploaded photo shows in the header');
  ok(await p.locator('#photoClear').isVisible(), 'photo can be removed');
  await p.locator('#profileDlg [data-close]').click();
  await p.locator('.menu summary').click(); await p.locator('#settingsBtn').click(); await p.waitForTimeout(300);
  ok(await p.locator('#exportBtn').isVisible() && await p.locator('#settingsDlg label:has(#importFile)').isVisible(), 'settings has export and import');
  ok(await p.locator('#signOutBtn').isHidden(), 'no sign out when there is no account');
  await p.screenshot({ path: 'ac3.png' });
  await p.locator('#settingsDlg [data-close]').click();
  // price on a book
  await p.locator('#loft a[data-case="0"]').click({ force: true }); await p.waitForTimeout(900);
  await p.locator('.book').first().click(); await p.waitForTimeout(1800);
  await p.locator('#priceIn').fill('24.50'); await p.locator('#priceIn').blur(); await p.locator('#detailDlg [data-close]').click(); await p.waitForTimeout(300);
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(400);
  await p.locator('.menu summary').click(); await p.locator('#profileBtn').click(); await p.waitForTimeout(300);
  const val = (await p.locator('.stat').nth(1).innerText()).replace(/\n/g, ' '); ok(/\$24\.50/.test(val) && /1 of 103/.test(val), 'price adds into library value', val);
  await p.reload(); await p.waitForTimeout(2000); ok(await p.locator('#avatar img').count() === 1, 'name and photo remembered after reload');
  ok(!errs.length, 'preview: no page errors', errs.join('; ')); await c.close();
  // 2. with Firebase (the real app files): sign-in page first
  c = await b.newContext({ ...devices['iPhone 14'] }); p = await c.newPage(); const e2 = []; p.on('pageerror', e => e2.push(e.message));
  await p.goto('http://localhost:8002/'); await p.waitForTimeout(3000);
  ok(await p.locator('#gate').isVisible(), 'app opens on the sign-in page');
  ok(await p.locator('header.top').isHidden() && await p.locator('.fab').isHidden() && await p.locator('#loft').isHidden(), 'nothing else is reachable before sign-in');
  await p.screenshot({ path: 'ac4.png' });
  await p.locator('#gateEmail').fill('nobody-check@example.com'); await p.locator('#gatePass').fill('not-a-real-password'); await p.locator('#gateGo').click(); await p.waitForTimeout(4000);
  ok(/don’t match/.test(await p.locator('#gateErr').innerText()), 'wrong password gives a clear message', await p.locator('#gateErr').innerText());
  await p.locator('#gateSwap').click(); ok(await p.locator('#gateName').isVisible() && (await p.locator('#gateGo').innerText()) === 'Create account', 'create-account mode asks for a name');
  await p.screenshot({ path: 'ac5.png' });
  ok(!e2.length, 'app: no page errors', e2.join('; ')); await b.close(); })();
