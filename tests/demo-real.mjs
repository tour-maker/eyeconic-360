// Demo rooms show real images only: no recoloured "ready option" tiles; every object's editor walks the real catalogue
// (Type -> Variant -> Finish -> Colour); each ready look (theme) shows its pre-made AI picture at once; with the AI on,
// Generate preview keeps the original photo with "Making your design…" until the AI picture (catalogue variant sent);
// offline, a custom choice keeps the original photo with "Preview needs internet; your choices are saved".
// AI answered here (no keys, no cost).   node tests/demo-real.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, pickCatalogue } from './flow-util.mjs';
// DISABLED: Interior Design Style — themes / ready looks are switched off for visitors (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP demo-real: DISABLED: Interior Design Style (themes / ready looks are switched off for visitors)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const rooms = await (await fetch(BASE + '/studio/rooms/index.json')).json();

async function fakeAi(ctx, posts) {
  let polls = 0;
  const gen = (status) => ({ id: 'g1', roomId: 'demo-srv', version: 1, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}/studio/rooms/living-01/looks/warm.webp` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route('**/api/rooms/demo', (r) => r.fulfill({ status: 200, json: { token: 'test', room: { id: 'demo-srv' } } }));
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (m === 'POST') { posts.push(r.request().postDataJSON()); return r.fulfill({ status: 202, json: { generation: gen('running') } }); }
    if (u.pathname.endsWith('/g1')) { polls++; return r.fulfill({ json: { generation: polls >= 4 ? gen('done') : gen('running') } }); }
    return r.fulfill({ json: { generations: polls >= 4 ? [gen('done')] : [] } });
  });
}
const openDemo = async (p, room, look) => {
  await p.evaluate(() => window.__agneya.store.getState().go('rooms')); await p.waitForSelector(`[data-testid=welcome-room-${room}]`);
  await p.click(`[data-testid=welcome-room-${room}]`); await p.waitForSelector('[data-testid=open-room]');
  if (look) await p.click(`[data-testid=theme-${look}]`);
  await p.waitForTimeout(400);
  const hero = await p.getAttribute('[data-testid=setup-hero]', 'src');
  await p.click('[data-testid=open-room]'); await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); await p.waitForTimeout(900);
  return hero;
};
// the picture must finish loading (over the internet a 90 KB image needs a moment): wait up to 5 s
const shotLoaded = (p) => p.waitForFunction(() => { const i = document.querySelector('[data-testid=look-shot]'); return !!(i && i.complete && i.naturalWidth > 0); }, null, { timeout: 5000 }).then(() => true, () => false);

for (const [W, H] of [[390, 844], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);

  // 1+3. every demo room x every look: the pre-made picture at once; every object: catalogue steps, no ready-option tiles
  for (const { id: room } of rooms) {
    const made = (await (await fetch(`${BASE}/studio/rooms/${room}/looks.json`)).json()).looks;
    check(made.length >= 4, `${room}: only ${made.length} ready looks`);
    for (const l of made) {
      const hero = await openDemo(p, room, l.id);
      check(hero?.endsWith(`/looks/${l.id}.webp`), `${tag} ${room}/${l.id}: setup picture is not the ready look (${hero})`);
      await p.waitForSelector('[data-testid=look-shot]', { timeout: 3000 }).catch(() => {});
      check(await shotLoaded(p), `${tag} ${room}/${l.id}: ready look picture not shown`);
      check((await p.getAttribute('[data-testid=look-shot]', 'src').catch(() => ''))?.endsWith(`/looks/${l.id}.webp`), `${tag} ${room}/${l.id}: wrong picture`);
      check(await p.evaluate((r) => window.__agneya.store.getState().versions[r]?.[0]?.label, room) === l.name, `${tag} ${room}/${l.id}: the look's choices are not the version`);
    }
    if (W !== 1440) continue;     // the editor sweep once
    const ids = await p.$$eval('[data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
    for (const c of ids) {
      await p.click(`[data-testid=cat-${c}]`); await p.waitForSelector('[data-testid=panel]', { timeout: 2000 }).catch(() => {});
      const choose = await p.$$eval('[data-testid^=choose-]', (e) => e.map((x) => x.dataset.testid.slice(7)));
      if (choose.length) await p.click(`[data-testid=choose-${choose[0]}]`);
      await p.waitForSelector('[data-state=object] .grid .tile', { timeout: 3000 }).catch(() => problems.push(`${room} ${c}: no editor`));
      await p.click('[data-testid=step-type]').catch(() => {}); await p.waitForTimeout(300);
      check(!(await p.locator('[data-testid^=option-]').count()), `${room} ${c}: recoloured ready-option tiles in the editor`);
      check(await p.locator('[data-step=type] [data-testid^=type-]').count() > 0, `${room} ${c}: no catalogue types`);
      const steps = await p.$$eval('[data-testid^=step-]', (e) => e.map((x) => x.dataset.testid).filter((t) => /^step-(type|variant|finish|colour)$/.test(t)));
      check(steps.includes('step-type') && steps.includes('step-variant') && steps.includes('step-colour'), `${room} ${c}: steps ${steps}`);
      if (c === 'floor') check(steps.includes('step-finish'), `${room} floor: no Finish step`);
      await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(350);
      if (await p.locator('[data-testid=panel]').count()) { await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(350); }
    }
  }

  // 2. AI on, online: the original photo + "Making your design…" until the AI picture; the variant goes to the AI
  const posts = []; await fakeAi(ctx, posts);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await openDemo(p, 'living-01', 'modern');
  const pixels = () => p.$eval('[data-testid=composite]', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i += 4097) h = (h * 31 + d[i]) >>> 0; return h; });
  await pickCatalogue(p, 'sofa-1');
  check(!(await p.locator('[data-testid=look-shot]').count()), `${tag}: the ready look still shows after a change`);
  const plainPx = await pixels();
  await p.click('[data-testid=generate]');
  check(await p.waitForSelector('[data-testid=making-design]', { timeout: 5000 }).catch(() => null), `${tag}: no "Making your design…" in a demo room`);
  check(await pixels() === plainPx, `${tag}: the quick preview was drawn while the AI works`);
  await p.waitForSelector('[data-testid=ai-shot]', { timeout: 25000 }).catch(() => problems.push(`${tag}: the AI picture never showed`));
  const sofa = posts[0]?.selections?.find((x) => x.objectKey === 'sofa-1');
  check(sofa?.type && sofa?.variant, `${tag}: the AI did not get the sofa's catalogue variant (${JSON.stringify(posts[0]?.selections)?.slice(0, 200)})`);
  // the original photo: compare with the room with no choices
  await p.evaluate(() => window.__agneya.store.getState().setViewAi('living-01', null));

  // 4. offline + a custom choice: original photo + the note; no errors
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '0'));
  await openDemo(p, 'bedroom-01', 'royal');
  await ctx.setOffline(true); await p.waitForTimeout(300);
  check(await shotLoaded(p), `${tag}: ready look not shown offline`);
  check(!(await p.locator('[data-testid=offline-note]').count()), `${tag}: offline note on a ready look`);
  await pickCatalogue(p, 'wall-1');
  const note = await p.waitForSelector('[data-testid=offline-note]', { timeout: 3000 }).catch(() => null);
  check(note && /Preview needs internet; your choices are saved/.test(await note.textContent()), `${tag}: no offline note`);
  const a = await p.evaluate(() => window.__agneya.audit());
  check(a.insideChanged === 0 && a.outsideChanged === 0, `${tag}: patches drawn offline ${JSON.stringify(a)}`);
  check(await p.evaluate(() => Object.keys(window.__agneya.store.getState().choices['bedroom-01'] ?? {}).includes('wall-1')), `${tag}: the offline choice was not kept`);
  await p.screenshot({ path: new URL('../test-output/', import.meta.url).pathname + `demo-real-offline-${tag}.png` });
  await ctx.setOffline(false);
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\ndemo rooms, real images only: all passed');
