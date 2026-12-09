// Item 6: the compare results (3 AI pictures of one category) at phone, tablet and computer sizes.
//  phones (390x844, 844x390): swipe cards (scroll-snap) with dots; each picture whole (object-fit contain, inside its card
//   and the screen), the product name under it, its "saved as" line 44 px or more;
//  tablet / computer (1024x768, 1440x900): 3 equal columns inside the screen, no sideways overflow;
//  all: a progress bar on each picture while it is made, the close button on screen, no prices, no "Keep this".
//  Compare keeps all: the 3 pictures become V2, V3, V4 in order, each labelled with its product, the last one selected
//   (versions row, red ring on its card); all three are in History and in the Compare slider's Before / After pickers.
// AI is answered here (as tests/multi-compare.mjs): pictures stay "running" until released.
//   node tests/compare-results.mjs [port|baseUrl]        SHOTS=<dir>
import { mkdirSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4414';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS ?? '/private/tmp/claude-501/s/350086888454/scratchpad/compare-results/';
mkdirSync(SHOTS, { recursive: true });
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const PICS = ['living-01', 'kitchen-01', 'bedroom-01'].map((r) => `/studio/rooms/${r}/thumb.webp`);

async function fakeAi(ctx, st) {
  const gen = (n, status) => ({ id: `g${n}`, roomId: 'test-room', version: n, status, provider: 'muse', providerUsed: 'muse', fellBack: false, resultUrl: status === 'done' ? `${BASE}${PICS[(n - 1) % PICS.length]}?n=${n}` : null, pastedBack: false, error: null, progress: { done: status === 'done' ? 1 : 0, total: 1, current: '' }, notes: [] });
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith('/providers')) return r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } });
    const id = u.pathname.match(/\/g(\d+)$/);
    if (id) return r.fulfill({ json: { generation: gen(Number(id[1]), st.release ? 'done' : 'running') } });
    return r.fulfill({ json: { generations: (st.keeps ?? []).map((g, j) => ({ ...gen(Number(String(g).slice(1)), 'done'), id: `k${7 + j}`, version: 7 + j })) } });
  });
  await ctx.route(/\/api\/compare(\/|\?|$)/, async (r) => {
    const u = new URL(r.request().url());
    if (u.searchParams.get('action') === 'run') { st.n = (st.n ?? 0) + 1; return r.fulfill({ status: 202, json: { generation: gen(st.n, 'running') } }); }
    // keep (one per picture, in order): the room's next version 7, 8, 9; held until the results were checked
    if (u.searchParams.get('action') === 'keep') { await st.keepGate; (st.keeps ??= []).push(JSON.parse(r.request().postData() || '{}').generationId); const v = 6 + st.keeps.length; return r.fulfill({ json: { ok: true, version: v, generationId: `k${v}` } }); }
    return r.fulfill({ json: { ok: true, id: 'cs_' + '0'.repeat(24) } });
  });
}

for (const [W, H] of [[390, 844], [844, 390], [1024, 768], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 1180, phone = W < 700 || H <= 560;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  let openGate; const st = { keepGate: new Promise((res) => { openGate = res; }) };
  await fakeAi(ctx, st);
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.evaluate(() => localStorage.setItem('eye_ai_on', '1'));
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);
  const ed = '.editor:not(.out)[data-state=object]';
  // veneer: a type with 3 variants (as multi-compare)
  await p.click('[data-testid=cat-veneer]'); await p.waitForSelector(`${ed} .grid .tile`);
  if (await p.locator(`${ed} [data-testid=step-brand].now`).count()) { await p.locator(`${ed} .grid [data-testid^=brand-]`).first().click(); await p.waitForTimeout(500); }
  const types = await p.locator(`${ed} .grid .tile`).count();
  for (let t = 0; t < types; t++) {
    if (t) { await p.click(`${ed} [data-testid=step-type]`); await p.waitForTimeout(300); }
    await p.locator(`${ed} .grid .tile`).nth(t).click(); await p.waitForTimeout(600);
    if (await p.locator(`${ed} [data-testid=step-variant].now`).count() && await p.locator(`${ed} .grid [data-testid^=variant-]`).count() >= 3) break;
  }
  await p.click(`${ed} [data-testid=compare-toggle]`);
  for (let i = 0; i < 3; i++) { await p.locator(`${ed} .grid [data-testid^=variant-]`).nth(i).click(); await p.waitForTimeout(150); }
  await p.click(`${ed} [data-testid=compare-done]`); await p.waitForTimeout(500);
  if (await p.locator(`${ed} [data-testid=panel-close]`).count()) { await p.click(`${ed} [data-testid=panel-close]`); await p.waitForTimeout(500); }
  await p.click('[data-testid=generate]');
  await p.waitForSelector('[data-testid=compare-results]', { timeout: 5000 });
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=running]').length === 3, null, { timeout: 15000 }).catch(() => problems.push(`${tag}: the 3 pictures never ran`));
  await p.waitForTimeout(400);

  // while loading: a progress bar on each picture (phones: on the card in view), close on screen
  const load = await p.evaluate(([W, H]) => {
    const inView = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const bars = [1, 2, 3].map((i) => { const e = document.querySelector(`[data-testid=compare-progress-${i}]`); return !!e && inView(e) && getComputedStyle(e).display !== 'none'; });
    const c = document.querySelector('[data-testid=compare-results-close]').getBoundingClientRect();
    return { bars, close: c.x >= 0 && c.right <= W && c.y >= 0 && c.bottom <= H && c.width >= 44 && c.height >= 44 };
  }, [W, H]);
  check(load.bars.every(Boolean), `${tag}: progress bars while loading ${load.bars}`);
  check(load.close, `${tag}: close not on screen (or under 44 px) while loading`);
  await p.screenshot({ path: `${SHOTS}${tag}-1-loading.png` });

  st.release = true;
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=compare-results] [data-status=done]').length === 3, null, { timeout: 30000 }).catch(() => problems.push(`${tag}: not all 3 pictures done`));
  await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=compare-img]')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 }).catch(() => problems.push(`${tag}: pictures did not load`));
  await p.waitForTimeout(500);
  const txt = await p.textContent('[data-testid=compare-results]');
  check(!/₹|Rs\.?\s?\d/.test(txt) && !(await p.locator('[data-testid=compare-price]').count()), `${tag}: a price shows on the compare cards`);

  /** one card: picture whole and inside the card + screen, contain, name under it, its "saved as" line 44 px+ on screen */
  const card = (i) => p.evaluate(([i, W, H]) => {
    const c = document.querySelector(`[data-testid=compare-shot-${i}]`), img = c.querySelector('[data-testid=compare-img]'), pic = c.querySelector('.cs-pic');
    const lab = c.querySelector('[data-testid=compare-label]'), k = c.querySelector(`[data-testid=compare-saved-${i}]`);
    const R = (e) => e.getBoundingClientRect();
    const ri = R(img), rp = R(pic), rl = R(lab), rk = R(k), rc = R(c);
    // the drawn picture inside the img box (contain): natural aspect fitted
    const ar = img.naturalWidth / img.naturalHeight, boxAr = ri.width / ri.height;
    const dw = ar > boxAr ? ri.width : ri.height * ar, dh = ar > boxAr ? ri.width / ar : ri.height;
    return { fit: getComputedStyle(img).objectFit, inPic: ri.x >= rp.x - 1 && ri.right <= rp.right + 1 && ri.y >= rp.y - 1 && ri.bottom <= rp.bottom + 1,
      onScreen: rp.x >= -1 && rp.right <= W + 1 && rp.y >= -1 && rp.bottom <= H + 1, drawn: dw > 40 && dh > 40,
      under: rl.y >= rp.bottom - 1 || (rl.x >= rp.right - 1), name: lab.textContent, keep: { w: rk.width, h: rk.height, on: rk.x >= 0 && rk.right <= W + 1 && rk.bottom <= H + 1 && rk.y >= 0 },
      card: { x: rc.x, y: rc.y, w: rc.width, r: rc.right, b: rc.bottom } };
  }, [i, W, H]);

  if (phone) {
    const row = await p.$eval('[data-testid=compare-row]', (r) => ({ snap: getComputedStyle(r).scrollSnapType, over: getComputedStyle(r).overflowX, align: getComputedStyle(r.children[0]).scrollSnapAlign }));
    check(row.snap.includes('x') && row.snap.includes('mandatory') && /auto|scroll/.test(row.over) && row.align.includes('center'), `${tag}: row is not scroll-snap cards (${JSON.stringify(row)})`);
    const dots = await p.$$eval('[data-testid^=compare-dot-]', (e) => e.filter((x) => x.offsetParent).map((x) => { const r = x.getBoundingClientRect(); return [r.width, r.height, r.bottom]; }));
    check(dots.length === 3 && dots.every((d) => d[0] >= 44 && d[1] >= 44 && d[2] <= H + 1), `${tag}: dots ${JSON.stringify(dots)}`);
    for (const i of [1, 2, 3]) {
      await p.click(`[data-testid=compare-dot-${i}]`); await p.waitForTimeout(700);
      const on = await p.getAttribute(`[data-testid=compare-dot-${i}]`, 'aria-selected');
      check(on === 'true', `${tag}: dot ${i} not on after going to card ${i}`);
      const c = await card(i);
      check(c.fit === 'contain' && c.inPic && c.drawn, `${tag}: card ${i} picture not whole (${c.fit}, inPic ${c.inPic})`);
      check(c.onScreen, `${tag}: card ${i} picture off screen ${JSON.stringify(c.card)}`);
      check(c.under && c.name.includes('›'), `${tag}: card ${i} name not under the picture ("${c.name}")`);
      check(c.keep.h >= 44 && c.keep.w >= 44 && c.keep.on, `${tag}: card ${i} saved line ${Math.round(c.keep.w)}x${Math.round(c.keep.h)} or off screen`);
      check(c.card.w < W - 10, `${tag}: card ${i} fills the whole width (the next card should peek)`);
      if (i === 1) await p.screenshot({ path: `${SHOTS}${tag}-2-results.png` });
    }
  } else {
    const cs = await Promise.all([1, 2, 3].map(card));
    const w0 = cs[0].card.w;
    check(cs.every((c) => Math.abs(c.card.w - w0) < 1.5 && Math.abs(c.card.y - cs[0].card.y) < 1.5), `${tag}: the 3 columns are not equal (${cs.map((c) => Math.round(c.card.w))})`);
    check(cs.every((c) => c.card.x >= 0 && c.card.r <= W + 1 && c.card.b <= H + 1), `${tag}: a column is outside the screen ${JSON.stringify(cs.map((c) => c.card))}`);
    check(cs.every((c) => c.fit === 'contain' && c.inPic && c.onScreen && c.drawn), `${tag}: a picture is not whole`);
    check(cs.every((c) => c.under && c.name.includes('›')), `${tag}: a name is not under its picture`);
    check(cs.every((c) => c.keep.h >= 44 && c.keep.on), `${tag}: a saved line is small or off screen`);
    const ov = await p.evaluate(() => { const r = document.querySelector('[data-testid=compare-row]'), s = document.querySelector('[data-testid=compare-results]'); return { row: r.scrollWidth - r.clientWidth, rowY: r.scrollHeight - r.clientHeight, page: document.documentElement.scrollWidth - innerWidth, box: s.scrollWidth - s.clientWidth }; });
    check(ov.row <= 1 && ov.page <= 1 && ov.box <= 1, `${tag}: sideways overflow ${JSON.stringify(ov)}`);
    check(ov.rowY <= 1, `${tag}: the columns do not fit down the screen (${ov.rowY} px more)`);
    check(cs[0].card.w >= W * 0.2, `${tag}: columns are very small (${Math.round(cs[0].card.w)} px)`);
    await p.screenshot({ path: `${SHOTS}${tag}-2-results.png` });
  }
  const closeOk = await p.$eval('[data-testid=compare-results-close]', (e, [W, H]) => { const c = e.getBoundingClientRect(); return c.x >= 0 && c.right <= W && c.y >= 0 && c.bottom <= H; }, [W, H]);
  check(closeOk, `${tag}: close not on screen with the pictures`);

  check(!(await p.locator('[data-testid^=compare-keep-]').count()), `${tag}: a Keep this button is still shown`);
  const labels = await p.$$eval('[data-testid=compare-label]', (e) => e.map((x) => x.textContent));

  // compare keeps all: released, each picture is saved in turn -> V2, V3, V4; the last one selected
  openGate();
  await p.waitForFunction(() => document.querySelectorAll('[data-testid^=compare-saved-].on').length === 3, null, { timeout: 8000 }).catch(() => problems.push(`${tag}: the cards never said "Saved as"`));
  const sv = await p.evaluate(() => ({ saved: [1, 2, 3].map((i) => document.querySelector(`[data-testid=compare-saved-${i}]`)?.textContent), sel: [...document.querySelectorAll('[data-testid^=compare-shot-][data-selected=true]')].map((e) => e.dataset.testid),
    ring: getComputedStyle(document.querySelector('[data-testid=compare-shot-3] .cs-pic')).boxShadow }));
  check(sv.saved.map((t) => (t.match(/V(\d+)/) ?? [])[1]).join() === '2,3,4', `${tag}: cards say ${sv.saved}`);
  check(sv.sel.join() === 'compare-shot-3' && sv.ring && sv.ring !== 'none', `${tag}: the last picture is not marked selected (${sv.sel}, ${sv.ring})`);
  await p.screenshot({ path: `${SHOTS}${tag}-3-saved.png` });
  await p.waitForSelector('[data-testid=compare-results]', { state: 'detached', timeout: 5000 }).catch(() => problems.push(`${tag}: results did not close after saving`));
  await p.waitForTimeout(500);
  const vs = await p.evaluate(() => { const s = window.__agneya.store.getState(), l = s.versions[s.roomId]; return { n: l.length, labels: l.slice(1).map((v) => v.label), ai: l.slice(1).map((v) => v.ai), cur: s.verCur[s.roomId], view: s.viewAi?.version }; });
  check(vs.n === 4 && vs.ai.join() === 'ai7,ai8,ai9', `${tag}: versions ${vs.n} ${vs.ai}`);
  check(vs.labels.join('|') === labels.join('|'), `${tag}: version labels ${vs.labels} (want ${labels})`);
  check(vs.cur === 3 && vs.view === 9, `${tag}: V4 is not the selected version (cur ${vs.cur}, on show ${vs.view})`);
  for (const v of [2, 3, 4]) check(await p.locator(`[data-testid=ver-${v}]`).count() === 1, `${tag}: no V${v} button`);
  check(/\bon\b/.test(await p.getAttribute('[data-testid=ver-4]', 'class') ?? ''), `${tag}: V4 not highlighted in the versions row`);
  check(st.keeps?.length === 3, `${tag}: ${st.keeps?.length} keep calls (want 3)`);
  await p.screenshot({ path: `${SHOTS}${tag}-4-versions.png` });

  // History: the 3 pictures are versions like any other
  await p.click('[data-testid=history-open]'); await p.waitForSelector('[data-testid=history-list]');
  const hist = await p.$$eval('[data-testid=history-list] > [data-testid^=history-]', (e) => e.map((x) => ({ k: x.dataset.testid.slice(8), t: x.innerText })));
  for (const [j, k] of ['v1', 'v2', 'v3'].entries()) {
    const row = hist.find((h) => h.k === k);
    const tail = labels[j].split(' › ').pop();
    check(row && row.t.includes(tail), `${tag}: History row ${k} missing or without "${tail}" (${row?.t?.replace(/\s+/g, ' ')})`);
  }
  await p.screenshot({ path: `${SHOTS}${tag}-5-history.png` });
  await p.click('[data-testid=history-close]'); await p.waitForTimeout(500);

  // the Compare slider: V2, V3, V4 in the Before / After pickers
  const cmpBtn = p.locator('[data-testid=tool-compare]:visible, [data-testid=design-compare]:visible').first();
  if (!(await cmpBtn.count())) problems.push(`${tag}: no Compare button`); else {
    await cmpBtn.click(); await p.waitForSelector('[data-testid=compare-ui]'); await p.waitForTimeout(500);
    for (const side of ['b', 'a']) {
      await p.click(`[data-testid=cmp-${side}]`); await p.waitForSelector('[data-testid=cmp-menu]');
      const opts = await p.$$eval('[data-testid=cmp-menu] [data-testid^=cmp-opt-]', (e) => e.map((x) => x.textContent));
      check([2, 3, 4].every((v) => opts.some((o) => new RegExp(`^V${v}(?!\\d)`).test(o))), `${tag}: ${side === 'b' ? 'Before' : 'After'} picker lacks V2-V4 (${opts})`);
      if (side === 'b') await p.screenshot({ path: `${SHOTS}${tag}-6-slider-menu.png` });
      await p.keyboard.press('Escape').catch(() => {}); await p.waitForTimeout(200);
      if (await p.locator('[data-testid=cmp-menu]').count()) await p.mouse.click(5, 5);
      await p.waitForTimeout(200);
    }
  }
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL compare-results:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('compare-results: all passed (phones: snap cards + dots, whole pictures, name under; computers: 3 equal columns on screen; progress, close; 3 pictures -> V2, V3, V4 labelled, last selected, in History and the Compare pickers)');
