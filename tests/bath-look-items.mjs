// Bathroom ready looks use bathroom-safe choices (room.json lookItems): wall tiles, anti-skid floor tiles, plain/false ceiling;
// no panelling, wood or limewash anywhere in the room's choices. Other rooms keep the shared look items.
//   node tests/bath-look-items.mjs [baseUrl]
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { stubLeads, details } from './flow-util.mjs';
// DISABLED: Interior Design Style — themes / ready looks are switched off for visitors (see DISABLED_FEATURES.md). The test is kept; run it with DEMO_ROOMS=1 once the feature is back.
if (process.env.DEMO_ROOMS !== '1') { console.log('SKIP bath-look-items: DISABLED: Interior Design Style (themes / ready looks are switched off for visitors)'); process.exit(0); }
const BASE = process.argv[2] ?? 'http://localhost:4300';
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const WANT = {
  modern: { floor: 'marble/statuario_white', tiles: 'bathroom_tiles_grey_large', ceiling: 'plain-ceiling' },
  royal: { floor: 'marble/calacatta_gold', tiles: 'bathroom_tiles_green_zellige', ceiling: 'false-ceiling' },
  minimal: { floor: 'vitrified-tile/vitrified_tile_light_grey', tiles: 'bathroom_tiles_white_subway', ceiling: 'plain-ceiling' },
  warm: { floor: 'vitrified-tile/oak', tiles: undefined, ceiling: 'plain-ceiling' },
};
const BAD = /panelling|wooden|limewash|texture-paint|wallpaper/i;
const b = await chromium.launch();
const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
await stubLeads(ctx);
const p = await ctx.newPage(); p.on('pageerror', (e) => problems.push(e.message));
await p.goto(BASE + '/'); await details(p);
const open = async (room, look) => {
  await p.evaluate(() => window.__agneya.store.getState().go('rooms')); await p.waitForSelector(`[data-testid=welcome-room-${room}]`);
  await p.click(`[data-testid=welcome-room-${room}]`); await p.waitForSelector(`[data-testid=theme-${look}]`);
  await p.click(`[data-testid=theme-${look}]`); await p.click('[data-testid=open-room]');
  await p.waitForSelector('[data-testid=composite]', { timeout: 20000 }); await p.waitForTimeout(900);
  return p.evaluate((r) => window.__agneya.store.getState().choices[r] ?? {}, room);
};
for (const [look, w] of Object.entries(WANT)) {
  const ch = await open('bathroom-01', look);
  const typeOf = (c, own) => c?.type ?? own;
  check(`${typeOf(ch['floor-1'], 'vitrified-tile')}/${ch['floor-1']?.colour}` === w.floor, `${look}: floor ${JSON.stringify(ch['floor-1'])}`);
  check(['matt', 'honed'].includes(ch['floor-1']?.surface), `${look}: floor finish not anti-skid (${ch['floor-1']?.surface})`);
  check(ch['tiles-1']?.variant === 'wall' && ch['tiles-1']?.colour === w.tiles, `${look}: wall tiles ${JSON.stringify(ch['tiles-1'])}`);
  check(typeOf(ch['ceiling-1'], 'plain-ceiling') === w.ceiling, `${look}: ceiling ${JSON.stringify(ch['ceiling-1'])}`);
  check(!ch['wall-1'], `${look}: painted wall strip changed (${JSON.stringify(ch['wall-1'])})`);
  check(!BAD.test(JSON.stringify(ch)), `${look}: a non-bathroom material in ${JSON.stringify(ch)}`);
  check((await p.getAttribute('[data-testid=look-shot]', 'src').catch(() => ''))?.endsWith(`/looks/${look}.webp`), `${look}: pre-made picture not shown`);
}
// another room keeps the shared items (Royal living room: panelling walls, chesterfield sofa)
const living = await open('living-01', 'royal');
check(JSON.stringify(living).includes('panelling') && JSON.stringify(living).includes('chesterfield'), `living-01 royal changed: ${JSON.stringify(living)}`);
await b.close();
if (problems.length) { console.log('Problems:'); for (const x of problems) console.log('  ✗', x); process.exit(1); }
console.log('bathroom look items: all passed');
