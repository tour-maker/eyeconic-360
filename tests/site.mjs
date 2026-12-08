// End-to-end check of the static site at 4 sizes: the category bar opens the editor, Save changes only the chosen object's
// pixels, design links (new and old) restore the same design, compare, finish link.  Usage: node tests/site.mjs [baseUrl]
// the local test server has no AI service: its 500 for /api/generate is expected (the app falls back to the instant preview)
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, signedIn, toRooms, openRoom, choosePath, editorTo, saved, pickCatalogue } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP site: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
const browser = await chromium.launch();
const problems = [];
const results = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const settle = (p, ms = 350) => p.waitForTimeout(ms);
const norm = (j) => JSON.stringify(JSON.parse(j), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

function watch(page, name) {
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/\/api\/generate/.test(m.location()?.url ?? '') && problems.push(`${name}: ${m.text()}`));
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
/** A catalogue pick for an object, then Save (demo rooms have no recoloured ready-option tiles any more). */
async function option(p, obj) {
  await pickCatalogue(p, obj);
  check(!(await p.locator('[data-testid^=option-]').count()), `${obj}: ready-option tiles`);
}

// ---------- Desktop 1440 (full-width layout, no phone frame) ----------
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
  check(app.width === 1440, `desktop layout ${JSON.stringify(app)}`);
  await openRoom(p); await roomReady(p);
  const t = await p.evaluate(() => window.__agneya.roomOpenMs);
  results.push({ step: 'desktop: room open after Open', renderMs: Math.round(t) });
  await audit(p, 'desktop: theme applied');
  check(await p.locator('.editor').count() === 0, 'editor open before any tap');
  // no pins on the photo
  check(await p.locator('.pin, [data-testid^=hotspot-]').count() === 0, 'pins still on the photo');
  // sofa ready option, then type + finish + colour; wall; curtains
  await option(p, 'sofa-1'); await audit(p, 'desktop: sofa pick');
  await choosePath(p, 'sofa-1', ['type-sofa', 'variant-l-shape', 'surface-linen'], { save: false }); await editorTo(p, 'sofa-1', 'colour');
  await p.locator('.grid .tile:not(.on)').first().click(); await saved(p); await audit(p, 'desktop: sofa type + finish + colour');
  check(await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['sofa-1'].variant) === 'l-shape', 'sofa variant not saved');
  await p.screenshot({ path: OUT + 'desktop-3-room.png' });
  await option(p, 'curtains-1'); await audit(p, 'desktop: curtains pick');
  // bedroom AC via the rooms screen
  // leaving with pending changes asks first: Generate preview saves them as a version, then goes back
  await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=leave]'); await p.click('[data-testid=leave-generate]'); await settle(p, 800);
  await p.click('[data-testid=back]'); await openRoom(p, 'bedroom-01'); await roomReady(p);
  await option(p, 'ac-1'); await audit(p, 'desktop: bedroom AC');
  await p.click('[data-testid=tool-compare]'); await p.waitForSelector('.cmpbox img'); await settle(p, 900);
  await p.screenshot({ path: OUT + 'desktop-4-compare.png' });
  await p.click('[data-testid=compare-close]'); await settle(p);
  await settle(p, 400);
  const url = p.url();
  results.push({ step: 'design link in address bar: ' + url.replace(BASE, '') });
  await p.click('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await settle(p, 700);
  await p.screenshot({ path: OUT + 'desktop-5-finish.png' });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(link === url + (url.includes("?") ? "&" : "?") + "s=1&n=Test", `finish link ${link} != address ${url} + s=1&n=Test`);
  const all = await p.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  await ctx.close();

  // ---------- a fresh browser opens the shared link ----------
  const ctx2 = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  // the link opens the design page first; Open and edit goes to the room (staff only: the client's page is view-only)
  await signedIn(ctx2);
  const p2 = await ctx2.newPage(); watch(p2, 'fresh');
  await p2.goto(BASE + link.replace(/^https?:\/\/[^/]+/, '')); await p2.waitForSelector('[data-testid=shared-page]'); await p2.click('[data-testid=shared-open]'); await roomReady(p2);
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
  check(await p.locator('[data-testid=ver-now]').count() === 0 && await p.locator('[data-testid=ver-2].on').count() === 1, `${name}: a link design should be saved as V2`);
  await p.evaluate((id) => window.__agneya.store.getState().select(id), 'cushions-1'); await p.waitForSelector('.editor');
  await p.screenshot({ path: OUT + `${name}-2-editor.png` });
  await p.click('[data-testid=panel-close]'); await p.waitForSelector('.editor', { state: 'detached' }); await pickCatalogue(p, 'cushions-1');
  await audit(p, `${name}: cushions`);
  check(await p.evaluate(() => { const c = window.__agneya.store.getState().choices['bedroom-01']['cushions-1']; return !!c && !c.product && !!c.colour; }), `${name}: cushions not chosen from the catalogue`);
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
