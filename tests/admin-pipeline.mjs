// Admin > Room pipeline (read only): log in, open the tab, click a node, Preview prompt and Test run for one demo area /
// theme / budget. The prompt must be Meet's restyle prompt (db/restyle.mjs) and the reference pictures listed; no request
// may reach /api/generate (no model call).
// Usage: node tests/admin-pipeline.mjs [baseUrl] [password]   (default http://127.0.0.1:4302, ADMIN_PASSWORD env)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { restylePrompt, THEMES } from '../web/db/restyle.mjs';

const BASE = process.argv[2] ?? 'http://127.0.0.1:4302';
const PASSWORD = process.argv[3] ?? process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };

const browser = await chromium.launch();
const p = await (await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
const generateCalls = [];
p.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/generate')) generateCalls.push(r.url()); });
p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));

await p.goto(BASE + '/admin');
await p.fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.click('[data-testid=tab-room-pipeline]');
await p.waitForSelector('[data-testid=rp-canvas]');
check(await p.locator('[data-testid^=rp-node-]').count() === 9, 'expected 9 pipeline nodes');
check((await p.textContent('[data-testid=rp-note]')).includes('Editing nodes comes later, after Meet agrees'), 'note missing');

// a node opens its side panel with the real text
await p.click('[data-testid=rp-node-theme]');
const side = await p.textContent('[data-testid=rp-side]');
check(side.includes(THEMES[0].look), 'theme node does not show the THEMES text');
await p.click('[data-testid=rp-node-model]');
check((await p.textContent('[data-testid=rp-settings]')).includes('muse'), 'model node has no muse setting');

// preview: Living room, Modern, High budget, with catalogue products
await p.selectOption('[data-testid=rp-room]', 'living-01');
await p.selectOption('[data-testid=rp-theme]', 'modern');
await p.selectOption('[data-testid=rp-budget]', 'luxury');
await p.click('[data-testid=rp-preview]');
await p.waitForSelector('[data-testid=rp-prompt]');
const prompt = await p.textContent('[data-testid=rp-prompt]');
const head = restylePrompt({ roomType: 'living_room', theme: THEMES.find((t) => t.id === 'modern'), budget: 'luxury' }).split('\n').slice(0, 4).join('\n');
check(prompt.startsWith(head), 'prompt does not start with his restyle prompt');
check(prompt.includes('THIS IS AN IN-PLACE REPLACEMENT') && prompt.includes('CATALOGUE PRODUCTS'), 'prompt misses restyle blocks');
const refs = await p.locator('[data-testid=rp-ref] img').count();
check(refs > 0, 'no reference pictures listed');
const broken = await p.$$eval('[data-testid=rp-ref] img', (els) => els.filter((e) => e.complete && e.naturalWidth === 0).map((e) => e.src));
check(!broken.length, `broken reference thumbnails: ${broken.join(', ')}`);

// test run: request shown, not sent
await p.click('[data-testid=rp-test]');
await p.waitForSelector('[data-testid=rp-notsent]');
check((await p.textContent('[data-testid=rp-notsent]')).includes('not sent'), 'test run note missing');
check((await p.textContent('[data-testid=rp-request]')).includes('"sent": false'), 'request not marked unsent');

// the endpoint needs the admin session
const anon = await fetch(BASE + '/api/admin/room-pipeline');
check(anon.status === 401, `endpoint without session: ${anon.status}`);
check(generateCalls.length === 0, `requests to /api/generate: ${generateCalls.join(', ')}`);

await browser.close();
console.log(`refs ${refs}, prompt ${prompt.length} chars`);
if (problems.length) { console.log('FAIL\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('PASS admin-pipeline');
