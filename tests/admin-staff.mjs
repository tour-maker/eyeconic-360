// Admin: Google staff sign-in + lead scoring (admin panel side). The new server routes are mocked:
// /api/auth/me, /api/auth/staff (GET / POST / ?action=update) and the score fields of /api/admin/leads.
// Super admin: Add person (POST body), change role, Disable / Enable; admin: read only; #staff deep link;
// Leads: score tags, score + staff filters, sort, CSV columns; screenshots at 390x844, 768x1024, 1440x900.
// Run: ADMIN_PASSWORD=super-test-pass-1 node dist-server/server.mjs, then node tests/admin-staff.mjs http://127.0.0.1:4311
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from '../web/node_modules/playwright/index.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:4311';
const PW = process.env.ADMIN_PASSWORD ?? 'super-test-pass-1';
const SHOTS = process.argv[3] ?? '/private/tmp/claude-501/s/350086888454/scratchpad/ui-admin/';
mkdirSync(SHOTS, { recursive: true });
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); return ok; };

const L = (n, o = {}) => ({ id: `s_20261207_st${n}`, name: `Client ${n}`, phone: `98765400${String(n).padStart(2, '0')}`, email: `c${n}@example.com`, consent: true,
  createdAt: `2026-12-07T10:0${n}:00Z`, updatedAt: `2026-12-07T10:0${n}:00Z`, room: 'Living room', choices: [`Sofa ${n}`], ...o });
const LEADS = [
  L(1, { score: 'cold', scoreNote: 'Just looking', scoreSuggested: 'cold', scoredAt: '2026-12-07T11:00:00Z', staffUserId: 2, staffName: 'Zara Staff', staffEmail: 'zara@example.com' }),
  L(2, { score: 'hot', scoreNote: 'Wants to order this week', scoreSuggested: 'warm', scoredAt: '2026-12-07T11:05:00Z', staffUserId: 3, staffName: 'Amit Staff', staffEmail: 'amit@example.com' }),
  L(3, { score: null, staffUserId: 3, staffName: 'Amit Staff', staffEmail: 'amit@example.com' }),
  L(4, { score: 'warm', scoreNote: 'Comparing shops', scoredAt: '2026-12-07T11:10:00Z', staffUserId: 2, staffName: 'Zara Staff', staffEmail: 'zara@example.com' }),
];

async function setup(b, role, [w, h]) {
  const ctx = await b.newContext({ serviceWorkers: 'block', viewport: { width: w, height: h }, acceptDownloads: true });
  const r = await ctx.request.post(BASE + '/api/admin/login', { data: { password: PW } });
  check(r.ok(), `password login failed (${r.status()})`);
  const staff = [
    { id: 1, name: 'Super Sam', email: 'sam@example.com', role: 'super', disabled: false, createdAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-08T09:00:00Z' },
    { id: 2, name: 'Zara Staff', email: 'zara@example.com', role: 'staff', disabled: false, createdAt: '2026-12-02T09:00:00Z', lastSeenAt: null },
    { id: 3, name: 'Amit Staff', email: 'amit@example.com', role: 'staff', disabled: false, createdAt: '2026-12-03T09:00:00Z', lastSeenAt: '2026-12-07T09:00:00Z' },
  ];
  const posts = [];
  await ctx.route('**/api/auth/me', (rt) => rt.fulfill({ json: { user: { id: 1, email: 'sam@example.com', name: role === 'super' ? 'Super Sam' : 'Admin Ann', role, picture: null } } }));
  await ctx.route('**/api/auth/staff**', async (rt) => {
    const req = rt.request();
    if (req.method() === 'GET') return rt.fulfill({ json: { staff } });
    const body = req.postDataJSON(); posts.push({ url: req.url(), body });
    if (role !== 'super') return rt.fulfill({ status: 403, json: { error: 'Only a super admin can do that.' } });
    if (req.url().includes('action=update')) { const p = staff.find((s) => s.id === body.id); Object.assign(p, body); return rt.fulfill({ json: { person: p } }); }
    if (staff.some((s) => s.email === body.email)) return rt.fulfill({ status: 409, json: { error: 'That email is already on the list.' } });
    const p = { id: staff.length + 1, ...body, disabled: false, createdAt: new Date().toISOString(), lastSeenAt: null }; staff.push(p);
    return rt.fulfill({ json: { person: p } });
  });
  await ctx.route('**/api/admin/leads', (rt) => rt.request().method() === 'GET' ? rt.fulfill({ json: { store: 'database', leads: LEADS, deleted: [], restoreDays: 30 } }) : rt.continue());
  const p = await ctx.newPage();
  p.on('pageerror', (e) => problems.push(`${role} ${w}: ${e.message}`));
  return { ctx, p, posts, staff };
}

const b = await chromium.launch();
// ---- super admin, desktop: staff page writes + leads ----
{
  const { ctx, p, posts } = await setup(b, 'super', [1440, 900]);
  await p.goto(BASE + '/admin/#staff');
  await p.waitForSelector('[data-testid=staff-row]');
  check((await p.textContent('[data-testid=admin-who]')).includes('Super Sam') && (await p.textContent('[data-testid=admin-who]')).includes('Super admin'), 'header name + role');
  check(await p.isVisible('[data-testid=staff-google-line]'), 'Google line missing');
  check(await p.isVisible('[data-testid=staff-add]'), 'super does not see Add person');
  await p.fill('[data-testid=staff-new-name]', 'Neha New'); await p.fill('[data-testid=staff-new-email]', 'Neha@Example.com'); await p.selectOption('[data-testid=staff-new-role]', 'admin');
  await p.click('[data-testid=staff-new-add]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=staff-row]').length === 4);
  const add = posts.find((x) => !x.url.includes('action='));
  check(add && add.body.name === 'Neha New' && add.body.email === 'neha@example.com' && add.body.role === 'admin', `add POST body ${JSON.stringify(add?.body)}`);
  // change role of Zara to admin
  await p.locator('[data-testid=staff-row]:has-text("Zara Staff") [data-testid=staff-role]').selectOption('admin');
  await p.waitForTimeout(300);
  const upd = posts.find((x) => x.url.includes('action=update') && x.body.role);
  check(upd && upd.body.id === 2 && upd.body.role === 'admin', `role update ${JSON.stringify(upd?.body)}`);
  // disable Amit (confirm dialog), then enable
  await p.click('[data-testid=staff-row]:has-text("Amit Staff") [data-testid=staff-toggle]');
  await p.click('[data-testid=dialog-ok]');
  await p.waitForFunction(() => [...document.querySelectorAll('[data-testid=staff-row]')].some((r) => r.textContent.includes('Amit') && r.textContent.includes('Disabled')));
  const dis = posts.find((x) => x.url.includes('action=update') && x.body.disabled === true);
  check(dis && dis.body.id === 3, `disable body ${JSON.stringify(dis?.body)}`);
  check((await p.textContent('[data-testid=staff-row]:has-text("Amit Staff") [data-testid=staff-toggle]')) === 'Enable', 'Enable button missing');
  await p.screenshot({ path: SHOTS + 'staff-super-1440x900.png' });
  await p.click('[data-testid=staff-row]:has-text("Amit Staff") [data-testid=staff-toggle]');
  await p.waitForTimeout(300);
  check(posts.some((x) => x.body.disabled === false && x.body.id === 3), 'enable not sent');

  // leads
  await p.click('[data-testid=tab-leads]');
  await p.waitForFunction(() => document.querySelectorAll('[data-testid=lead-row]').length === 4);
  const tags = await p.$$eval('[data-testid=lead-row] [data-testid=lead-score]', (e) => e.map((x) => x.textContent));
  check(tags.join(',') === 'Warm,Not scored,Hot,Cold', `score tags newest first: ${tags}`);
  check((await p.textContent('[data-testid=lead-row]:has-text("Client 2")')).includes('Staff: Amit Staff'), 'staff line');
  await p.click('[data-testid=score-filter-hot]');
  check((await p.$$('[data-testid=lead-row]')).length === 1 && (await p.getAttribute('[data-testid=score-filter-hot]', 'aria-pressed')) === 'true', 'hot filter');
  await p.click('[data-testid=score-filter-none]');
  check((await p.$$eval('[data-testid=lead-row] b', (e) => e.map((x) => x.textContent))).join() === 'Client 3', 'not scored filter');
  await p.click('[data-testid=score-filter-all]');
  await p.selectOption('[data-testid=staff-filter]', 'Zara Staff');
  check((await p.$$('[data-testid=lead-row]')).length === 2, 'staff filter');
  await p.selectOption('[data-testid=staff-filter]', 'all');
  await p.selectOption('[data-testid=leads-sort]', 'score');
  const sorted = await p.$$eval('[data-testid=lead-row] [data-testid=lead-score]', (e) => e.map((x) => x.textContent));
  check(sorted.join(',') === 'Hot,Warm,Cold,Not scored', `score sort: ${sorted}`);
  await p.selectOption('[data-testid=leads-sort]', 'oldest');
  check((await p.$$eval('[data-testid=lead-row] b', (e) => e.map((x) => x.textContent)))[0] === 'Client 1', 'oldest sort');
  await p.selectOption('[data-testid=leads-sort]', 'staff');
  check((await p.$$eval('[data-testid=lead-row] [data-testid=lead-staff]', (e) => e.map((x) => x.textContent)))[0] === 'Staff: Amit Staff', 'staff sort');
  await p.selectOption('[data-testid=leads-sort]', 'newest');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-testid=leads-csv]')]);
  const csv = readFileSync(await dl.path(), 'utf8');
  check(/"Score","Score note","Suggested score","Scored at","Staff name","Staff email"/.test(csv), 'CSV header');
  check(/"Hot","Wants to order this week","Warm","2026-12-07T11:05:00Z","Amit Staff","amit@example.com"/.test(csv), 'CSV row');
  await p.screenshot({ path: SHOTS + 'leads-1440x900.png' });
  await p.click('[data-testid=lead-row]:has-text("Client 2")');
  await p.waitForSelector('[data-testid=client-score]');
  const det = await p.textContent('[data-testid=client-score]');
  check(det.includes('Wants to order this week') && det.includes('by Amit Staff'), `detail: ${det}`);
  await p.screenshot({ path: SHOTS + 'lead-detail-1440x900.png' });
  await ctx.close();
}
// ---- admin (read only) + smaller sizes ----
for (const size of [[768, 1024], [390, 844]]) {
  const tag = size.join('x');
  const { ctx, p, posts } = await setup(b, 'admin', size);
  await p.goto(BASE + '/admin/#staff');
  await p.waitForSelector('[data-testid=staff-row]');
  check(!(await p.locator('[data-testid=staff-add]').count()) && !(await p.locator('[data-testid=staff-toggle]').count()) && !(await p.locator('[data-testid=staff-role]').count()), `${tag}: admin sees write controls`);
  check(await p.isVisible('[data-testid=staff-readonly]'), `${tag}: read-only line`);
  check(!posts.length, `${tag}: admin posted`);
  const over = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  check(!over, `${tag}: page scrolls sideways`);
  await p.screenshot({ path: SHOTS + `staff-admin-${tag}.png`, fullPage: true });
  await p.click('[data-testid=tab-leads]');
  await p.waitForSelector('[data-testid=lead-row]');
  await p.click('[data-testid=score-filter-warm]');
  for (const sel of ['[data-testid=score-filter-warm]', '[data-testid=leads-csv]', '[data-testid=tab-leads]']) {
    const bx = await p.locator(sel).boundingBox();
    check(bx && bx.height >= 44 && bx.x >= 0 && bx.x + bx.width <= size[0], `${tag}: ${sel} ${JSON.stringify(bx)}`);
  }
  await p.click('[data-testid=score-filter-all]');
  const wide = await p.evaluate(() => [...document.querySelectorAll('.admin-top *, .leads-bar *, .leads-filters *, [data-testid=lead-row]')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 4));
  check(!wide.length, `${tag}: cut off on the right: ${wide}`);
  await p.screenshot({ path: SHOTS + `leads-${tag}.png` });
  await ctx.close();
}
await b.close();
console.log(problems.length ? `${problems.length} problems:\n✗ ${problems.join('\n✗ ')}` : 'admin-staff: all passed');
if (problems.length) process.exitCode = 1;
