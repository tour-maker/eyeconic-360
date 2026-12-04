// Whole visitor flow at 1440 and 390 px: details (checked) -> how -> room -> design -> take home, Back, dots, lead data.
//   node tests/flow.mjs [baseUrl]   (leads are answered in the test, nothing is sent)
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, prep } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../screenshots/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }]]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', ...opts, colorScheme: 'light' });
  const leads = await stubLeads(ctx);
  // give one variant a visitor field so the option card can show it (in this browser only)
  await ctx.route('**/studio/catalogue/dataset.json*', async (r) => { const res = await r.fetch(); const d = await res.json(); const t = d.categories.flatMap((c) => c.types).find((x) => x.id === 'sofa'); t.variants[0].fields = { seats: 2, size: { L: 150, D: 90, H: 80 }, price: 85000 }; await r.fulfill({ response: res, json: d }); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && problems.push(`${name}: ${m.text()}`));
  const s = (ms = 500) => p.waitForTimeout(ms);
  const shot = (n) => p.screenshot({ path: `${OUT}flow-${name}-${n}.png` });
  const step = async (n) => { const inMenu = n === 4 && await p.locator('[data-testid=island]').count(); if (inMenu) { await p.click('[data-testid=island]'); await s(350); } check(await p.locator(`[data-testid=progress][data-step="${n}"]`).count() >= 1, `${name}: dots not at step ${n}`); if (inMenu) { await p.keyboard.press('Escape'); await s(300); if (await p.locator('.island-menu').count()) { await p.click('[data-testid=island]'); await s(300); } } };
  const wide = async (w) => check(await p.evaluate(() => { const w = document.querySelector('.welcome'); return w.scrollWidth <= w.clientWidth + 1 && [...w.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= innerWidth + 1); }), `${name}: ${w} is wider than the screen`);
  const tap = async (id) => { await prep(p, id); const l = p.locator(`[data-testid=${id}]`).first(); await l.scrollIntoViewIfNeeded(); await s(150); const r = await l.boundingBox(); await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await s(350); };
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]'); await s(700);
  await step(1); await wide('details'); await shot('1-details');
  // nothing valid yet: cannot continue
  await p.click('[data-testid=lead-continue]');
  check(await p.locator('.ff-err:not(:empty)').count() === 4, `${name}: 4 messages expected`);
  for (const bad of ['12345', '5876543210', '98765432101', 'abcdefghij']) {
    await p.fill('[data-testid=lead-phone]', bad);
    check((await p.textContent('#e-phone')).length > 0, `${name}: phone ${bad} accepted`);
  }
  for (const good of ['9876543210', '+91 98765 43210', '098765-43210']) { await p.fill('[data-testid=lead-phone]', good); check(!(await p.textContent('#e-phone')), `${name}: phone ${good} refused`); }
  for (const bad of ['a', 'a@b', 'a b@c.com']) { await p.fill('[data-testid=lead-email]', bad); check((await p.textContent('#e-email')).length > 0, `${name}: email ${bad} accepted`); }
  await shot('2-details-errors');
  check(leads.length === 0, `${name}: a lead was sent before the form was valid`);
  await details(p);
  await step(2); await s(600); await wide('how'); await shot('3-how');
  check(leads[0]?.phone === '9876543210' && leads[0].consent === true && leads[0].email === 'visitor@example.com', `${name}: first lead ${JSON.stringify(leads[0])}`);
  // Back keeps the details
  await p.click('[data-testid=back]'); await step(1);
  check(await p.inputValue('[data-testid=lead-name]') === 'Test Visitor', `${name}: Back lost the name`);
  await p.click('[data-testid=lead-continue]'); await p.click('[data-testid=how-demo]');
  await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(700); await step(3); await wide('rooms'); await shot('4-rooms');
  for (const k of ['office', 'hall', 'bathroom']) check((await p.textContent(`[data-testid=soon-${k}]`)).includes('Coming soon'), `${name}: ${k} should be coming soon`);
  // each room shows only its categories
  for (const k of ds.roomKinds.filter((x) => x.room)) {
    await tap(`welcome-room-${k.room}`); await p.waitForSelector('[data-testid=composite]'); await s(900); await step(4);
    const cats = await p.$$eval('.dock [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    check(JSON.stringify([...cats].sort()) === JSON.stringify([...k.categories].sort()), `${name}: ${k.name} categories ${cats}`);
    const pins = await p.locator('.pin:not(.off)').count();
    notes.push(`${name} ${k.name}: ${cats.join(', ')}; ${pins} pins`);
    check(pins > 0, `${name}: ${k.name} has no pins`);
    if (k.id === 'kitchen') { check(await p.locator('[data-testid=hotspot-rug-1]').count() === 0, `${name}: rug shown in kitchen`); await shot('5-kitchen'); }
    await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(400);
  }
  // a variant without colours of its own still offers the type's; every swatch has a colour or an image
  await tap('welcome-room-living-01'); await p.waitForSelector('[data-testid=composite]'); await s(900);
  await p.click('[data-testid=hotspot-wall-1]'); await s(600); if (name !== 'desktop') { await p.click('[data-testid=sheet-handle]'); await s(500); }
  await tap('variant-emulsion'); await prep(p, 'colour-');
  const sw = await p.$$eval('.swatches .chip', (e) => e.map((x) => { const c = getComputedStyle(x); return c.backgroundImage !== 'none' || c.backgroundColor !== 'rgba(0, 0, 0, 0)'; }));
  check(sw.length === 6 && sw.every(Boolean), `${name}: emulsion swatches ${sw}`);
  await tap('variant-emulsion'); await p.keyboard.press('Escape'); await s(300); await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(400);
  // living room: Type -> Variant -> Finish -> Colour on the floor
  await tap('welcome-room-living-01'); await p.waitForSelector('[data-testid=composite]'); await s(900);
  await p.click('[data-testid=hotspot-floor-1]'); await s(700);
  if (name !== 'desktop') { await p.click('[data-testid=sheet-handle]'); await s(500); }
  await tap('type-marble'); await tap('variant-indian'); await shot('6-floor-type-variant');
  await tap('surface-polished'); await tap('colour-udaipur_green'); await s(500);
  const now = await p.textContent('[data-testid=current-choice]');
  check(now === 'Marble · Indian · Polished · Udaipur green', `${name}: floor choice "${now}"`);
  let a = await p.evaluate(() => window.__agneya.audit());
  check(a.outsideChanged === 0 && a.insideChanged > 0, `${name}: audit ${JSON.stringify(a)}`);
  await shot('7-floor-finish-colour');
  await p.keyboard.press('Escape'); await s(400);
  await p.click('[data-testid=hotspot-sofa-1]'); await s(600);
  if (name !== 'desktop') { await p.click('[data-testid=sheet-handle]'); await s(500); }
  await prep(p, 'variant-2-seater');
  const spec = await p.textContent('[data-testid=variant-2-seater] [data-testid=specs]');
  check(spec.includes('Seats') && spec.includes('150 × 90 × 80 cm') && !spec.includes('85,000'), `${name}: option card fields "${spec}"`);
  await tap('surface-velvet');
  await p.locator('[data-testid=tab-custom]').scrollIntoViewIfNeeded(); await tap('tab-custom');
  await p.fill('[data-testid=custom-text]', 'A curved sofa with brass legs'); await tap('custom-save');
  await p.setInputFiles('[data-testid=custom-ref]', { name: 'idea.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  await s(500); await shot('8-custom-tab');
  check((await p.textContent('[data-testid=custom-tab]')).includes('coming soon'), `${name}: custom tab should say coming soon`);
  // the lead follows the design
  await p.waitForTimeout(2600);
  const last = leads[leads.length - 1];
  check(last.room === 'Living room' && last.choices.some((c) => c.includes('Marble · Indian · Polished · Udaipur green')) && last.choices.some((c) => c.includes('A curved sofa')), `${name}: last lead ${JSON.stringify(last.choices)}`);
  check(new Set(leads.map((l) => l.id)).size === 1, `${name}: more than one lead id`);
  notes.push(`${name} lead: ${last.choices.join(' / ')}`);
  // the link restores type, and never carries the custom note or personal data
  const url = p.url();
  check(/floor=udaipur_green~polished~indian~marble/.test(url) && !/curved|visitor|98765/i.test(url), `${name}: link ${url}`);
  await p.keyboard.press('Escape'); await s(400);
  await p.click('[data-testid=tool-save]'); await p.waitForSelector('[data-testid=takehome]'); await s(1200);
  await step(5); check((await p.textContent('[data-testid=takehome]')).includes('Udaipur green'), `${name}: take home misses the floor`);
  check(await p.locator('[data-testid=takehome] .qr svg').count() === 1 && await p.locator('[data-testid=share]').isEnabled() && await p.locator('[data-testid=save-image]').isEnabled(), `${name}: take home actions`);
  await shot('9-takehome');
  await p.locator('[data-testid=takehome] [data-testid=back]').click(); await s(300);
  check(await p.locator('[data-testid=takehome]').count() === 0, `${name}: Back did not close take home`);
  // a shared link opens the room directly
  const q = await (await b.newContext({ serviceWorkers: 'block', ...opts })).newPage();
  await q.goto(url); await q.waitForSelector('[data-testid=composite]'); await q.waitForTimeout(1200);
  const c = await q.evaluate(() => window.__agneya.store.getState().choices['living-01']['floor-1']);
  check(c?.type === 'marble' && c.variant === 'indian' && c.surface === 'polished', `${name}: restored ${JSON.stringify(c)}`);
  check(await q.evaluate(() => window.__agneya.store.getState().lead) === null, `${name}: shared link carried a lead`);
  // next visitor: nothing of the last one left on screen
  p.on('dialog', (d) => d.accept());
  await p.click('[data-testid=tool-new]'); await p.waitForSelector('[data-testid=details-form]');
  check(await p.inputValue('[data-testid=lead-name]') === '' && await p.evaluate(() => sessionStorage.getItem('eye_lead_now')) === null, `${name}: last visitor's details still there`);
  // brochure / photo path
  await details(p); check(await p.locator('[data-testid=upload-photo]').count() === 1 && await p.locator('[data-testid=upload-pdf]').count() === 1, `${name}: own photo / brochure buttons`);
  await ctx.close();
}
// offline: the lead waits on the device and goes out later
{
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  let online = false; const got = [];
  await ctx.route('**/api/lead', (r) => { if (!online) return r.abort(); got.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true, stored: true } }); });
  const p = await ctx.newPage(); await p.goto(BASE + '/'); await details(p); await p.waitForTimeout(400);
  check(got.length === 0 && await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads'))[0].sent === false), 'offline lead not kept');
  online = true; await p.evaluate(() => dispatchEvent(new Event('online'))); await p.waitForTimeout(800);
  check(got.length === 1 && await p.evaluate(() => JSON.parse(localStorage.getItem('eye_leads'))[0].sent === true), 'offline lead not sent later');
  notes.push('offline lead kept on the device, sent when back online');
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('\nAll flow checks passed');
