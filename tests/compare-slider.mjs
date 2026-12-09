// Compare slider (the Before / After view of the room screen) on tablets + computers is a centred WINDOW over a dim
// backdrop: title + close at its top, the Before / After bar above the picture, the picture whole (its own aspect, never
// cut) and as big as the screen allows, the hint under it, a drag handle with a >= 44 px hit area. Phones (390x844) keep
// the full-screen slider with the bar above the picture. No AI call (versions are saved quick previews).
//   node tests/compare-slider.mjs [port|baseUrl]     SHOTS=<dir> (default ~/Downloads/test-photos/ui-check/compare)
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
const arg = process.argv[2] ?? '4322';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const SHOTS = process.env.SHOTS ?? `${homedir()}/Downloads/test-photos/ui-check/compare`; mkdirSync(SHOTS, { recursive: true });
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const SIZES = [[768, 1024], [1024, 768], [1280, 800], [1440, 900], [1920, 1080], [390, 844]];
const b = await chromium.launch();
for (const [W, H] of SIZES) {
  const tag = `${W}x${H}`, phone = W < 760, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers') ? r.fulfill({ json: { providers: [], ready: false, on: false } }) : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]'); await p.click('[data-testid=name-0-bedroom]'); await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 });
  await p.evaluate(() => {
    const st = window.__agneya.store, rid = st.getState().roomId;
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { 'area-x': { colour: 'a' } } } })); st.getState().saveVersion('Version 1');
    st.setState((s) => ({ choices: { ...s.choices, [rid]: { 'area-x': { colour: 'b' } } } })); st.getState().saveVersion('Version 2');
  });
  await p.waitForTimeout(400);
  const btn = p.locator('[data-testid=tool-compare]:visible, [data-testid=design-compare]:visible').first();
  if (!check(await btn.count(), `${tag}: no Compare button`)) { await ctx.close(); continue; }
  await btn.click(); await p.waitForSelector('[data-testid=compare-ui]');
  await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=compare-ui] .cmpbox img')].some((i) => i.complete && i.naturalWidth), null, { timeout: 15000 }).catch(() => problems.push(`${tag}: the picture never loaded`));
  await p.waitForTimeout(500);
  const g = await p.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height }; };
    const img = document.querySelector('[data-testid=compare-ui] .cmpbox img');
    const hd = r('[data-testid=compare-ui] .cmpbox .hd');
    const hit = hd && document.elementFromPoint(hd.l + hd.w / 2, hd.t + hd.h / 2);
    return { ui: r('[data-testid=compare-ui]'), win: r('[data-testid=cmp-win]'), winDisplay: getComputedStyle(document.querySelector('[data-testid=cmp-win]')).display,
      title: r('[data-testid=compare-ui] .top .title'), close: r('[data-testid=compare-close]'), bar: r('[data-testid=cmp-bar]'),
      box: r('[data-testid=compare-ui] .cmpbox'), note: r('[data-testid=compare-ui] .cmpnote'), hd,
      range: r('[data-testid=compare-ui] .cmpbox input[type=range]'), hitIsRange: !!hit && hit.matches('.cmpbox input[type=range]'),
      nat: img ? img.naturalWidth / img.naturalHeight : 0, vw: innerWidth, vh: innerHeight };
  });
  await p.screenshot({ path: `${SHOTS}/${tag}.png` });
  const inV = (x) => x && x.l >= -0.5 && x.t >= -0.5 && x.r <= g.vw + 0.5 && x.b <= g.vh + 0.5;
  if (!check(g.bar && g.box && g.close, `${tag}: parts missing ${JSON.stringify(g)}`)) { await ctx.close(); continue; }
  // everywhere: bar above the picture, picture + close in view, the handle easy to grab, the hint under the picture
  check(g.bar.b <= g.box.t + 1, `${tag}: picker bar not above the picture (bar bottom ${g.bar.b}, picture top ${g.box.t})`);
  check(g.box.t - g.bar.b < 24, `${tag}: big gap between bar and picture (${g.box.t - g.bar.b}px)`);
  check(inV(g.box), `${tag}: picture not inside the viewport ${JSON.stringify(g.box)}`);
  check(inV(g.close), `${tag}: close not fully visible ${JSON.stringify(g.close)}`);
  check(g.note && g.note.t >= g.box.b - 1 && inV(g.note), `${tag}: hint not under the picture ${JSON.stringify(g.note)}`);
  check(g.range && g.range.w >= 44 && g.range.h >= 44 && g.hitIsRange, `${tag}: drag hit area < 44px or not on top at the handle ${JSON.stringify(g.range)}`);
  check(g.hd && g.hd.w >= (phone ? 30 : 44) && g.hd.h >= (phone ? 30 : 44), `${tag}: handle knob too small ${JSON.stringify(g.hd)}`);
  if (phone) {
    check(g.winDisplay === 'contents', `${tag}: phone layout changed (window wrapper is ${g.winDisplay}, expected contents)`);
    check(Math.abs(g.ui.w - g.vw) < 2 && Math.abs(g.ui.h - g.vh) < 2, `${tag}: phone compare is no longer full screen ${JSON.stringify(g.ui)}`);
  } else {
    const w = g.win;
    check(w && inV(w), `${tag}: window not inside the viewport ${JSON.stringify(w)}`);
    if (w) {
      check(Math.abs(w.l - (g.vw - w.r)) <= 2, `${tag}: window not centred (left ${w.l.toFixed(1)}, right ${(g.vw - w.r).toFixed(1)})`);
      check(Math.abs(w.t - (g.vh - w.b)) <= 2, `${tag}: window not centred vertically (top ${w.t.toFixed(1)}, bottom ${(g.vh - w.b).toFixed(1)})`);
      check(w.w < g.vw - 20 || w.h < g.vh - 20, `${tag}: window fills the whole screen (no backdrop margin)`);
      for (const [k, x] of [['title', g.title], ['close', g.close]]) check(x && x.l >= w.l && x.r <= w.r && x.t >= w.t && x.b <= g.bar.t + 1 && x.t - w.t < 40, `${tag}: ${k} not inside the window top ${JSON.stringify(x)}`);
      check(g.box.l >= w.l && g.box.r <= w.r && g.box.b <= w.b && g.note.b <= w.b + 0.5, `${tag}: picture or hint spills out of the window`);
      check(Math.abs(g.box.l - w.l - (w.r - g.box.r)) <= 2, `${tag}: picture not centred in the window`);
      // as big as the screen allows: limited by width or by height (within a small margin)
      check(g.vw - g.box.w < 120 || g.vh - g.box.h < 240, `${tag}: picture smaller than the screen allows ${g.box.w.toFixed(0)}x${g.box.h.toFixed(0)}`);
    }
    check(g.nat && Math.abs(g.box.w / g.box.h - g.nat) / g.nat <= 0.01, `${tag}: picture aspect ${(g.box.w / g.box.h).toFixed(3)} != image ${g.nat.toFixed(3)}`);
    check(g.close.w >= 44 && g.close.h >= 44, `${tag}: close smaller than 44px ${JSON.stringify(g.close)}`);
  }
  // dragging still moves the split
  const x0 = await p.evaluate(() => getComputedStyle(document.querySelector('[data-testid=compare-ui] .cmpbox')).getPropertyValue('--x'));
  await p.mouse.move(g.box.l + g.box.w / 2, g.box.t + g.box.h / 2); await p.mouse.down(); await p.mouse.move(g.box.l + g.box.w * 0.8, g.box.t + g.box.h / 2, { steps: 5 }); await p.mouse.up();
  const x1 = await p.evaluate(() => getComputedStyle(document.querySelector('[data-testid=compare-ui] .cmpbox')).getPropertyValue('--x'));
  check(x0 !== x1, `${tag}: dragging did not move the split (${x0} -> ${x1})`);
  console.log(`${tag}: window ${g.win ? `${g.win.w.toFixed(0)}x${g.win.h.toFixed(0)}` : '-'} picture ${g.box.w.toFixed(0)}x${g.box.h.toFixed(0)} (image ${g.nat.toFixed(3)})`);
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL compare-slider:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`compare-slider: all passed (window at 5 tablet/desktop sizes, phone unchanged) · screenshots in ${SHOTS}`);
