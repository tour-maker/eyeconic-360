// A saved session restored after a reload shows today's colour names and the chosen variant's own picture: colour ids
// never change, names do ("grey_linen" was "Grey linen", now "Grey" in the sofa variants). The sofa tile in "Choose what
// to change" and the "Your designs" list must read "Grey", and a variant whose picture is another colour (Chesterfield)
// shows its own picture with a colour chip, never another variant's picture of that colour.
//   node tests/restore-colours.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details, openRoom } from './flow-util.mjs';
// DISABLED: Demo Room — demo rooms are switched off for visitors; the start goes straight to uploading a photo (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP restore-colours: DISABLED: Demo Room (demo rooms are switched off for visitors; the start goes straight to uploading a photo)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://127.0.0.1:4351';
const problems = [], check = (ok, m) => { if (!ok) problems.push(m); };
const ds = await (await fetch(BASE + '/studio/catalogue/dataset.json')).json();
const sofa = ds.categories.flatMap((c) => c.types).find((t) => t.id === 'sofa');
const b = await chromium.launch();
for (const variant of ['chesterfield', '2-seater', '3-seater']) {
  const v = sofa.variants.find((x) => x.id === variant);
  const own = v.palette.find((c) => c.id === 'grey_linen');
  if (!own) { console.log(`skip ${variant}: no grey_linen`); continue; }
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  await stubLeads(ctx, [], { staff: false });
  const p = await ctx.newPage(); const s = (ms) => p.waitForTimeout(ms);
  p.on('pageerror', (e) => problems.push(e.message));
  await p.goto(BASE + '/'); await details(p); await p.click('[data-testid=how-demo]'); await openRoom(p, 'living-01'); await s(600);
  await p.evaluate((c) => window.__agneya.store.setState((x) => ({ choices: { ...x.choices, 'living-01': { ...x.choices['living-01'], 'sofa-1': c } } })), { variant, surface: 'linen', colour: 'grey_linen' });
  await s(900);   // session.ts keeps it (400 ms debounce)
  await p.reload(); await p.waitForSelector('[data-testid=composite]'); await s(800);
  const restored = await p.evaluate(() => window.__agneya.store.getState().choices['living-01']?.['sofa-1']);
  check(restored?.colour === 'grey_linen', `${variant}: session not restored (${JSON.stringify(restored)})`);
  const list = await p.textContent('[data-testid=design-list]');
  check(list.includes(`${v.name} · Linen · ${own.name}`) && !/Grey linen/.test(list), `${variant}: design list "${list.match(/Furniture[^]*?(?=Floor|Wall|Curtains|Ceiling|$)/)?.[0]}"`);
  await p.click('[data-testid=cat-furniture]'); await p.waitForSelector('[data-testid=choose-sofa-1]');
  const tile = await p.textContent('[data-testid=choose-sofa-1] .nm em');
  check(tile.includes(own.name) && !/Grey linen/.test(tile), `${variant}: tile "${tile}"`);
  const img = await p.getAttribute('[data-testid=choose-sofa-1] img', 'src');
  const good = own.preview && !own.previewPlaceholder;
  if (good) check(img.includes(own.preview.split('?')[0]), `${variant}: tile picture ${img}, want the colour's own ${own.preview}`);
  else {
    check(img.includes(`/sofa/${variant}`) || img.includes(`/sofa/${variant}.`), `${variant}: tile picture ${img} is not the ${variant} picture`);
    check(await p.locator('[data-testid=chip-colour-sofa-1]').count() === 1, `${variant}: no colour chip on the tile`);
    check(await p.locator('[data-testid=design-list] .cpic .cchip').count() >= 1, `${variant}: no colour chip in Your designs`);
  }
  console.log(`${variant}: tile "${tile}" ${img}`);
  await ctx.close();
}
await b.close();
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'restore-colours: PASS');
process.exit(problems.length ? 1 : 0);
