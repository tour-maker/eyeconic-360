// Dark only (even with a light device setting) and green changed categories, at 390x844 and 1440x900; admin dark too.
//   node tests/dark-green.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP dark-green: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173', OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
// WCAG contrast of two "rgb(...)" colours
const lum = (c) => { const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const b = await chromium.launch();
for (const [w, h] of [[390, 844], [1440, 900]]) {
  const n = `${w}`, ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, colorScheme: 'light' });
  await stubLeads(ctx); const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${n}: ${e.message}`));
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]');
  check(await p.getAttribute('html', 'data-theme') === 'dark', `${n}: not dark with a light device setting`);
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor), ink = await p.$eval('h1', (e) => getComputedStyle(e).color);
  check(ratio(bg, ink) >= 4.5, `${n}: heading contrast ${ratio(bg, ink).toFixed(1)}`);
  const sub = await p.$eval('.sub', (e) => getComputedStyle(e).color); check(ratio(bg, sub) >= 4.5, `${n}: muted text contrast ${ratio(bg, sub).toFixed(1)}`);
  check(await p.$eval('.logo path', (e) => getComputedStyle(e).fill) !== 'rgb(232, 73, 51)', `${n}: logo not one colour`);
  await details(p); await p.click('[data-testid=how-demo]'); await p.click('[data-testid=welcome-room-bedroom-01]'); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]'); await p.waitForTimeout(1500);
  const ch = await p.$eval('.catbar .cat.ch', (e) => ({ label: getComputedStyle(e).color, ic: getComputedStyle(e.querySelector('.ic')).backgroundColor, b: getComputedStyle(e.querySelector('b')).backgroundColor, bt: getComputedStyle(e.querySelector('b')).color }));
  check(ch.label === 'rgb(134, 186, 58)' && ch.ic === 'rgba(134, 186, 58, 0.16)' && ch.b === 'rgb(134, 186, 58)' && ch.bt === 'rgb(14, 14, 16)', `${n}: changed category ${JSON.stringify(ch)}`);
  check(ratio(ch.b, ch.bt) >= 4.5, `${n}: badge contrast`);
  const plain = await p.$eval('.catbar .cat:not(.ch)', (e) => getComputedStyle(e).color); check(plain !== 'rgb(134, 186, 58)', `${n}: unchanged category is green`);
  if (w < 760) { const tick = await p.$eval('.edits .row .chip[data-testid^=chip-]', (e) => getComputedStyle(e, '::after').backgroundColor); check(tick === 'rgb(134, 186, 58)', `${n}: chip tick ${tick}`); }
  await p.screenshot({ path: `${OUT}dark-green-${n}.png` });
  await ctx.close();
}
{ const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' }); const p = await ctx.newPage(); await p.goto(BASE + '/admin?view=canvas'); await p.waitForTimeout(1000);
  check(await p.getAttribute('html', 'data-theme') === 'dark', 'admin not dark'); await ctx.close(); }
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('dark + green ok');
