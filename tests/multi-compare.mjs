// Compare several options of one category: upload a photo -> name it -> open a category -> tick 3 options (filled red,
// tick, "3 of 3") -> a second category asks "Compare walls instead of floors?" and No keeps the first -> Generate makes
// exactly 3 AI requests (one per option; /api/generate answered here with a different picture each) -> 3 results side
// by side with product (no price) -> compare keeps all: the 3 pictures become V2, V3, V4 in order, each with its option as
// the category's choice, the last one selected (DISABLED: compare-keep-one — was: "Keep this" on #2 -> V2 only).
// Sizes 390x844, 768x1024, 1024x768, 1440x900; screenshots in SHOTS (editor with 3 ticked, the question, the results).
//   node tests/multi-compare.mjs [baseUrl]
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4302';
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/s/350086888454/scratchpad/ui-b/';
mkdirSync(SHOTS, { recursive: true });
const problems = [], notes = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const PICS = ['living-01', 'kitchen-01', 'bedroom-01', 'living-01'].map((r) => `/studio/rooms/${r}/thumb.webp`);

/** /api/generate: each POST is a new picture (g1, g2, …) with its own image; done after one poll. */
async function fakeAi(ctx, posts) {
  const gens = [];
  const gen = (n, status) => ({ id: `g${n}`, roomId: 'test-room', version: n, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}${PICS[(n - 1) % PICS.length]}?n=${n}` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), m = r.request().method();
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    if (m === 'POST') { posts.onRoom = (posts.onRoom ?? 0) + 1; return r.fulfill({ status: 409, json: { error: 'A picture for this room is already being made.' } }); }   // compare must not use the room's own call
    const id = u.pathname.match(/\/g(\d+)$/);
    if (id) { const n = Number(id[1]); gens[n]++; if (gens[n] === 1 && posts.postsAtFirstDone == null) posts.postsAtFirstDone = posts.length; return r.fulfill({ json: { generation: gen(n, gens[n] >= 1 ? 'done' : 'running') } }); }
    // the room's own versions: only the kept picture (V7 here) is one; the compare copies are not
    // was: return r.fulfill({ json: { generations: posts.kept ? [{ ...gen(posts.kept.n, 'done'), id: 'k7', version: 7 }] : [] } });   (DISABLED: compare-keep-one)
    return r.fulfill({ json: { generations: (posts.keeps ?? []).map((g, j) => ({ ...gen(Number(String(g).slice(1)), 'done'), id: `k${7 + j}`, version: 7 + j })) } });
  });
  // the compare pictures go to /api/compare?action=run (a hidden room copy each, made at the same time); Keep -> version 7
  await ctx.route(/\/api\/compare(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url()), body = r.request().postDataJSON() ?? {};
    if (u.searchParams.get('action') === 'run') { posts.push(body); const n = posts.length; gens[n] = 0; return r.fulfill({ status: 202, json: { generation: gen(n, 'running') } }); }
    // DISABLED: compare-keep-one — was: if (u.searchParams.get('action') === 'keep') { posts.keepBody = body; posts.kept = { n: Number(String(body.generationId).slice(1)) }; return r.fulfill({ json: { ok: true, version: 7, generationId: 'k7' } }); }
    // keep all: each picture in turn -> the room's next version (7, 8, 9); held until the results were checked
    if (u.searchParams.get('action') === 'keep') return (posts.keepGate ?? Promise.resolve()).then(() => { (posts.keeps ??= []).push(body.generationId); const v = 6 + posts.keeps.length; posts.kept = { n: Number(String(body.generationId).slice(1)) }; return r.fulfill({ json: { ok: true, version: v, generationId: `k${v}` } }); });
    return r.fulfill({ json: { ok: true, id: 'cs_' + '0'.repeat(24) } });
  });
}

/** overflow: anything sticking out of the screen, and tap targets under 44 px, inside sel (option tiles further down the
 *  scrolling list are not cut: a real catalogue has 60+ veneers) */
const layout = (p, sel, tag) => p.$$eval(`${sel} button, ${sel} [data-testid=compare-label]`, (els, [W, H]) => els.filter((e) => e.offsetParent && !e.closest('.cs-row, .crumbs')).map((e) => { const r = e.getBoundingClientRect(); return { grid: !!e.closest('.grid'), t: e.dataset.testid || e.className || e.textContent.slice(0, 20), x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height }; }).filter((r) => !(r.grid && r.y > H - 120)).filter((r) => r.x < -1 || r.r > W + 1 || r.b > H + 1 || ((r.h < 44 || r.w < 44) && !/^(compare-label)$/.test(r.t))), [p.viewportSize().width, p.viewportSize().height]).then((bad) => { for (const x of bad) problems.push(`${tag}: ${x.t} ${Math.round(x.w)}x${Math.round(x.h)} at ${Math.round(x.x)},${Math.round(x.y)} (cut or under 44 px)`); });

for (const [W, H] of [[390, 844], [768, 1024], [1024, 768], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx); const posts = []; let openKeep; posts.keepGate = new Promise((res) => { openKeep = res; }); await fakeAi(ctx, posts);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  const cats = await p.$$eval('[data-testid^=cat-]', (e) => e.map((x) => x.dataset.testid.slice(4)));
  const ed = '.editor:not(.out)[data-state=object]';

  // open a category and pick a type with 3+ variants, then tick 3 variants
  async function toVariants(cat, need) {
    await p.click(`[data-testid=cat-${cat}]`); await p.waitForSelector(`${ed} .grid .tile`);
    // Meet's Brand step (types with a brand): the first brand, then its types
    if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await p.locator(`${ed} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(500); }
    const types = await p.locator(`${ed} .grid .tile`).count();
    for (let t = 0; t < types; t++) {
      if (t) { await p.click(`${ed} [data-testid=step-type]`); await p.waitForTimeout(300); }
      await p.locator(`${ed} .grid .tile`).nth(t).click(); await p.waitForTimeout(600);
      if (await p.locator(`${ed} [data-testid=step-variant].now`).count() && await p.locator(`${ed} .grid [data-testid^=variant-]`).count() >= need) return true;
    }
    return false;
  }
  // veneer has 3 variants in the sample catalogue (any category with a 3-variant type works)
  const first = cats.find((c) => c === 'veneer') ?? cats[0];
  check(await toVariants(first, 3), `${tag}: ${first} has no type with 3 variants`);
  await p.click(`${ed} [data-testid=compare-toggle]`);
  for (let i = 0; i < 3; i++) { await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
  check(await p.textContent(`${ed} [data-testid=compare-count]`) === '3 of 3', `${tag}: count is not "3 of 3"`);
  const ticked = await p.$$eval(`${ed} .grid .tile.cmp.on`, (e) => e.map((x) => getComputedStyle(x.querySelector('.nm')).backgroundColor));
  check(ticked.length === 3 && ticked.every((c) => c === 'rgb(232, 73, 51)'), `${tag}: ticked tiles not filled brand red (${ticked})`);
  // a 4th is refused
  if (await p.locator(`${ed} .grid [data-testid^=variant-]`).count() > 3) await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(3).click();
  check(await p.locator(`${ed} .grid .tile.cmp.on`).count() === 3, `${tag}: a 4th option was ticked`);
  await layout(p, ed, `${tag} editor`);
  await p.screenshot({ path: `${SHOTS}${tag}-1-editor-3.png` });
  const opts = await p.$$eval(`${ed} .grid .tile.cmp.on`, (e) => e.map((x) => x.dataset.testid.slice(8)));
  await p.click(`${ed} [data-testid=compare-done]`); await p.waitForTimeout(500);
  const set = await p.evaluate(() => window.__agneya.store.getState().compareSet);
  check(set?.options?.length === 3, `${tag}: compare set has ${set?.options?.length} options`);
  check(await p.textContent('[data-testid=generate]').then((t) => /3\s*pictures/.test(t)), `${tag}: Generate does not say 3 pictures`);

  // a second category: ticking 2 asks; No keeps the first category's compare
  const second = cats.find((c) => c !== first && ['wall', 'door', 'veneer'].includes(c)) ?? cats.find((c) => c !== first);
  check(await toVariants(second, 2), `${tag}: ${second} has no type with 2 variants`);
  await p.click(`${ed} [data-testid=compare-toggle]`);
  for (let i = 0; i < 2; i++) { await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
  const ask = await p.waitForSelector('[data-testid=compare-ask]', { timeout: 2000 }).catch(() => null);
  check(ask, `${tag}: no question when a second category multi-selects`);
  if (ask) {
    const q = await p.textContent('#cmp-ask-q');
    check(/^Compare \w+ instead of \w+\?$/.test(q), `${tag}: question "${q}"`);
    notes.push(`${tag} question: ${q}`);
    await layout(p, '[data-testid=compare-ask]', `${tag} question`);
    await p.screenshot({ path: `${SHOTS}${tag}-2-question.png` });
    await p.click('[data-testid=compare-ask-no]'); await p.waitForTimeout(200);
  }
  const kept = await p.evaluate(() => window.__agneya.store.getState().compareSet);
  check(kept?.objectId === set?.objectId && kept.options.length === 3, `${tag}: No did not keep the first compare`);
  await p.click(`${ed} [data-testid=panel-close]`); await p.waitForTimeout(500);

  // Generate -> exactly 3 requests, 3 results side by side, labelled with product + price
  await p.click('[data-testid=generate]');
  await p.waitForSelector('[data-testid=compare-results]', { timeout: 5000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=done]').length === 3, null, { timeout: 40000 }).catch(() => problems.push(`${tag}: not all 3 pictures done`));
  await p.waitForTimeout(600);
  check(posts.length === 3, `${tag}: ${posts.length} AI requests (want 3)`);
  check(posts.postsAtFirstDone === 3, `${tag}: the 3 calls were not started at once (${posts.postsAtFirstDone} sent before the first picture was done)`);
  const sent = posts.map((x) => JSON.stringify((x.selections ?? []).map((s) => s.variant)));
  check(new Set(sent).size === 3, `${tag}: the 3 requests are not one per option (${sent.join(' / ')})`);
  check(opts.every((v) => sent.some((x) => x.includes(v))), `${tag}: an option was not sent (${opts})`);
  const imgs = await p.$$eval('[data-testid=compare-img]', (e) => e.map((x) => x.getAttribute('src')));
  check(imgs.length === 3 && new Set(imgs).size === 3, `${tag}: ${imgs.length} distinct pictures`);
  const labels = await p.$$eval('[data-testid=compare-label]', (e) => e.map((x) => x.textContent));
  check(labels.length === 3 && labels.every((l) => l.includes('›')), `${tag}: labels ${labels}`);
  const prices = await p.$$eval('[data-testid=compare-price]', (e) => e.map((x) => x.textContent));
  notes.push(`${tag}: ${labels.map((l, i) => `${l} ${prices[i] ?? ''}`).join(' | ')}`);
  const boxes = await p.$$eval('[data-testid^=compare-shot-]', (e) => e.map((x) => { const r = x.getBoundingClientRect(); return [r.x, r.y, r.width]; }));
  if (W < 700) {
    check(boxes[1][0] > boxes[0][0] && Math.abs(boxes[1][1] - boxes[0][1]) < 2, `${tag}: not a horizontal row`);
    check(await p.$eval('[data-testid=compare-row]', (r) => getComputedStyle(r).scrollSnapType.includes('x')), `${tag}: no scroll-snap`);
    check(await p.locator('[data-testid^=compare-dot-]').count() === 3, `${tag}: no dots`);
  } else {
    check(boxes.every((x) => Math.abs(x[1] - boxes[0][1]) < 2) && boxes.every((x) => x[0] >= 0 && x[0] + x[2] <= W + 1), `${tag}: the 3 pictures are not side by side on screen`);
    // DISABLED: compare-keep-one — was: const k = await p.$$eval('[data-testid^=compare-keep-]', …); check(k, `${tag}: a Keep this button is cut or small`);
    const k = await p.$$eval('[data-testid^=compare-saved-]', (e, H) => e.length === 3 && e.every((x) => x.getBoundingClientRect().bottom <= H && x.getBoundingClientRect().height >= 44), H);
    check(k, `${tag}: a "saved as" line is cut or small`);
    check(!(await p.locator('[data-testid^=compare-keep-]').count()), `${tag}: a Keep this button is still shown`);
  }
  await layout(p, '[data-testid=compare-results] > .top, [data-testid=compare-results] .cs-dots', `${tag} results`);
  await p.screenshot({ path: `${SHOTS}${tag}-3-results.png` });

  // DISABLED: compare-keep-one — Keep this on #2 -> V2 only. Was:
  // // Keep this on #2 -> V2 with that option; the others are not versions
  // if (W < 700) { await p.click('[data-testid=compare-dot-2]'); await p.waitForTimeout(700); }
  // const want = 7;   // the room version the server made from picture #2 (not the copy's own number)
  // const gid2 = await p.evaluate(() => window.__agneya.store.getState().cmpRun?.shots[1]?.generationId);
  // await p.click('[data-testid=compare-keep-2]'); await p.waitForTimeout(1200);
  // const st = await p.evaluate((oid) => { const s = window.__agneya.store.getState(), l = s.versions[s.roomId]; return { n: l.length, last: l[l.length - 1], choice: s.choices[s.roomId][oid], set: s.compareSet, run: s.cmpRun, view: s.viewAi }; }, set?.objectId);
  // check(st.n === 2, `${tag}: ${st.n} versions (want V1 + V2)`);
  // check(posts.keepBody?.generationId === gid2 && !posts.onRoom, `${tag}: keep sent ${JSON.stringify(posts.keepBody)}, room-generate calls ${posts.onRoom ?? 0}`);
  // check(st.last?.ai === `ai${want}`, `${tag}: V2 is not picture #2 (${st.last?.ai}, want ai${want})`);
  // check(st.last?.compared?.options?.length === 3 && st.last.compared.options.map((o) => o.kept).join() === 'false,true,false' && st.last.compared.options.every((o) => o.label && o.imageUrl), `${tag}: V2.compared wrong ${JSON.stringify(st.last?.compared)}`);
  // check(JSON.stringify(st.last?.choices?.[set?.objectId]) === JSON.stringify(set?.options?.[1]), `${tag}: V2's choice is not option 2`);
  // check(JSON.stringify(st.choice) === JSON.stringify(set?.options?.[1]), `${tag}: the category's choice is not option 2`);
  // check(!st.set && !st.run, `${tag}: compare not cleared after Keep this`);
  // check(st.view?.version === want, `${tag}: picture #2 is not on show`);
  // check(await p.locator('[data-testid=ver-2]').count() === 1 && !(await p.locator('[data-testid=ver-3]').count()), `${tag}: version buttons wrong`);
  // compare keeps all: the 3 pictures become V2, V3, V4 in option order, the last one selected and on show
  const gidVariant = Object.fromEntries(posts.map((x, n) => [`g${n + 1}`, (x.selections ?? []).map((s) => s.variant).join()]));
  openKeep();
  await p.waitForFunction(() => !window.__agneya.store.getState().cmpRun, null, { timeout: 8000 }).catch(() => problems.push(`${tag}: compare not over after saving`));
  await p.waitForTimeout(400);
  const st = await p.evaluate((oid) => { const s = window.__agneya.store.getState(), l = s.versions[s.roomId]; return { n: l.length, list: l.slice(1), cur: s.verCur[s.roomId], choice: s.choices[s.roomId][oid], set: s.compareSet, run: s.cmpRun, view: s.viewAi }; }, set?.objectId);
  check(st.n === 4, `${tag}: ${st.n} versions (want V1 + V2, V3, V4)`);
  check((posts.keeps ?? []).length === 3 && !posts.onRoom, `${tag}: ${posts.keeps?.length} keeps sent, room-generate calls ${posts.onRoom ?? 0}`);
  check((posts.keeps ?? []).map((g) => gidVariant[g]).join('|') === set.options.map((o) => o.variant).join('|'), `${tag}: the versions are not in option order (${(posts.keeps ?? []).map((g) => gidVariant[g])})`);
  check(st.list.map((v) => v.ai).join() === 'ai7,ai8,ai9', `${tag}: V2-V4 pictures ${st.list.map((v) => v.ai)}`);
  check(st.list.every((v, i) => JSON.stringify(v.choices?.[set?.objectId]) === JSON.stringify(set?.options?.[i])), `${tag}: a version's choice is not its option`);
  check(st.list.every((v, i) => v.label === labels[i]), `${tag}: version labels ${st.list.map((v) => v.label)} (want ${labels})`);
  check(st.list.every((v, i) => v.compared?.options?.length === 3 && v.compared.options.map((o) => o.kept).join() === [0, 1, 2].map((j) => j === i).join() && v.compared.options.every((o) => o.label && o.imageUrl)), `${tag}: compared on the versions wrong`);
  check(st.cur === 3 && JSON.stringify(st.choice) === JSON.stringify(set?.options?.[2]), `${tag}: the last version (V4) is not the selected one`);
  check(!st.set && !st.run, `${tag}: compare not cleared after saving`);
  check(st.view?.version === 9, `${tag}: V4's picture is not on show`);
  check(await p.locator('[data-testid=ver-4]').count() === 1 && !(await p.locator('[data-testid=ver-5]').count()), `${tag}: version buttons wrong`);
  check(await p.getAttribute('[data-testid=ver-4]', 'class').then((c) => /\bon\b/.test(c ?? '')), `${tag}: V4 is not highlighted in the versions row`);
  await p.screenshot({ path: `${SHOTS}${tag}-4-kept.png` });
  await ctx.close();
}
await b.close();
for (const n of notes) console.log('·', n);
if (problems.length) { console.log('\nProblems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('\nmulti-compare: all passed');
