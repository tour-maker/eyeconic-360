// Admin > Room pipeline (read only node graph): log in, open the tab, pick an example (demo area / theme / budget),
// check every node is on the canvas (one per catalogue product, with its picture), the Final prompt is Meet's restyle
// prompt with coloured spans that match his THEMES / BUDGETS text, a node's side panel names its source, and Test run
// shows the request without sending it. No request may reach /api/generate (no model call).
// Usage: node tests/admin-pipeline.mjs [baseUrl] [password] [shotsDir]   (default http://127.0.0.1:4302, ADMIN_PASSWORD env)
import { chromium } from '../web/node_modules/playwright/index.mjs';
import { restylePrompt, THEMES, BUDGETS } from '../web/db/restyle.mjs';
import { designStyleDisabled } from './flow-util.mjs';
// DISABLED: Interior Design Style: the product nodes come from the theme's ready products, which are archived with the
// showroom catalogue. THEMES_ON=1 runs it. The Room pipeline tab itself still opens (checked live).
if (!process.env.THEMES_ON) designStyleDisabled('admin-pipeline');

const BASE = process.argv[2] ?? 'http://127.0.0.1:4302';
const PASSWORD = process.argv[3] ?? process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const SHOTS = process.argv[4] ?? process.env.SHOTS ?? null;
const problems = [];
const check = (ok, msg) => { if (!ok) problems.push(msg); };
const NODES = ['theme', 'budget', 'roomtype', 'photo', 'edit', 'builder', 'prompt', 'model', 'check', 'retry', 'cache', 'output'];

const browser = await chromium.launch();
const p = await (await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
const generateCalls = [];
p.on('request', (r) => { if (new URL(r.url()).pathname.startsWith('/api/generate')) generateCalls.push(r.url()); });
p.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

await p.goto(BASE + '/admin?view=canvas');
await (await p.click('[data-testid=use-password]', { timeout: 4000 }).catch(() => {}), p).fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.click('[data-testid=tab-room-pipeline]');
await p.waitForSelector('[data-testid=rp-bar]');
check((await p.textContent('[data-testid=rp-note]')).includes('Editing nodes comes later, after Meet agrees'), 'note missing');

// example: Living room, Modern, High budget, with catalogue products
await p.selectOption('[data-testid=rp-room]', 'living-01');
await p.selectOption('[data-testid=rp-theme]', 'modern');
await p.selectOption('[data-testid=rp-budget]', 'luxury');
await p.waitForSelector('[data-testid=rp-canvas] [data-testid=rp-node-output]');
await p.waitForFunction(() => document.querySelector('.rp-busy')?.textContent?.includes('products'));
await p.waitForTimeout(700);
for (const id of NODES) check(await p.locator(`[data-testid=rp-node-${id}]`).count() === 1, `node ${id} missing`);
check(await p.locator('.react-flow__edge').count() >= NODES.length - 1, 'nodes are not connected');
check(await p.locator('.react-flow__controls-fitview').count() === 1, 'no fit-to-screen control');
const products = await p.locator('[data-testid^=rp-node-product-]').count();
check(products > 0, 'no product nodes');
const pics = await p.locator('[data-testid=rp-product-img]').count();
check(pics === products, `product nodes with a picture: ${pics} of ${products}`);
const broken = await p.$$eval('[data-testid=rp-product-img]', (els) => els.filter((e) => e.complete && e.naturalWidth === 0).map((e) => e.src));
check(!broken.length, `broken product pictures: ${broken.join(', ')}`);
// the theme node carries the real THEMES text for this example
const modern = THEMES.find((t) => t.id === 'modern');
check((await p.textContent('[data-testid=rp-node-theme]')).includes(modern.look.slice(0, 40)), 'theme node does not show the THEMES text');
await shot('graph-1440');

// a product node: side panel with its source
await p.click('[data-testid=rp-node-product-0]');
await p.waitForSelector('[data-testid=rp-side]');
check((await p.textContent('[data-testid=rp-source]')).includes('resolveSelections'), 'product source missing');
await p.click('[data-testid=rp-node-model]');
check((await p.textContent('[data-testid=rp-source]')).includes('db/providers/index.mjs'), 'model source missing');
check((await p.textContent('[data-testid=rp-settings]')).includes('muse'), 'model node has no muse setting');

// final prompt: his exact restyle prompt, coloured by node
await p.click('[data-testid=rp-node-prompt]');
await p.waitForSelector('[data-testid=rp-prompt]');
const prompt = await p.textContent('[data-testid=rp-prompt]');
const head = restylePrompt({ roomType: 'living_room', theme: modern, budget: 'luxury' }).split('\n').slice(0, 4).join('\n');
check(prompt.startsWith(head), 'prompt does not start with his restyle prompt');
check(prompt.includes('THIS IS AN IN-PLACE REPLACEMENT') && prompt.includes('CATALOGUE PRODUCTS'), 'prompt misses restyle blocks');
const spans = await p.$$eval('[data-testid=rp-span]', (els) => els.map((e) => ({ node: e.dataset.node, text: e.textContent })));
const spanOf = (node) => spans.filter((s) => s.node === node).map((s) => s.text);
check(spanOf('theme').includes(modern.look), 'theme look not highlighted');
check(spanOf('budget').includes(BUDGETS.luxury), 'budget text not highlighted');
check(spanOf('builder').some((t) => t.startsWith('KEEP THE ARCHITECTURE')), 'architecture rules not highlighted');
check(new Set(spans.filter((s) => s.node.startsWith('product-')).map((s) => s.node)).size === products, 'not one highlighted line per product');
check((await p.textContent('[data-testid=rp-source]')).includes('db/generate.mjs'), 'prompt source missing');
const refs = await p.locator('[data-testid=rp-ref] img').count();
check(refs > 0, 'no reference pictures listed');
await shot('prompt-1440');

// test run: request shown, not sent
await p.click('[data-testid=rp-test]');
await p.waitForSelector('[data-testid=rp-notsent]');
check((await p.textContent('[data-testid=rp-notsent]')).includes('not sent'), 'test run note missing');
check((await p.textContent('[data-testid=rp-request]')).includes('"sent": false'), 'request not marked unsent');
await shot('testrun-1440');

// changes only (no theme): his buildPrompt, one highlighted edit line per product
await p.click('[data-testid=rp-side] [aria-label=Close]');
await p.selectOption('[data-testid=rp-theme]', '');
await p.waitForFunction(() => !document.querySelector('.rp-busy')?.textContent?.includes('Building'));
await p.waitForTimeout(500);
await p.click('[data-testid=rp-node-prompt]');
await p.waitForSelector('[data-testid=rp-prompt]');
check((await p.textContent('[data-testid=rp-prompt]')).startsWith('You are a precise photo retoucher'), 'changes-only prompt is not buildPrompt');
check(await p.locator('[data-testid=rp-span][data-node^=product-]').count() > 0, 'changes-only prompt has no product spans');
await p.click('[data-testid=rp-side] [aria-label=Close]');
await p.selectOption('[data-testid=rp-theme]', 'modern');
await p.waitForFunction(() => !document.querySelector('.rp-busy')?.textContent?.includes('Building'));

if (SHOTS) {
  for (const [name, w, h] of [['graph-1920', 1920, 1080], ['graph-ipad', 1024, 1366]]) {
    await p.setViewportSize({ width: w, height: h });
    if (w < 1200) { await p.reload(); await p.click('[data-testid=tab-room-pipeline]').catch(() => {}); await p.waitForSelector('[data-testid=rp-node-output]'); await p.waitForTimeout(900); await shot(name + '-open'); }
    await p.click('.react-flow__pane', { position: { x: 5, y: 5 } }).catch(() => {});
    await p.click('.react-flow__controls-fitview');
    await p.waitForTimeout(600);
    await shot(name);
    await p.click('[data-testid=rp-node-prompt]');
    await p.waitForTimeout(300);
    await shot(name.replace('graph', 'prompt'));
  }
}

// the endpoints need the admin session
for (const [path, init] of [['room-pipeline', {}], ['room-pipeline-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }]]) {
  const anon = await fetch(`${BASE}/api/admin/${path}`, init);
  check(anon.status === 401, `${path} without session: ${anon.status}`);
}
check(generateCalls.length === 0, `requests to /api/generate: ${generateCalls.join(', ')}`);

await browser.close();
console.log(`products ${products}, spans ${spans.length}, refs ${refs}, prompt ${prompt.length} chars`);
if (problems.length) { console.log('FAIL\n- ' + problems.join('\n- ')); process.exit(1); }
console.log('PASS admin-pipeline');
