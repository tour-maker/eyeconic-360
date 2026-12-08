// Whole visitor flow at 1440 and 390 px: details (checked) -> start -> choose a room -> size + theme -> room ->
// editor -> finish, Back, lead data, links. Leads are answered in the test, nothing is sent.
//   node tests/flow.mjs [baseUrl]
import { chromium, devices } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, choosePath } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP flow: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4173';
const OUT = new URL('../test-output/', import.meta.url).pathname;
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone-390', { ...devices['iPhone 13'], defaultBrowserType: undefined, viewport: { width: 390, height: 844 } }]]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', ...opts, colorScheme: 'light' });
  const leads = await stubLeads(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && problems.push(`${name}: ${m.text()}`));
  const s = (ms = 500) => p.waitForTimeout(ms);
  const shot = (n) => p.screenshot({ path: `${OUT}flow-${name}-${n}.png` });
  const screen = () => p.getAttribute('#app', 'data-screen');
  const wide = async (w) => check(await p.evaluate(() => { const a = document.querySelector('#app'); return [...a.querySelectorAll('.scr *')].every((e) => e.getBoundingClientRect().right <= a.getBoundingClientRect().right + 1); }), `${name}: ${w} is wider than the screen`);
  const open = async (room) => { await p.click(`[data-testid=welcome-room-${room}]`); await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]'); await s(1200); };
  const backToRooms = async () => {
    await p.click('[data-testid=back]'); await s(300);
    await p.waitForSelector('[data-testid=open-room]'); await p.click('[data-testid=back]'); await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(300);
  };
  await p.goto(BASE + '/'); await p.waitForSelector('[data-testid=details-form]'); await s(500);
  check(await screen() === 'details', `${name}: not on details`); await wide('details'); await shot('1-details');
  // nothing valid yet: cannot continue, one message at a time
  await p.click('[data-testid=lead-continue]');
  check((await p.textContent('[data-testid=lead-error]')).includes('name'), `${name}: no name message`);
  await p.fill('[data-testid=lead-name]', 'Test Visitor');
  for (const bad of ['12345', '5876543210', 'abcdefghij']) {
    await p.fill('[data-testid=lead-phone]', bad); await p.click('[data-testid=lead-continue]');
    check((await p.textContent('[data-testid=lead-error]')).includes('mobile'), `${name}: phone ${bad} accepted`);
  }
  await p.fill('[data-testid=lead-phone]', '+91 98765 43210');
  check(await p.inputValue('[data-testid=lead-phone]') === '9876543210', `${name}: phone not cleaned (${await p.inputValue('[data-testid=lead-phone]')})`);
  for (const bad of ['a', 'a@b', 'a b@c.com']) { await p.fill('[data-testid=lead-email]', bad); await p.click('[data-testid=lead-continue]'); check((await p.textContent('[data-testid=lead-error]')).includes('email'), `${name}: email ${bad} accepted`); }
  await shot('2-details-errors');
  check(leads.length === 0, `${name}: a lead was sent before the form was valid`);
  await details(p);
  check(await screen() === 'how', `${name}: not on start`); await s(400); await wide('start'); await shot('3-how');
  check(leads[0]?.phone === '9876543210' && leads[0].consent === true && leads[0].email === 'visitor@example.com', `${name}: first lead ${JSON.stringify(leads[0])}`);
  check(await p.locator('[data-testid=upload-photo]').count() === 1 && !(await p.locator('text=brochure').count()), `${name}: start offers photo only`);
  // Back keeps the details
  await p.click('[data-testid=back]'); await s(300);
  check(await p.inputValue('[data-testid=lead-name]') === 'Test Visitor', `${name}: Back lost the name`);
  await p.click('[data-testid=lead-continue]'); await p.click('[data-testid=how-demo]');
  await p.waitForSelector('[data-testid=welcome-room-living-01]'); await s(500); await wide('rooms'); await shot('4-rooms');
  check(await p.locator('[data-testid=welcome-room-office-01]').count() === 1 && !(await p.locator('[data-testid^=soon-]').count()), `${name}: Office should be a real room and Hall hidden (no coming-soon cards)`);
  check(await p.locator('[data-testid=welcome-room-bathroom-01]').count() === 1 && !(await p.locator('[data-testid=soon-bathroom]').count()), `${name}: the Bathroom demo room is not offered`);
  // each room shows only its categories, all of them in the bar
  for (const k of ds.roomKinds.filter((x) => x.room)) {
    await open(k.room);
    const cats = await p.$$eval('.catbar [data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    // a demo room shows the categories of its kind that its photo has (an empty button opened nothing: BUG-REPORT.md #6)
    const typeCat = new Map(ds.categories.flatMap((c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)].map((t) => [t.id, c.id])));
    const surface = (id) => (/^floor-/.test(id) ? 'floor' : /^wall-/.test(id) ? 'wall' : /^ceiling-/.test(id) ? 'ceiling' : null);   // as data.ts
    const has = new Set(Object.entries(ds.objectMap[k.room] ?? {}).map(([id, t]) => surface(id) ?? typeCat.get(t)));
    const want = k.categories.filter((c) => has.has(c));
    check(JSON.stringify([...cats].sort()) === JSON.stringify([...want].sort()), `${name}: ${k.name} categories ${cats}, expected ${want}`);
    if (['living', 'bedroom'].includes(k.id)) check(cats.includes('floor') && cats.includes('ceiling'), `${name}: ${k.name} has no Floor or Ceiling`);
    notes.push(`${name} ${k.name}: ${cats.length} categories`);
    check(await p.locator('.pin, [data-testid^=hotspot-]').count() === 0, `${name}: ${k.name} still has pins`);
    if (k.id === 'kitchen') await shot('5-kitchen');
    await backToRooms();
  }
  // living room: Type -> Variant -> Finish -> Colour on the floor, then Save
  await open('living-01');
  // auto-advance: the last pick saves, closes and says what changed
  await choosePath(p, 'floor-1', ['type-marble', 'variant-indian', 'surface-polished', 'colour-udaipur_green']);
  const toast = await p.textContent('[data-testid=undo-toast]');
  check(toast.includes('Marble · Indian · Polished · Udaipur green') && toast.includes('Undo'), `${name}: toast "${toast}"`);
  await s(300);
  const fc = await p.evaluate(() => window.__agneya.store.getState().choices['living-01']['floor-1']);
  check(fc?.type === 'marble' && fc.variant === 'indian' && fc.surface === 'polished' && fc.colour === 'udaipur_green', `${name}: floor choice ${JSON.stringify(fc)}`);
  const a = await p.evaluate(() => window.__agneya.audit());
  check(a.outsideChanged === 0 && a.insideChanged > 0, `${name}: audit ${JSON.stringify(a)}`);
  await shot('7-floor-saved');
  // a request with the design
  await p.click('[data-testid=prompt-open]'); await p.fill('[data-testid=prompt-text]', 'A curved sofa with brass legs'); await p.click('[data-testid=prompt-generate]'); await s(400);
  // the lead follows the design
  await p.waitForTimeout(2600);
  const last = leads[leads.length - 1];
  check(last.room.includes('Living room') && last.choices.some((c) => c.includes('Marble · Indian · Polished · Udaipur green')) && last.choices.some((c) => c.includes('A curved sofa')), `${name}: last lead ${JSON.stringify(last.choices)}`);
  check(new Set(leads.map((l) => l.id)).size === 1, `${name}: more than one lead id`);
  notes.push(`${name} lead: ${last.choices.join(' / ')}`);
  // the link restores type, and never carries the request or personal data
  const url = p.url();
  check(/floor=udaipur_green~polished~indian~marble/.test(url) && !/curved|visitor|98765/i.test(url), `${name}: link ${url}`);
  await p.click('[data-testid=top-share]'); await p.waitForSelector('[data-testid=takehome]'); await s(800);
  check(await p.locator('[data-testid=takehome] .qr svg').count() === 1 && await p.locator('[data-testid=share]').isEnabled(), `${name}: finish actions`);
  check((await p.textContent('[data-testid=design-link]')).includes('udaipur_green'), `${name}: finish link misses the floor`);
  await shot('9-finish');
  await p.click('[data-testid=finish-close]'); await s(400);
  check(await p.locator('[data-testid=takehome]').count() === 0, `${name}: close did not close finish`);
  // a shared link opens the room directly
  const q = await (await b.newContext({ serviceWorkers: 'block', ...opts })).newPage();
  await q.goto(url); await q.waitForSelector('[data-testid=composite]'); await q.waitForTimeout(1200);
  const c = await q.evaluate(() => window.__agneya.store.getState().choices['living-01']['floor-1']);
  check(c?.type === 'marble' && c.variant === 'indian' && c.surface === 'polished', `${name}: restored ${JSON.stringify(c)}`);
  check(await q.evaluate(() => window.__agneya.store.getState().lead) === null, `${name}: shared link carried a lead`);
  // next visitor: nothing of the last one left on screen
  p.on('dialog', (d) => d.accept());
  await p.click('[data-testid=top-share]'); await p.click('[data-testid=tool-new]'); await p.waitForSelector('[data-testid=details-form]');
  check(await p.inputValue('[data-testid=lead-name]') === '' && await p.evaluate(() => sessionStorage.getItem('eye_lead_now')) === null, `${name}: last visitor's details still there`);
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
