const { chromium, devices } = require('playwright');
(async () => { const b = await chromium.launch();
  for (const [n, o] of [['phone', devices['iPhone 14']], ['desktop', { viewport: { width: 1280, height: 900 } }]]) {
    const c = await b.newContext(o); const p = await c.newPage(); await p.goto('http://localhost:8001/'); await p.waitForTimeout(2500);
    await p.locator('#loft [data-case="0"]').dispatchEvent('click'); await p.waitForTimeout(600);
    const r = await p.evaluate(() => { const out = { rows: [], bad: [] };
      document.querySelectorAll('.case').forEach((cs, ci) => cs.querySelectorAll('.shelf-row').forEach((row, ri) => { const R = row.getBoundingClientRect(); const S = cs.querySelector('.shelf').getBoundingClientRect(); const kids = [...row.children]; if (!kids.length) return;
        const books = kids.filter(k => k.classList.contains('book')); out.rows.push(`${ci}.${ri}:${books.length}b+${kids.length - books.length}d w=${books.map(k => Math.round(k.getBoundingClientRect().width)).join('/')}`);
        kids.forEach(k => { const q = k.getBoundingClientRect(); if (q.left < S.left - 1 || q.right > S.right + 1 || q.top < R.top - 1 || q.bottom > R.bottom + 1) out.bad.push(`${ci}.${ri} ${k.className} L${Math.round(q.left - S.left)} R${Math.round(S.right - q.right)} T${Math.round(q.top - R.top)} B${Math.round(R.bottom - q.bottom)}`); }); }));
      const S = document.querySelector('.shelf').getBoundingClientRect(); out.shelfW = S.width; out.rowW = document.querySelector('.shelf-row').getBoundingClientRect().width; out.pad = getComputedStyle(document.querySelector('.shelf-row')).padding; return out; });
    console.log(n, 'shelfW', r.shelfW, 'rowW', r.rowW, 'pad', r.pad); console.log(r.rows.slice(0, 14).join('\n')); console.log('OUTSIDE:', r.bad.length, r.bad.slice(0, 12).join(' | '));
    await c.close(); }
  await b.close(); })();
