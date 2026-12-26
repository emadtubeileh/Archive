const { chromium, devices } = require('playwright');
(async () => { const b = await chromium.launch(); let fail = 0;
  for (const [n, o] of [['phone 390', devices['iPhone 14']], ['phone 360', { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['phone 430', { viewport: { width: 430, height: 900 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    const c = await b.newContext(o); const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto('http://localhost:8001/'); await p.waitForTimeout(2500);
    if (n === 'desktop') { await p.locator('.menu summary').click(); await p.locator('#fillBtn').click(); await p.waitForTimeout(800); }
    await p.locator('#loft [data-case="0"]').dispatchEvent('click'); await p.waitForTimeout(600);
    const r = await p.evaluate(() => { const out = { counts: {}, bad: [], w: [], fill: [], decorRows: 0, rows: 0, caseBad: [] };
      const cases = [...document.querySelectorAll('.case')];
      cases.forEach((cs, ci) => { const S = cs.querySelector('.shelf').getBoundingClientRect(), C = cs.getBoundingClientRect(); const rows = [...cs.querySelectorAll('.shelf-row')];
        if (Math.abs(S.height - rows.reduce((t, x) => t + x.getBoundingClientRect().height, 0)) > 1) out.caseBad.push(ci);
        rows.forEach((row, ri) => { const R = row.getBoundingClientRect(); const kids = [...row.children]; if (!kids.length) return; out.rows++;
          const books = kids.filter(k => k.classList.contains('book')); out.counts[books.length] = (out.counts[books.length] || 0) + 1; if (kids.length > books.length) out.decorRows++;
          books.forEach(k => out.w.push(k.getBoundingClientRect().width));
          const right = Math.max(...kids.map(k => k.getBoundingClientRect().right)); out.fill.push((right - (S.left + parseFloat(getComputedStyle(cs.querySelector('.shelf')).paddingLeft))) / row.getBoundingClientRect().width);
          kids.forEach(k => { const q = k.getBoundingClientRect(); if (q.left < S.left - 1 || q.right > S.right - 1 || q.top < S.top - 1 || q.bottom > S.bottom + 1 || q.bottom > R.bottom + 1) out.bad.push(`${ci}.${ri}`); }); }); });
      out.inner = document.querySelector('.shelf-row').getBoundingClientRect().width; out.nCases = cases.length; out.heights = cases.slice(0, 5).map(c => Math.round(c.getBoundingClientRect().height)).join(','); return out; });
    const full = Object.entries(r.counts).filter(([k]) => +k < 6 || +k > 8);
    console.log(n, '| shelf', r.inner, 'px | shelves', r.rows, '| books per shelf', JSON.stringify(r.counts), '| with ornaments', r.decorRows, '| spine px', Math.min(...r.w).toFixed(1), '-', Math.max(...r.w).toFixed(1), '| fill', Math.min(...r.fill.slice(0, -1)).toFixed(2), '-', Math.max(...r.fill).toFixed(2), '| cases', r.nCases, r.heights, '| outside', r.bad.length, '| frame mismatch', r.caseBad.length, '| errors', errs.length);
    if (r.bad.length || r.caseBad.length || errs.length || full.reduce((t, [, v]) => t + v, 0) > 1 || Math.min(...r.w) < 27.8 || Math.max(...r.w) > 58.1) { fail++; console.log('  FAIL', JSON.stringify(full), r.bad.slice(0, 8)); }
    if (n === 'phone 390') await p.screenshot({ path: '/tmp/claude-0/s/041344607698/scratchpad/shelf-phone.png', fullPage: true });
    if (n === 'desktop') { await p.locator('#zoomBtn').click(); await p.waitForTimeout(500); await p.screenshot({ path: '/tmp/claude-0/s/041344607698/scratchpad/shelf-desktop.png', fullPage: true }); }
    await c.close(); }
  await b.close(); console.log(fail ? 'FAILED' : 'ALL OK'); })();
