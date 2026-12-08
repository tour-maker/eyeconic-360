// "Pick a room": no blank cards. Every card shows a real photo (img loaded, naturalWidth > 0) and a readable label;
// a room kind without a real photo (Hall) is hidden, never a "coming soon" card. Office is a real room (office-01):
// it opens, and each of its ready looks shows its pre-made picture.   node tests/room-list.mjs [baseUrl] [screenshot.png]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, toRooms } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP room-list: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const SHOT = process.argv[3];
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const rooms = await (await fetch(BASE + '/studio/rooms/index.json')).json();
const real = ds.roomKinds.filter((k) => k.room && rooms.some((r) => r.id === k.room));
const office = rooms.find((r) => r.id === 'office-01');
check(office, 'office-01 is not in rooms/index.json');
check(ds.roomKinds.find((k) => k.id === 'office')?.room === 'office-01', 'roomKinds office.room is not office-01');

for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await toRooms(p);
  // load every card's picture (lazy images: scroll each into view)
  for (const c of await p.$$('.rooms .rc')) await c.scrollIntoViewIfNeeded();
  await p.waitForFunction(() => [...document.querySelectorAll('.rooms .rc img')].every((i) => i.complete), null, { timeout: 8000 }).catch(() => {});
  const cards = await p.$$eval('.rooms .rc', (els) => els.map((e) => {
    const img = e.querySelector('img'), span = e.querySelector('span'), cs = span && getComputedStyle(span);
    return { id: e.dataset.testid, disabled: e.disabled, nw: img?.naturalWidth ?? 0, ok: !!img?.complete, label: span?.textContent?.trim() ?? '',
      visible: !!span && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.5 && span.getBoundingClientRect().height > 8 };
  }));
  check(cards.length === real.length, `${tag}: ${cards.length} cards, expected ${real.length} (${cards.map((c) => c.id)})`);
  for (const c of cards) {
    check(!c.disabled, `${tag}: ${c.id} is a disabled card`);
    check(c.ok && c.nw > 0, `${tag}: ${c.id} has no picture (blank card)`);
    check(c.label.length >= 3 && c.visible, `${tag}: ${c.id} has no readable label ("${c.label}")`);
  }
  check(!cards.some((c) => /coming soon/i.test(c.label)), `${tag}: a "coming soon" card is shown`);
  check(!cards.some((c) => /hall/i.test(c.label)), `${tag}: Hall (no photo) is shown`);
  check(cards.some((c) => c.id === 'welcome-room-office-01' && /office/i.test(c.label)), `${tag}: no Office card`);
  if (W === 1440 && SHOT) await p.screenshot({ path: SHOT });

  // Office opens; every ready look shows its pre-made picture
  const made = office ? (await (await fetch(`${BASE}/studio/rooms/office-01/looks.json`)).json()).looks : [];
  check(made.length >= 4, `office-01: only ${made.length} ready looks`);
  for (const l of made) {
    await p.evaluate(() => window.__agneya.store.getState().go('rooms')); await p.waitForSelector('[data-testid=welcome-room-office-01]');
    await p.click('[data-testid=welcome-room-office-01]'); await p.waitForSelector('[data-testid=open-room]');
    await p.click(`[data-testid=theme-${l.id}]`).catch(() => problems.push(`${tag}: office has no ${l.id} theme`)); await p.waitForTimeout(400);
    const hero = await p.getAttribute('[data-testid=setup-hero]', 'src');
    check(hero?.endsWith(`/office-01/looks/${l.id}.webp`), `${tag} office/${l.id}: setup picture is not the ready look (${hero})`);
    await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }).catch(() => problems.push(`${tag}: Office did not open`));
    const shot = await p.waitForFunction(() => { const i = document.querySelector('[data-testid=look-shot]'); return !!(i && i.complete && i.naturalWidth > 0); }, null, { timeout: 5000 }).then(() => true, () => false);
    check(shot, `${tag} office/${l.id}: ready look picture not shown`);
    check((await p.getAttribute('[data-testid=look-shot]', 'src').catch(() => ''))?.endsWith(`/looks/${l.id}.webp`), `${tag} office/${l.id}: wrong picture`);
  }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log(`room list: ${real.length} real rooms, no blank cards, Office opens with its ready looks: all passed`);
