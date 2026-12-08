// Studio visuals on the room screen (uploaded photo, room "Other" = every category), at 390x844, 844x390, 768x1024, 1440x900:
//  - every dock category has its own icon (no two share the same svg path; known ids use their own icon)
//  - no dock label overflows or is clamped, and the count badge never covers the label
//  - the room photo shows whole: its box fits inside the stage at the photo's own aspect ratio (not cropped)
//  - the design chips (phones) / design list (bigger screens) name the product, never the zone label ("All Laminate")
//   node tests/studio-visuals.mjs [port|baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';

const arg = process.argv[2] ?? '4300';
const BASE = /^\d+$/.test(arg) ? `http://127.0.0.1:${arg}` : arg;
const FIX = new URL('./fixtures/', import.meta.url).pathname;
const KNOWN = ['veneer', 'laminate', 'wall', 'floor', 'door', 'lighting', 'bed', 'chairs', 'bathroom'];
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); return ok; };
const hit = (a, b) => a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const b = await chromium.launch();
for (const [W, H] of [[390, 844], [844, 390], [768, 1024], [1440, 900]]) {
  const tag = `${W}x${H}`, touch = W < 900;
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: W, height: H }, hasTouch: touch, isMobile: touch });
  await stubLeads(ctx);
  await ctx.route(/\/api\/generate(\/|\?|$)/, (r) => new URL(r.request().url()).pathname.endsWith('/providers')
    ? r.fulfill({ json: { providers: [{ id: 'muse', name: 'Meta Muse', default: true }], on: true } })
    : r.fulfill({ json: { generations: [] } }));
  const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(`${tag}: ${e.message}`));
  await p.goto(BASE + '/'); await details(p);
  await p.waitForSelector('[data-testid=custom-card]');
  await p.setInputFiles('[data-testid=file-photo]', FIX + 'phone-photo.jpg');
  await p.waitForSelector('[data-testid=names-continue]');
  await p.click('[data-testid=name-0-other]'); await p.keyboard.type('Studio flat');
  await p.click('[data-testid=names-continue]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 30000 }); await p.waitForTimeout(800);

  // 1. icons
  const icons = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => ({ id: x.dataset.testid.slice(4), d: x.querySelector('.ic svg path')?.getAttribute('d') ?? '', icon: x.querySelector('.ic svg')?.dataset.icon })));
  check(icons.length >= 5, `${tag}: only ${icons.length} categories in the dock`);
  const seen = new Map();
  for (const i of icons) {
    check(i.d, `${tag}: ${i.id} has no icon`);
    if (seen.has(i.d)) problems.push(`${tag}: ${i.id} shares its icon with ${seen.get(i.d)}`);
    seen.set(i.d, i.id);
    if (KNOWN.includes(i.id)) check(i.icon === i.id, `${tag}: ${i.id} does not use its own icon (${i.icon})`);
  }

  // a choice in every category: the dock shows count badges and the strip shows chips
  const made = await p.evaluate(async (ids) => {
    const ds = await fetch('/studio/catalogue/dataset.json').then((r) => r.json());
    const st = window.__agneya.store.getState();
    let n = 0;
    for (const id of ids) {
      const c = ds.categories.find((x) => x.id === id);
      const t = [...(c?.types ?? []), ...(c?.groups ?? []).flatMap((g) => g.types ?? [])].find((x) => x.variants?.length);
      if (!t) continue;
      const oid = `area-${++n}`;
      window.__agneya.store.getState().addDrawn({ id: oid, label: `All ${c.name}`, cat: id, whole: true });
      window.__agneya.store.getState().setChoice(oid, { type: t.id, variant: t.variants[t.variants.length - 1].id }, `${oid}:test`);
    }
    void st;
    return n;
  }, icons.map((i) => i.id));
  check(made > 0, `${tag}: could not make a choice`);
  await p.waitForTimeout(400);
  // close the editor the last choice opened, back to the room screen
  for (let i = 0; i < 3 && await p.locator('.editor:not(.out)').count(); i++) { await p.click('[data-testid=panel-close]').catch(() => {}); await p.waitForTimeout(400); }
  check(!(await p.locator('.editor:not(.out)').count()), `${tag}: the editor did not close`);
  await p.waitForTimeout(400);

  // 2. labels: fit, not clamped, not under the badge
  const labels = await p.$$eval('[data-testid=dock] [data-testid^=cat-]', (e) => e.map((x) => {
    const nm = x.querySelector('.nm'), bd = x.querySelector(':scope > b');
    const r = (el) => { if (!el) return null; const q = el.getBoundingClientRect(); return { x: q.x, y: q.y, width: q.width, height: q.height }; };
    // the text's own box (the span can be wider than its text)
    let text = null;
    if (nm) { const rg = document.createRange(); rg.selectNodeContents(nm); const rs = [...rg.getClientRects()]; if (rs.length) { const x0 = Math.min(...rs.map((q) => q.left)), y0 = Math.min(...rs.map((q) => q.top)); text = { x: x0, y: y0, width: Math.max(...rs.map((q) => q.right)) - x0, height: Math.max(...rs.map((q) => q.bottom)) - y0 }; } }
    return { id: x.dataset.testid.slice(4), sw: nm?.scrollWidth, cw: nm?.clientWidth, sh: nm?.scrollHeight, ch: nm?.clientHeight, bsw: x.scrollWidth, bcw: x.clientWidth, text, badge: r(bd), btn: r(x) };
  }));
  let badges = 0;
  for (const l of labels) {
    check(l.sw != null && l.sw <= l.cw, `${tag}: ${l.id} label overflows sideways (${l.sw} > ${l.cw})`);
    check(l.sh != null && l.sh <= l.ch + 1, `${tag}: ${l.id} label is cut (${l.sh} > ${l.ch})`);
    check(l.bsw <= l.bcw + 1, `${tag}: ${l.id} button content overflows (${l.bsw} > ${l.bcw})`);
    check(l.text && l.text.x >= l.btn.x - 1 && l.text.x + l.text.width <= l.btn.x + l.btn.width + 1, `${tag}: ${l.id} label sticks out of its button`);
    if (l.badge) { badges++; check(!hit(l.badge, l.text), `${tag}: ${l.id} badge covers the label (${JSON.stringify(l.badge)} vs ${JSON.stringify(l.text)})`); }
  }
  check(badges > 0, `${tag}: no count badges showed`);

  // 3. the whole photo shows, at its own shape
  const ph = await p.evaluate(() => {
    const st = document.querySelector('[data-testid=stage]').getBoundingClientRect();
    const fr = document.querySelector('.stage .frame').getBoundingClientRect();
    const cv = document.querySelector('[data-testid=composite]');
    const world = cv.parentElement.getBoundingClientRect();
    return { st: { x: st.x, y: st.y, w: st.width, h: st.height }, fr: { x: fr.x, y: fr.y, w: fr.width, h: fr.height }, wd: { x: world.x, y: world.y, w: world.width, h: world.height }, nat: cv.width / cv.height };
  });
  check(ph.fr.x >= ph.st.x - 1 && ph.fr.y >= ph.st.y - 1 && ph.fr.x + ph.fr.w <= ph.st.x + ph.st.w + 1 && ph.fr.y + ph.fr.h <= ph.st.y + ph.st.h + 1, `${tag}: photo box sticks out of the stage ${JSON.stringify(ph)}`);
  check(Math.abs(ph.fr.w / ph.fr.h - ph.nat) / ph.nat < 0.02, `${tag}: photo box ${Math.round(ph.fr.w)}x${Math.round(ph.fr.h)} is not the photo's shape (${ph.nat.toFixed(3)})`);
  // the drawn picture (world) is no bigger than its frame: nothing is cut off
  check(ph.wd.w <= ph.fr.w + 2 && ph.wd.h <= ph.fr.h + 2, `${tag}: the photo is cropped (picture ${Math.round(ph.wd.w)}x${Math.round(ph.wd.h)} in a ${Math.round(ph.fr.w)}x${Math.round(ph.fr.h)} frame)`);

  // 4. product names in the chips / the design list
  const chipVisible = await p.locator('[data-testid=design-strip] .row').isVisible();
  if (chipVisible) {
    const chips = await p.$$eval('[data-testid^=chip-]', (e) => e.map((x) => ({ t: x.textContent.trim(), sw: x.querySelector('.cn')?.scrollWidth, cw: x.querySelector('.cn')?.clientWidth })));
    check(chips.length === made, `${tag}: ${chips.length} chips for ${made} choices`);
    for (const c of chips) {
      check(!/^All /.test(c.t), `${tag}: chip shows the zone label "${c.t}"`);
      check(c.t.includes(' · '), `${tag}: chip "${c.t}" does not name type and variant`);
      check(c.sw <= c.cw, `${tag}: chip "${c.t}" overflows`);
    }
  } else {
    const rows = await p.$$eval('[data-testid=design-list] .lr .t b', (e) => e.map((x) => x.textContent.trim()));
    check(rows.length === made, `${tag}: ${rows.length} design rows for ${made} choices`);
    for (const t of rows) check(!/^All /.test(t), `${tag}: design list shows the zone label "${t}"`);
  }
  await p.screenshot({ path: `/private/tmp/claude-501/s/350086888454/scratchpad/visuals-${W}x${H}.png` });
  await ctx.close();
}
await b.close();
if (problems.length) { console.log('FAIL studio-visuals:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('studio-visuals: all passed (distinct dock icons, labels fit and clear of badges, whole photo at its shape, product names in chips; 4 sizes)');
