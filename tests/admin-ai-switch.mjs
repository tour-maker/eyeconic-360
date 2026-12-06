// Admin header: "AI previews: Off/On" (default Off) + "Today: n AI edits · $x of $5.00" + daily budget ($5) + per visitor per hour (10)
// next to the AI model (BUG-REPORT #20). Never saves.
// Usage: node tests/admin-ai-switch.mjs [baseUrl]   (password read from web/.env, never printed)
import { readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const ROOT = new URL('../', import.meta.url).pathname;
const BASE = process.argv[2] ?? 'http://localhost:5173';
const PASSWORD = /^ADMIN_PASSWORD=(.*)$/m.exec(readFileSync(ROOT + 'web/.env', 'utf8'))[1].trim().replace(/^["']|["']$/g, '');
const problems = [];
const check = (ok, m) => { if (!ok) problems.push(m); };
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on('pageerror', (e) => problems.push(e.message));
p.on('dialog', (d) => d.accept());
await p.goto(BASE + '/admin');
await p.fill('[data-testid=password]', PASSWORD);
await p.click('[data-testid=login]');
await p.waitForSelector('[data-testid=admin-ai-switch]', { timeout: 20000 });
const sw = p.locator('[data-testid=admin-ai-switch]');
check((await sw.textContent())?.trim() === 'AI previews: Off', `default: "${await sw.textContent()}"`);
await p.waitForFunction(() => /^Today: \d+ AI edits? · \$\d+\.\d\d of \$5\.00$/.test(document.querySelector('[data-testid=admin-ai-usage]')?.textContent?.trim() ?? ''), null, { timeout: 8000 })
  .catch(async () => problems.push(`usage line "${await p.textContent('[data-testid=admin-ai-usage]').catch(() => 'missing')}"`));
const usage = await p.evaluate(async () => (await fetch('/api/admin/ai-usage')).json());
check(typeof usage.calls === 'number' && typeof usage.cost === 'number', `GET /api/admin/ai-usage ${JSON.stringify(usage)}`);
check(await p.evaluate(async () => (await fetch('/api/admin/ai-usage', { credentials: 'omit' })).status) === 401, 'ai-usage is open without the admin login');
check(!(await p.locator('[data-testid=admin-ai-cap]').count()), 'the old per-day count input is still there');
check(await p.inputValue('[data-testid=admin-ai-budget]') === '5', `budget ${await p.inputValue('[data-testid=admin-ai-budget]')}`);
check(await p.inputValue('[data-testid=admin-ai-visitor]') === '10', `per visitor ${await p.inputValue('[data-testid=admin-ai-visitor]')}`);
await sw.click();
check((await sw.textContent())?.trim() === 'AI previews: On' && await sw.getAttribute('aria-pressed') === 'true', 'switch did not turn on');
await p.fill('[data-testid=admin-ai-budget]', '7.5');
await p.fill('[data-testid=admin-ai-visitor]', '4');
await p.selectOption('[data-testid=admin-ai-model]', 'nano-banana-2');
check((await sw.textContent())?.trim() === 'AI previews: On', 'changing the model turned the switch off');
check(await p.inputValue('[data-testid=admin-ai-budget]') === '7.5' && await p.inputValue('[data-testid=admin-ai-visitor]') === '4', 'limits lost after changing the model');
check(/of \$7\.50$/.test((await p.textContent('[data-testid=admin-ai-usage]'))?.trim() ?? ''), `usage line does not follow the budget: ${await p.textContent('[data-testid=admin-ai-usage]')}`);
const box = await p.locator('.admin-end').boundingBox();
check(box && box.x + box.width <= 1440, 'the admin header overflows at 1440 px');
await p.screenshot({ path: ROOT + 'test-output/admin-ai-switch.png' });
await b.close();
if (problems.length) { console.log('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log('admin ai switch ok');
