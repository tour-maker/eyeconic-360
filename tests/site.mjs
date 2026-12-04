// End-to-end check of the static site at 4 sizes: pins open the editor, Save changes only the chosen object's
// pixels, design links (new and old) restore the same design, compare, finish link.  Usage: node tests/site.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms, openRoom, choosePath, editorTo } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/', import.meta.url).pathname;
const browser = await chromium.launch();
const problems = [];
const results = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 350) => p.waitForTimeout(ms);
const norm = (j) => JSON.stringify(JSON.parse(j), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

function watch(page, name) {
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${name}: ${m.text()}`));
}
async function roomReady(page) {
  await page.waitForSelector('[data-testid=composite]');
  await page.waitForFunction(() => window.__agneya?.audit);
  await settle(page, 900);
}
async function open(ctx, path, name) {
  const page = await ctx.newPage();
  watch(page, name);
  await page.goto(BASE + path);
  await roomReady(page);
  return page;
}
async function audit(page, label) {
  await settle(page, 450); // let the 300 ms crossfade finish
  const a = await page.evaluate(() => window.__agneya.audit());
  const ms = await page.evaluate(() => Math.round(window.__agneya.lastRenderMs));
  results.push({ step: label, renderMs: ms, outsideChanged: a.outsideChanged, insideChanged: a.insideChanged });
  check(a.outsideChanged === 0, `${label}: ${a.outsideChanged} pixels changed outside`);
}
/** Ready option (type step) for an object, then Save. */
async function option(p, obj, opt) {
  await p.evaluate((id) => window.__agneya.store.getState().select(id), obj); await p.waitForSelector('.editor .grid .tile');
  await p.click(`[data-testid=${opt}]`); await settle(p, 150);
  await p.click('[data-testid=panel-done]'); await p.waitForSelector('.editor', { state: 'detached' });
}

// ---------- Desktop 1440 (the phone frame in the middle) ----------
{
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  watch(p, 'desktop');
  await p.goto(BASE + '/');
  await toRooms(p);
  await p.screenshot({ path: OUT + 'desktop-1-welcome.png' });
  check(p.url() === BASE + '/', `welcome URL is ${p.url()}`);
  const app = await p.locator('#app').boundingBox();
  check(app.width <= 431 && Math.abs(app.x + app.width / 2 - 720) < 2, `desktop frame ${JSON.stringify(app)}`);
  await openRoom(p); await roomReady(p);
  const t = await p.evaluate(() => window.__agneya.roomOpenMs);
  results.push({ step: 'desktop: room open after Open', renderMs: Math.round(t) });
  await audit(p, 'desktop: theme applied');
  check(await p.locator('.editor').count() === 0, 'editor open before any tap');
  // a pin opens the editor for that object
  await p.click('[data-testid=hotspot-sofa-1]'); await p.waitForSelector('.editor');
  check(await p.evaluate(() => window.__agneya.store.getState().selectedId) === 'sofa-1', 'pin did not open the sofa');
  await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' });
  // keyboard: Tab to a pin, Enter opens it
  await p.focus('[data-testid=hotspot-ceiling-1]'); await p.keyboard.press('Enter'); await settle(p, 400);
  const kb = await p.evaluate(() => window.__agneya.store.getState().selectedId);
  check(kb === 'ceiling-1', `keyboard Enter selected ${kb}`);
  await p.keyboard.press('Escape'); await settle(p, 400);
  // sofa ready option, then type + finish + colour; wall; curtains
  await option(p, 'sofa-1', 'option-sofa-emerald-velvet'); await audit(p, 'desktop: sofa option');
  await choosePath(p, 'sofa-1', ['type-sofa', 'variant-l-shape', 'surface-linen'], { save: false }); await editorTo(p, 'sofa-1', 'colour');
  await p.locator('.grid .tile').first().click(); await p.click('[data-testid=panel-done]'); await p.waitForSelector('.editor', { state: 'detached' }); await audit(p, 'desktop: sofa type + finish + colour');
  check(await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['sofa-1'].variant) === 'l-shape', 'sofa variant not saved');
  await p.screenshot({ path: OUT + 'desktop-3-room.png' });
  await option(p, 'curtains-1', 'option-curtain-green-velvet'); await audit(p, 'desktop: curtains option');
  // bedroom AC via the rooms screen
  await p.click('[data-testid=back]'); await settle(p, 300);
  if (await p.locator('[data-testid=leave-save]').count()) await p.click('[data-testid=leave-save]');
  await p.click('[data-testid=back]'); await openRoom(p, 'bedroom-01'); await roomReady(p);
  await option(p, 'ac-1', 'option-ac-matte-black'); await audit(p, 'desktop: bedroom AC');
  await p.click('[data-testid=tool-compare]'); await p.waitForSelector('.cmpbox img'); await settle(p, 900);
  await p.screenshot({ path: OUT + 'desktop-4-compare.png' });
  await p.click('[data-testid=compare-close]'); await settle(p);
  await settle(p, 400);
  const url = p.url();
  results.push({ step: 'design link in address bar: ' + url.replace(BASE, '') });
  await p.click('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await settle(p, 700);
  await p.screenshot({ path: OUT + 'desktop-5-finish.png' });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(link === url, `finish link ${link} != address ${url}`);
  const all = await p.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  await ctx.close();

  // ---------- a fresh browser opens the shared link ----------
  const ctx2 = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const p2 = await open(ctx2, link.replace(/^https?:\/\/[^/]+/, ''), 'fresh');
  const restored = norm(await p2.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices)));
  check(restored === norm(all), `restored design differs:\n${restored}\n${all}`);
  results.push({ step: 'fresh browser restores the same design', renderMs: restored === norm(all) ? 'same' : 'DIFFERENT' });
  await audit(p2, 'fresh: restored design');
  const p3 = await open(ctx2, '/living?sofa=emerald-velvet&wall=sage&curtains=green-velvet.blush&bedroom.ac=matte-black', 'old-link');
  const old = await p3.evaluate(() => window.__agneya.store.getState().choices);
  check(old['living-01']?.['curtains-1']?.colour === 'blush' && old['bedroom-01']?.['ac-1']?.product === 'ac-matte-black', 'old link not restored');
  await audit(p3, 'old link restored');
  await ctx2.close();
}

// ---------- tablets and phone ----------
for (const [name, opts] of [
  ['tablet-1024', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts, colorScheme: 'light' });
  await stubLeads(ctx);
  const w = await ctx.newPage();
  watch(w, name);
  await w.goto(BASE + '/'); await toRooms(w); await settle(w, 500);
  await w.screenshot({ path: OUT + `${name}-1-welcome.png` });
  await w.close();
  const p = await open(ctx, '/bedroom?bed=beige-upholstered&wall=sage~matt&curtains=green-velvet', name);
  await audit(p, `${name}: link-restored bedroom`);
  check(await p.locator('[data-testid=ver-now]').count() === 1, `${name}: a link design should show as "Now"`);
  await p.tap('[data-testid=hotspot-cushions-1]'); await p.waitForSelector('.editor');
  await p.screenshot({ path: OUT + `${name}-2-editor.png` });
  await p.tap('[data-testid=option-cushion-mustard]'); await settle(p, 200);
  await p.tap('[data-testid=panel-done]'); await p.waitForSelector('.editor', { state: 'detached' });
  await audit(p, `${name}: cushions`);
  check(await p.evaluate(() => window.__agneya.store.getState().choices['bedroom-01']['cushions-1']?.product) === 'cushion-mustard', `${name}: mustard cushions not chosen`);
  check((await p.textContent('[data-testid=undo-toast]')).includes('→'), `${name}: no toast after Save`);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  check(!wide, `${name}: page wider than the screen`);
  await p.screenshot({ path: OUT + `${name}-3-room.png` });
  await p.tap('[data-testid=tool-compare]'); await p.waitForSelector('.cmpbox img'); await settle(p, 900);
  await p.screenshot({ path: OUT + `${name}-4-compare.png` });
  await p.tap('[data-testid=compare-close]'); await settle(p);
  await p.tap('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await settle(p, 700);
  await p.screenshot({ path: OUT + `${name}-5-finish.png` });
  check((await p.textContent('[data-testid=design-link]')).includes('cushion'), `${name}: finish link misses the cushions`);
  await ctx.close();
}

console.table(results);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'All checks passed');
await browser.close();
