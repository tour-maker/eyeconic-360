// Admin clean-up: compact one-row header, one scrolling tab row, unused tools switched off (DISABLED: Admin clean-up).
// Logs in with the password at 390x844, 768x1024, 1440x900 and checks the header, the tabs, what is hidden and what is reachable.
// Run: ADMIN_PASSWORD=super-test-pass-1 PORT=4324 node dist-server/server.mjs (from web/), then node tests/admin-cleanup.mjs http://127.0.0.1:4324
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4324';
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const SHOTS = process.argv[3] ?? '/private/tmp/claude-501/s/350086888454/scratchpad/ui-admin-cleanup/';
mkdirSync(SHOTS, { recursive: true });
// is any visible element showing this text? (own text, laid out, not display:none / visibility:hidden)
const shown = (p, t) => p.evaluate((t) => [...document.querySelectorAll('body *')].some((e) => {
  if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes(t)) && !(e.childElementCount === 0 && e.textContent.includes(t))) return false;
  const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && e.checkVisibility?.() !== false;
}), t);
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

const b = await chromium.launch();
for (const [w, h] of [[390, 844], [768, 1024], [1440, 900]]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${w}: page error ${e.message}`));
  await p.goto(BASE + '/admin/');
  await p.click('[data-testid=use-password]');
  await p.fill('[data-testid=password]', PW);
  await p.click('[data-testid=login]');
  await p.waitForSelector('[data-testid=admin-top]');
  await p.waitForSelector('[data-testid=admin-ai-pill]', { timeout: 15000 }).catch(() => problems.push(`${w}: AI pill never showed`));
  await p.waitForTimeout(400);

  // header: one row
  const head = await p.evaluate(() => {
    const top = document.querySelector('[data-testid=admin-top]');
    const kids = [...top.children].filter((e) => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0)
      .map((e) => { const r = e.getBoundingClientRect(); return { c: e.className, mid: r.top + r.height / 2, h: r.height }; });
    return { h: top.getBoundingClientRect().height, kids };
  });
  const mids = head.kids.map((k) => k.mid);
  check(Math.max(...mids) - Math.min(...mids) <= 6, `${w}: header children not on one row ${JSON.stringify(head.kids)}`);
  if (w <= 900) check(head.h <= 72, `${w}: header is ${head.h}px tall (> 72)`);
  // the header's own end group stays on one line too
  const endRow = await p.evaluate(() => { const tops = [...document.querySelectorAll('.admin-end > *')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }); return tops.length ? Math.max(...tops) - Math.min(...tops) : 0; });
  check(endRow <= 6, `${w}: header end group wraps (${endRow}px)`);

  // tabs: one row, no wrap, scrolls horizontally if needed
  const tabs = await p.evaluate(() => {
    const nav = document.querySelector('[data-testid=admin-tabs]');
    const cs = getComputedStyle(nav);
    const bs = [...nav.querySelectorAll('[role=tab]')].filter((e) => e.getBoundingClientRect().width > 0);
    return { names: bs.map((e) => e.textContent.trim()), tops: bs.map((e) => Math.round(e.getBoundingClientRect().top)), wrap: cs.flexWrap, ox: cs.overflowX };
  });
  check(JSON.stringify(tabs.names) === JSON.stringify(['Dataset', 'Leads', 'Staff']), `${w}: tabs are ${tabs.names.join(', ')}`);
  check(new Set(tabs.tops).size === 1, `${w}: tabs not on one row ${tabs.tops}`);
  check(tabs.wrap === 'nowrap', `${w}: tabs wrap (${tabs.wrap})`);
  if (w <= 900) check(tabs.ox === 'auto' || tabs.ox === 'scroll', `${w}: tab row does not scroll (${tabs.ox})`);

  // switched off
  for (const t of ['Saved ✓', 'Room pipeline', 'Download JSON', 'No image AI key', 'Patches', 'Generate missing', 'AI prompt']) {
    check(!(await shown(p, t)), `${w}: "${t}" is visible`);
  }
  await p.click('[data-testid=tools]').catch(() => problems.push(`${w}: Tools menu not reachable`));
  for (const t of ['Generate missing', 'AI prompt']) check(!(await shown(p, t)), `${w}: "${t}" in Tools`);
  await p.keyboard.press('Escape');
  check(await p.locator('[data-testid=download-json], [data-testid=tab-room-pipeline], [data-testid=tab-pipeline]').count() === 0, `${w}: disabled controls still in the page`);

  // kept and reachable
  check(await p.isVisible('[data-testid=admin-ai-pill]'), `${w}: AI pill hidden`);
  check(/AI: (On|Off)/.test(await p.textContent('[data-testid=admin-ai-pill]')), `${w}: AI pill text`);
  check(await p.isVisible('[data-testid=save-dataset]'), `${w}: Save hidden`);
  await p.click('[data-testid=admin-ai-pill]');
  check(await p.isVisible('[data-testid=admin-ai-switch]') && await p.isVisible('[data-testid=admin-ai-usage]'), `${w}: AI switch / today's cost not reachable`);
  await p.keyboard.press('Escape');
  await p.click('[data-testid=admin-more]');
  for (const id of ['admin-who', 'prepare-offline', 'logout']) {
    const v = await p.isVisible(`[data-testid=${id}]`);
    const r = v && await p.locator(`[data-testid=${id}]`).boundingBox();
    check(v && r.x >= 0 && r.x + r.width <= w + 1, `${w}: ${id} not reachable in the person menu`);
  }
  check((await p.textContent('[data-testid=admin-who]')).includes('Admin'), `${w}: menu has no name`);
  await p.screenshot({ path: `${SHOTS}cleanup-${w}-menu.png` });
  await p.keyboard.press('Escape');

  // nothing wider than the viewport, on each tab
  for (const tab of ['dataset', 'leads', 'staff']) {
    await p.click(`[data-testid=tab-${tab}]`);
    await p.waitForTimeout(500);
    const sw = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    check(sw[0] <= sw[1], `${w} ${tab}: page is ${sw[0]}px wide (viewport ${sw[1]})`);
    await p.screenshot({ path: `${SHOTS}cleanup-${w}-${tab}.png` });
  }

  // log out still works
  await p.click('[data-testid=admin-more]');
  await p.click('[data-testid=logout]');
  check(await p.waitForSelector('[data-testid=use-password]', { timeout: 8000 }).then(() => true, () => false), `${w}: log out did not return to the login`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('PASS admin-cleanup (390, 768, 1440)');
