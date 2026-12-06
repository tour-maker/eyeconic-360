// Start screen cards ("Try a demo room", "Upload your photos", "Your earlier work") grow to fit their title + subtitle at every
// size, also with long text: nothing clipped, the screen scrolls instead. The details screen's blocks are not squeezed either.
//   node tests/start-cards.mjs [baseUrl] [screenshot.png]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4300', SHOT = process.argv[3];
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const LONG = 'A much longer subtitle than usual that has to wrap over several lines on every screen size, including the very wide ones, without being cut off at the bottom of the card';
const clipped = (p, sel) => p.$$eval(sel, (els) => els.flatMap((c) => {
  const box = c.getBoundingClientRect(), out = [];
  if (c.scrollHeight > c.clientHeight + 1) out.push(`${c.dataset.testid ?? c.tagName} content ${c.scrollHeight}px in ${c.clientHeight}px`);
  for (const t of c.querySelectorAll('b, .sub, label, input')) {
    const r = t.getBoundingClientRect();
    if (r.height && (r.bottom > box.bottom + 0.5 || r.top < box.top - 0.5)) out.push(`${c.dataset.testid ?? c.tagName}: "${t.textContent.slice(0, 20)}" outside the card`);
    if (t.scrollHeight > t.clientHeight + 1 && getComputedStyle(t).overflow !== 'visible') out.push(`${c.dataset.testid ?? c.tagName}: "${t.textContent.slice(0, 20)}" text clipped`);
  }
  return out;
}));
const b = await chromium.launch();
for (const [W, H] of [[390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]]) {
  const tag = `${W}x${H}`;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H } }); await stubLeads(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/');
  await p.waitForSelector('[data-screen=details], form', { timeout: 15000 });
  for (const x of await clipped(p, '#app .scr > *')) problems.push(`${tag} details: ${x}`);
  await details(p);
  await p.evaluate(() => window.__agneya.store.setState({ earlier: [{ id: 'x', name: 'Living room', source: 'demo' }, { id: 'y', name: 'Kitchen', source: 'upload' }] }));
  await p.waitForSelector('[data-testid=how-earlier]');
  for (const x of await clipped(p, '.choice')) problems.push(`${tag}: ${x}`);
  if (W === 1440 && SHOT) { await p.waitForTimeout(800); await p.screenshot({ path: SHOT }); }
  // long titles and subtitles still fit
  await p.$$eval('.choice .sub', (e, t) => e.forEach((x) => { x.textContent = t; }), LONG);
  await p.$$eval('.choice .tx b', (e) => e.forEach((x) => { x.textContent += ' with a longer title'; }));
  for (const x of await clipped(p, '.choice')) problems.push(`${tag} long text: ${x}`);
  // the last card can be scrolled fully into view
  await p.locator('[data-testid=how-earlier]').scrollIntoViewIfNeeded();
  const vis = await p.$eval('[data-testid=how-earlier]', (e) => { const r = e.getBoundingClientRect(); return r.bottom <= innerHeight + 1 && r.top >= 0; });
  check(vis, `${tag}: "Your earlier work" card cannot be scrolled into view`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('start cards fit their text: all passed');
