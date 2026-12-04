// End-to-end check of the static site at 4 sizes: welcome, pins and labels, panel, pixel compare,
// design links, compare, take home, sharing.  Usage: node tests/site.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, toRooms } from './flow-util.mjs';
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
  await settle(page, 700); // pins fade in one by one
}
async function open(ctx, path, name) {
  const page = await ctx.newPage();
  watch(page, name);
  await page.goto(BASE + path);
  await roomReady(page);
  return page;
}
async function audit(page, label) {
  await settle(page, 400); // let the 300 ms crossfade finish
  const a = await page.evaluate(() => window.__agneya.audit());
  const ms = await page.evaluate(() => Math.round(window.__agneya.lastRenderMs));
  results.push({ step: label, renderMs: ms, outsideChanged: a.outsideChanged, insideChanged: a.insideChanged });
  check(a.outsideChanged === 0, `${label}: ${a.outsideChanged} pixels changed outside`);
}
/** Open labels must sit inside the photo and must not overlap each other. */
async function checkLabels(page, label) {
  const r = await page.evaluate(() => {
    const f = document.querySelector('.frame').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.pin-card')].map((c) => c.getBoundingClientRect());
    const inside = cards.every((c) => c.left >= f.left - 0.5 && c.right <= f.right + 0.5 && c.top >= f.top - 0.5 && c.bottom <= f.bottom + 0.5);
    const overlap = cards.some((a, i) => cards.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
    return { n: cards.length, inside, overlap };
  });
  check(r.inside, `${label}: a label is cut off by the photo edge`);
  check(!r.overlap, `${label}: labels overlap`);
  return r.n;
}

// ---------- Desktop 1440 ----------
{
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  await stubLeads(ctx);
  const p = await ctx.newPage();
  watch(p, 'desktop');
  await p.goto(BASE + '/');
  await toRooms(p);
  await settle(p, 800);
  await p.screenshot({ path: OUT + 'desktop-1-welcome.png' });
  check(p.url() === BASE + '/', `welcome URL is ${p.url()}`);
  await p.click('[data-testid=welcome-room-living-01]');
  await roomReady(p);
  const t = await p.evaluate(() => window.__agneya.roomOpenMs);
  results.push({ step: 'desktop: room open after Start', renderMs: Math.round(t) });
  check((await p.textContent('[data-testid=side-hint]')).includes('Tap a red dot, or pick a category below'), 'empty state text missing');
  check(await p.locator('[data-testid=panel][data-open=true]').count() === 0, 'panel open before any tap');
  check(await p.locator('.pin-label').count() === 0, 'labels open before any hover');
  // hover shows the rising label
  await p.hover('[data-testid=hotspot-chandelier-1]'); await settle(p);
  check(await p.locator('[data-testid=label-chandelier-1]').count() === 1, 'hover label missing');
  await checkLabels(p, 'desktop hover');
  await p.screenshot({ path: OUT + 'desktop-2-pin.png' });
  // category filter fades the other pins to 20%
  await p.click('[data-testid=cat-furniture]'); await settle(p);
  const bright = await p.$$eval('.pin:not(.dim)', (els) => els.map((e) => e.dataset.testid).sort());
  check(JSON.stringify(bright) === JSON.stringify(['hotspot-chair-1', 'hotspot-sofa-1', 'hotspot-table-1']), `furniture filter leaves ${bright}`);
  const dimOpacity = await p.$eval('.pin.dim', (e) => getComputedStyle(e).opacity);
  check(Math.abs(Number(dimOpacity) - 0.2) < 0.01, `dim pins at opacity ${dimOpacity}`);
  results.push({ step: `category Furniture: ${bright.join(', ')} bright, others at ${dimOpacity}` });
  await p.keyboard.press('Escape'); await settle(p);
  check(await p.locator('.pin.dim').count() === 0, 'Escape left pins dimmed');
  // keyboard: Tab to a pin, Enter selects it
  await p.focus('[data-testid=hotspot-ceiling-1]'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter'); await settle(p);
  const kb = await p.evaluate(() => window.__agneya.store.getState().selectedId);
  check(kb === 'wall-1', `keyboard Tab + Enter selected ${kb}`);
  results.push({ step: `keyboard: Tab from Ceiling + Enter selects ${kb}` });
  for (let i = 0; i < 8; i++) await p.keyboard.press('Tab');
  const scrolled = await p.$eval('.frame', (f) => f.scrollLeft + f.scrollTop);
  check(scrolled === 0, `keyboard focus scrolled the photo by ${scrolled}px`);
  // sofa: option, type, finish
  await p.click('[data-testid=hotspot-sofa-1]'); await settle(p);
  await p.click('[data-testid=option-sofa-emerald-velvet]'); await audit(p, 'desktop: sofa option');
  await p.click('[data-testid=variant-l-shape]'); await p.click('[data-testid=surface-linen]'); await audit(p, 'desktop: sofa + type + finish');
  check((await p.textContent('[data-testid=current-choice]')).includes('L-shape · Linen'), 'sofa summary');
  // selected label + hovered label never overlap
  await p.hover('[data-testid=hotspot-table-1]'); await settle(p);
  const n = await checkLabels(p, 'desktop selected + hover');
  results.push({ step: `desktop: ${n} labels open (selected + hover), inside the photo, no overlap` });
  await p.$eval('.panel-body', (e) => e.scrollTo(0, 0)); await p.mouse.move(5, 5); await settle(p);
  await p.screenshot({ path: OUT + 'desktop-3-panel.png' });
  await p.click('[data-testid=hotspot-wall-1]'); await settle(p);
  await p.click('[data-testid=colour-sage]'); await p.click('[data-testid=surface-satin]'); await audit(p, 'desktop: wall sage satin');
  await p.click('[data-testid=hotspot-curtains-1]'); await settle(p);
  await p.click('[data-testid=option-curtain-green-velvet]'); await p.click('[data-testid=colour-charcoal]'); await audit(p, 'desktop: curtains option + colour');
  check((await p.locator('[data-testid=tab-custom]').count()) === 1, 'custom text');
  await p.click('[data-testid=room-bedroom-01]'); await p.waitForSelector('[data-testid=hotspot-bed-1]'); await roomReady(p);
  await p.click('[data-testid=hotspot-ac-1]'); await settle(p);
  await p.click('[data-testid=option-ac-matte-black]'); await audit(p, 'desktop: bedroom AC');
  await p.click('[data-testid=room-living-01]'); await p.waitForSelector('[data-testid=hotspot-sofa-1]'); await roomReady(p);
  await p.keyboard.press('Escape');
  await p.click('[data-testid=tool-compare]'); await settle(p);
  await p.mouse.move(5, 5);
  await p.screenshot({ path: OUT + 'desktop-4-compare.png' });
  await p.click('[data-testid=tool-compare]');
  const url = p.url();
  results.push({ step: 'design link in address bar: ' + url.replace(BASE, '') });
  await p.click('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await settle(p, 700);
  await p.screenshot({ path: OUT + 'desktop-5-takehome.png' });
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  check(link === url, `take-home link ${link} != address ${url}`);
  const [popup] = await Promise.all([p.waitForEvent('popup'), p.click('[data-testid=share]')]);
  const waText = new URL(popup.url()).searchParams.get('text');
  results.push({ step: 'desktop share opens: ' + decodeURIComponent(popup.url()).slice(0, 110) });
  check(waText === 'My 360Eye design: ' + link, `WhatsApp text is "${waText}"`);
  await popup.close();
  await p.keyboard.press('Escape');
  await p.click('[data-testid=theme]'); await settle(p);
  check(await p.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark mode toggle');
  await p.click('[data-testid=hotspot-sofa-1]'); await settle(p, 600);
  await p.screenshot({ path: OUT + 'desktop-6-dark.png' });
  const living = await p.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices));
  await ctx.close();

  // ---------- a fresh browser opens the shared link ----------
  const ctx2 = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  const p2 = await open(ctx2, link.replace(/^https?:\/\/[^/]+/, ''), 'fresh');
  const restored = norm(await p2.evaluate(() => JSON.stringify(window.__agneya.store.getState().choices)));
  check(restored === norm(living), `restored design differs:\n${restored}\n${living}`);
  results.push({ step: 'fresh browser restores the same design', renderMs: restored === norm(living) ? 'same' : 'DIFFERENT' });
  await audit(p2, 'fresh: restored living');
  const p3 = await open(ctx2, '/living?sofa=emerald-velvet&wall=sage&curtains=green-velvet.blush&bedroom.ac=matte-black', 'old-link');
  const old = await p3.evaluate(() => window.__agneya.store.getState().choices);
  check(old['living-01']?.['curtains-1']?.colour === 'blush' && old['bedroom-01']?.['ac-1']?.product === 'ac-matte-black', 'old link not restored');
  await audit(p3, 'old link restored');
  await ctx2.close();
}

// ---------- tablet 1024 (drawer), tablet 768 portrait and phone 390 (bottom sheet) ----------
for (const [name, opts] of [
  ['tablet-1024', { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['tablet-768', { viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
  ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }],
]) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', ...opts, colorScheme: 'light' });
  await ctx.addInitScript(() => {
    window.__shared = null;
    navigator.canShare = (d) => !!d;
    navigator.share = async (d) => { window.__shared = { text: d.text, files: (d.files || []).map((f) => ({ name: f.name, type: f.type, size: f.size })) }; };
  });
  const w = await ctx.newPage();
  watch(w, name);
  await stubLeads(ctx); await w.goto(BASE + '/'); await toRooms(w); await settle(w, 800);
  await w.screenshot({ path: OUT + `${name}-1-welcome.png` });
  await w.close();
  const p = await open(ctx, '/bedroom?bed=beige-upholstered&wall=sage~matt&curtains=green-velvet', name);
  await audit(p, `${name}: link-restored bedroom`);
  await p.tap('[data-testid=hotspot-cushions-1]'); await settle(p, 500);
  check(await p.locator('.pin-label').count() === 1, `${name}: label not open after tap`);
  await p.tap('[data-testid=hotspot-curtains-1]'); await settle(p, 500);
  check(await p.locator('.pin-label').count() === 1, `${name}: more than one label open`);
  await checkLabels(p, name);
  // labels near every edge stay inside the photo
  for (const id of ['ac-1', 'bedside-1', 'pendant-1', 'bed-1', 'art-1']) {
    await p.evaluate((i) => window.__agneya.store.getState().select(i), id); await settle(p, 400);
    await checkLabels(p, `${name} ${id}`);
  }
  await p.tap('[data-testid=hotspot-cushions-1]'); await settle(p, 500);
  await p.screenshot({ path: OUT + `${name}-2-pin.png` });
  await p.tap('[data-testid=option-cushion-mustard]'); await audit(p, `${name}: cushions`);
  check((await p.textContent('[data-testid=current-choice]')).includes('Mustard'), `${name}: mustard cushions not chosen`);
  if (name !== 'tablet-1024') {
    check(await p.$eval('[data-testid=panel]', (e) => e.dataset.snap) === 'half', `${name}: sheet not at half`);
    await p.tap('[data-testid=sheet-handle]'); await settle(p, 400);
    check(await p.$eval('[data-testid=panel]', (e) => e.dataset.snap) === 'full', `${name}: handle did not open full`);
    check((await p.textContent('[data-testid=current-choice]')).includes('Mustard'), `${name}: handle tap changed the choice`);
    await p.$eval('.panel-body', (e) => e.scrollTo(0, 520)); await settle(p, 200);
    await p.screenshot({ path: OUT + `${name}-3-panel.png` });
    await p.tap('[data-testid=sheet-handle]'); await settle(p, 400);
    // drag down: half -> peek
    const h = await p.$eval('[data-testid=sheet-handle]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await p.dispatchEvent('[data-testid=sheet-handle]', 'pointerdown', { clientX: h.x, clientY: h.y, pointerType: 'touch', bubbles: true });
    await p.dispatchEvent('[data-testid=sheet-handle]', 'pointermove', { clientX: h.x, clientY: h.y + 80, pointerType: 'touch', bubbles: true });
    await p.dispatchEvent('[data-testid=sheet-handle]', 'pointerup', { clientX: h.x, clientY: h.y + 80, pointerType: 'touch', bubbles: true });
    await settle(p, 400);
    const peek = await p.$eval('[data-testid=panel]', (e) => e.dataset.snap);
    check(peek === 'peek', `${name}: drag down gave ${peek}`);
    results.push({ step: `${name}: sheet half -> full (tap) -> half -> ${peek} (drag down)` });
    await p.tap('[data-testid=sheet-handle]'); await settle(p, 300);
  } else {
    await p.$eval('.panel-body', (e) => e.scrollTo(0, 0)); await settle(p, 200);
    await p.screenshot({ path: OUT + `${name}-3-panel.png` });
  }
  if (name === 'phone-390') {
    const under44 = await p.$$eval('.cat, .chip-btn, .toolbar button, .pin, .icon-btn, .swatch, .card, .sheet-handle, .rooms button, .share-btn', (els) =>
      els.filter((e) => e.offsetParent && Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width) < 43.5).map((e) => e.className.split(' ')[0] + ':' + Math.round(e.getBoundingClientRect().height)));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector('.panel').scrollWidth > innerWidth);
    check(!wide, 'phone: page wider than the screen');
    check(!under44.length, `phone: targets under 44 px: ${under44}`);
    results.push({ step: `phone: targets under 44 px: ${under44.join(', ') || 'none'}` });
  }
  await p.evaluate(() => window.__agneya.store.getState().select(null)); await settle(p);
  await p.tap('[data-testid=tool-compare]'); await settle(p, 500);
  await p.screenshot({ path: OUT + `${name}-4-compare.png` });
  await p.tap('[data-testid=tool-compare]'); await settle(p);
  await p.tap('[data-testid=top-share]'); await p.waitForSelector('.qr svg'); await p.waitForFunction(() => !document.querySelector('[data-testid=share]').disabled);
  await settle(p, 700);
  await p.screenshot({ path: OUT + `${name}-5-takehome.png` });
  await p.tap('[data-testid=share]'); await settle(p);
  const shared = await p.evaluate(() => window.__shared);
  const link = (await p.textContent('[data-testid=design-link]')).trim();
  results.push({ step: `${name} share: ${JSON.stringify(shared)}`.slice(0, 150) });
  check(shared?.files?.[0]?.type === 'image/jpeg' && shared.files[0].size > 50000, `${name}: share had no JPG`);
  check(shared?.text === 'My 360Eye design: ' + link, `${name}: share text wrong`);
  await ctx.close();
}

console.table(results);
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'All checks passed');
await browser.close();
