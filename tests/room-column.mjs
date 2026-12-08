// Room screen on desktop and tablet: V1 only on open (theme included), Compare hidden until a change, V2 after it,
// the visitor's first name capitalised, and nothing cut off or scrolling sideways in the right column,
// with 6+ designs, a long request and a long lowercase name.
//   node tests/room-column.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom, saved } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP room-column: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
for (const [w, h] of [[1440, 900], [1280, 800], [1024, 768], [768, 1024]]) {
  const name = `${w}x${h}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  await p.goto(BASE + '/');
  await details(p, { name: 'harshavardhanaraman venkataraman-subramaniam' });
  check((await p.textContent('h1')).includes('Hey Harshavardhanaraman'), `${name}: "Hey" name not capitalised`);
  await p.click('[data-testid=how-demo]'); await p.waitForSelector('.rooms .rc img');
  await openRoom(p, 'living-01'); await p.waitForTimeout(1200);
  const vers = await p.locator('[data-testid^=ver-]').count();
  check(vers === 1, `${name}: ${vers} versions on open (want V1 only)`);
  check(!(await p.locator('[data-testid=tool-compare]').count()), `${name}: Compare shows before any change`);
  check((await p.textContent('[data-testid=design-strip] .eh b')).startsWith('Harshavardhanaraman’s designs'), `${name}: designs title not capitalised`);
  const start = await p.evaluate(() => { const s = window.__agneya.store.getState(); return Object.keys(s.choices[s.roomId] ?? {}).length; });
  // changes until there are 6+ designs: the first tile of each step for objects not chosen yet
  const objs = await p.$$eval('[data-testid^=cat-]', (els) => els.map((e) => e.getAttribute('data-testid').slice(4)));
  let made = 0;
  for (const c of objs) {
    const have = await p.evaluate(() => { const s = window.__agneya.store.getState(); return Object.keys(s.choices[s.roomId] ?? {}).length; });
    if (have >= 6 && made >= 1) break;
    await p.click(`[data-testid=cat-${c}]`); await p.waitForTimeout(500);
    if (await p.locator('.editor .grid .tile').count()) {
      const tiles = p.locator('.editor .grid .tile:not(.on)');
      if (await tiles.count()) { await tiles.last().click(); await p.waitForTimeout(450); }
      await saved(p).catch(() => {}); made++;
    }
    if (await p.locator('.editor').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(400); }
  }
  await p.evaluate(() => { const s = window.__agneya.store.getState(); s.addRequest('Please make the whole wall behind the sofa a very warm sage green with a thin brass inlay line and a long floating oak shelf'); });
  await p.waitForTimeout(600);
  // the changes are pending until Generate preview (floating, bottom centre of the photo, inside it)
  check(await p.locator('[data-testid^=ver-]').count() === 1, `${name}: an edit made a version`);
  const gb = await p.locator('[data-testid=pending]').boundingBox(), ph = await p.locator('#app.room>.photo').boundingBox();
  check(gb && ph && gb.x >= ph.x && gb.x + gb.width <= ph.x + ph.width && Math.abs(gb.x + gb.width / 2 - (ph.x + ph.width / 2)) < 4, `${name}: Generate preview not centred on the photo`);
  await p.screenshot({ path: `${OUT}room-column-${name}-pending.png` });
  await p.click('[data-testid=generate]'); await p.waitForSelector('[data-testid=generate]', { state: 'detached' }); await p.waitForTimeout(400);
  const after = await p.locator('[data-testid^=ver-]').count();
  check(after === 2, `${name}: Generate preview should make exactly V2 (${after})`);
  check(await p.locator('[data-testid=tool-compare]').count() === 1, `${name}: Compare not shown after a change`);
  const n = await p.locator('.elist .lr').count();
  check(n >= 6, `${name}: only ${n} designs listed`);
  // nothing wider than the screen, nothing in the right column past its edge
  const bad = await p.evaluate(() => {
    const out = []; const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page scrolls sideways (${doc.scrollWidth} > ${doc.clientWidth})`);
    for (const sel of ['#app.room>.top', '#app.room>.vers', '#app.room>.edits', '#app.room>.catbar']) {
      const col = document.querySelector(sel); if (!col) continue; const r = col.getBoundingClientRect();
      if (col.scrollWidth > col.clientWidth + 1 && getComputedStyle(col).overflowX !== 'hidden') out.push(`${sel} scrolls sideways`);
      for (const e of col.querySelectorAll('*')) {
        const q = e.getBoundingClientRect(); if (!q.width || getComputedStyle(e).position === 'absolute') continue;
        if (q.right > r.right + 1 || q.left < r.left - 1) { out.push(`${sel} ${e.tagName.toLowerCase()}.${e.className || ''} ${e.getAttribute('data-testid') ?? ''} sticks out (${Math.round(q.left)}–${Math.round(q.right)} vs ${Math.round(r.left)}–${Math.round(r.right)})`); break; }
      }
    }
    if (document.querySelector('.photo canvas.outline')) out.push('a selection outline is drawn on the photo');
    const cats = document.querySelector('#app.room>.catbar');
    const cols = cats ? getComputedStyle(cats).gridTemplateColumns.split(' ').length : 0;
    const colW = document.querySelector('#app.room>.edits')?.getBoundingClientRect().width ?? 0;
    return { out, cols, colW: Math.round(colW) };
  });
  for (const m of bad.out) problems.push(`${name}: ${m}`);
  notes.push(`${name}: V on open ${vers}, after changes ${after}, ${n} designs (theme gave ${start}), column ${bad.colW}px, categories ${bad.cols} per row`);
  await p.screenshot({ path: `${OUT}room-column-${name}.png` });
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:'); for (const m of problems) console.log('✗', m); process.exit(1); }
console.log('\nAll room column checks passed');
