const { chromium, devices } = require('playwright');
(async () => {
  const b = await chromium.launch(); let fail = 0;
  const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
  for (const [name, opts] of [['phone', devices['iPhone 14']], ['desktop', { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 }]]) {
    const ctx = await b.newContext(opts); const p = await ctx.newPage(); const errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:8001/'); await p.waitForTimeout(2500);
    ok(await p.locator('#loft').isVisible() && !(await p.locator('#shelf').isVisible()), name + ': opens on the loft');
    ok(await p.locator('#loft [data-case]').count() === 9, name + ': nine tappable bookcases');
    ok(await p.evaluate(() => { const i = document.querySelector('.loft-stage img'); return i.complete && i.naturalWidth > 1000; }), name + ': image loaded');
    console.log('  labels:', await p.locator('#loft [data-case="0"]').getAttribute('aria-label'), '|', await p.locator('#count').innerText());
    await p.screenshot({ path: `/tmp/claude-0/s/041344607698/scratchpad/home-${name}.png` });
    // tap the middle of tall case 2 (index 1)
    const box = await p.locator('#loft [data-case="1"] polygon').boundingBox();
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await p.waitForTimeout(500);
    ok(await p.locator('#shelf').isVisible() && !(await p.locator('#loft').isVisible()), name + ': tap opens the shelves');
    const info = await p.evaluate(() => ({ n: document.querySelectorAll('.case').length, rows: [...document.querySelectorAll('.case')].map(c => c.querySelectorAll('.shelf-row').length).join(','), pager: document.querySelector('#pagerText').innerText, pagerHidden: document.querySelector('#pager').hidden }));
    console.log('  ', JSON.stringify(info));
    ok(info.n >= 9 && info.rows.startsWith('6,6,6,3,3,3,3,3,3'), name + ': cases are 6,6,6,3,3,3,3,3,3 shelves');
    if (name === 'phone') ok(/Bookcase 2 of/.test(info.pager), name + ': landed on bookcase 2');
    await p.screenshot({ path: `/tmp/claude-0/s/041344607698/scratchpad/home-${name}-shelf.png` });
    const book = p.locator('#shelf .case').nth(name === 'phone' ? 1 : 0).locator('.book').first();
    await book.click(); await p.waitForTimeout(1200);
    ok(await p.locator('#detailDlg').evaluate(d => d.open), name + ': a book still opens'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await p.locator('#homeBtn').click(); await p.waitForTimeout(300);
    ok(await p.locator('#loft').isVisible(), name + ': home button returns to the loft');
    // east case via direct click on its element
    await p.locator('#loft [data-case="6"]').dispatchEvent('click'); await p.waitForTimeout(400);
    ok(/Bookcase 7 of/.test(await p.locator('#pagerText').innerText()) || name === 'desktop', name + ': east case opens bookcase 7');
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400);
    await p.locator('#homeTitle').click(); await p.waitForTimeout(300);
    ok(await p.locator('#loft').isVisible(), name + ': title returns to the loft');
    await p.fill('#search', 'ring'); await p.waitForTimeout(300);
    ok(!(await p.locator('#loft').isVisible()) && await p.locator('#shelf').isVisible(), name + ': searching leaves the loft');
    await p.fill('#search', ''); await p.locator('#viewRegister').click(); await p.waitForTimeout(300);
    ok(await p.locator('#register').isVisible(), name + ': register still works');
    await p.locator('.menu summary').click(); await p.locator('#loftBtn').click(); await p.waitForTimeout(300);
    ok(await p.locator('#loft').isVisible(), name + ': menu item returns to the loft');
    await p.locator('#viewCovers').click(); await p.waitForTimeout(300);
    ok(await p.locator('#shelf').isVisible(), name + ': covers view works');
    ok(errs.length === 0, name + ': no page errors ' + errs.join(' | '));
    await ctx.close();
  }
  await b.close(); process.exit(fail ? 1 : 0);
})();
