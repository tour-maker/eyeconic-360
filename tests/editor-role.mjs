// Temple editor role (FEATURE_SHOWROOMS=1), against a throwaway PGlite. Starts both servers itself:
//   cd web && npm run build && npm run build:server
//   node tests/editor-role.mjs http://localhost:4351        (ports 4351 + PGlite 5461 must be free)
// An editor (employee of one workspace, email + password login) may read their workspace and ADD to its own catalogue copy.
// Refused: removing anything, members, branding, configs, leads, the master catalogue, another workspace, AI. The workspace
// admin can add / remove editors of their own workspace only. The master catalogue is never changed.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rmSync, existsSync } from 'node:fs';
import sharp from '../web/node_modules/sharp/dist/index.mjs';
const BASE = process.argv[2] ?? 'http://localhost:4351';
const PORT = new URL(BASE).port || '80', PGPORT = '5461';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PW = process.env.ADMIN_PASSWORD || 'ed-' + randomBytes(9).toString('hex');
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k);
  let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; if (process.env.VERBOSE) process.stderr.write(b); });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, cookie, method } = {}) => {
  const r = await fetch(BASE + path, { method: method ?? (body ? 'POST' : 'GET'), headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, j: await r.json().catch(() => ({})), r };
};
const cookieOf = (x) => x.r.headers.getSetCookie()[0]?.split(';')[0];

try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0', ADMIN_PASSWORD: PW, DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres` }, /studio on http/);

  const sup = cookieOf(await call('/api/admin/login', { body: { password: PW } }));
  const mk = async (name, email) => (await call('/api/admin/showroom-create', { cookie: sup, body: { name, owner: { name: name + ' Owner', email, password: 'owner-pass-12345' } } }));
  const temple = await mk('Temple Co', 'owner.temple@test.local'); check(temple.status === 200, `create temple: ${temple.status}`);
  const other = await mk('Other Co', 'owner.other@test.local'); check(other.status === 200, `create other: ${other.status}`);
  const owner = cookieOf(await call('/api/admin/login', { body: { email: 'owner.temple@test.local', password: 'owner-pass-12345' } }));

  // owner adds an editor (own workspace); can't add into another workspace; can't add an admin
  const ed = await call('/api/admin/user-create', { cookie: owner, body: { name: 'Ed Editor', email: 'ed@test.local', role: 'editor', password: 'editor-pass-12345' } });
  check(ed.status === 200 && ed.j.user?.role === 'editor' && ed.j.user?.showroomId === 'temple-co', `owner adds editor: ${ed.status} ${JSON.stringify(ed.j).slice(0, 160)}`);
  check((await call('/api/admin/user-create', { cookie: owner, body: { name: 'Bad', email: 'bad@test.local', role: 'editor', showroomId: 'other-co', password: 'editor-pass-12345' } })).status === 403, 'owner added an editor to another workspace');
  check((await call('/api/admin/user-create', { cookie: owner, body: { name: 'Bad', email: 'bad2@test.local', role: 'admin', password: 'editor-pass-12345' } })).status === 403, 'owner added an admin');

  const login = await call('/api/admin/login', { body: { email: 'ed@test.local', password: 'editor-pass-12345' } });
  check(login.status === 200 && login.j.user?.role === 'editor', `editor login: ${login.status}`);
  const e = cookieOf(login);

  // read own workspace + catalogue
  const list = await call('/api/admin/showrooms', { cookie: e });
  check(list.status === 200 && list.j.showrooms?.length === 1 && list.j.showrooms[0].id === 'temple-co' && !list.j.users?.length, `editor list: ${list.status} ${JSON.stringify(list.j).slice(0, 160)}`);
  const ds = await call('/api/admin/dataset', { cookie: e });
  check(ds.status === 200 && Array.isArray(ds.j.categories), `editor reads own catalogue: ${ds.status}`);

  // ADD works
  const added = structuredClone(ds.j);
  const cat = added.categories.find((c) => Array.isArray(c.types) && c.types.length);
  cat.types.push({ ...structuredClone(cat.types[0]), id: 'temple-added-by-editor', name: 'New Temple' });
  const put = await call('/api/admin/dataset', { cookie: e, method: 'PUT', body: { dataset: added } });
  check(put.status === 200, `editor adds a temple: ${put.status} ${JSON.stringify(put.j).slice(0, 200)}`);
  const after = await call('/api/admin/dataset', { cookie: e });
  check(JSON.stringify(after.j).includes('temple-added-by-editor'), 'added temple not saved');

  // REMOVE refused (a type, and a whole category)
  const noType = structuredClone(after.j); noType.categories.find((c) => c.id === cat.id).types.pop();
  check((await call('/api/admin/dataset', { cookie: e, method: 'PUT', body: { dataset: noType } })).status === 403, 'editor removed a type');
  const noCat = structuredClone(after.j); noCat.categories.pop();
  { const r = await call('/api/admin/dataset', { cookie: e, method: 'PUT', body: { dataset: noCat } }); check([400, 403].includes(r.status), `editor removed a category: ${r.status} ${JSON.stringify(r.j).slice(0, 200)}`); }
  check(JSON.stringify((await call('/api/admin/dataset', { cookie: e })).j).includes('temple-added-by-editor'), 'refused save changed the catalogue');

  // other workspace's config, master, and every other action are refused
  const otherCfg = (await call('/api/admin/showrooms', { cookie: sup })).j.configs.find((c) => c.showroomId === 'other-co');
  check((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: e })).status === 403, 'editor read another workspace');
  check((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: e, method: 'PUT', body: { dataset: added } })).status === 403, 'editor wrote another workspace');
  for (const [p, body] of [['user-create', { name: 'X', email: 'x@test.local', role: 'staff' }], ['user-delete', { userId: ed.j.user.id }], ['showroom-update', { id: 'temple-co', name: 'Hacked' }],
    ['config-delete', { configId: otherCfg.id }], ['config-save', { showroomId: 'temple-co', name: 'x', dataset: added }], ['config-activate', { showroomId: 'temple-co', configId: null }], ['showroom-create', { name: 'Evil' }], ['generate', {}]]) {
    const r = await call('/api/admin/' + p, { cookie: e, body });
    check(r.status === 403, `editor allowed ${p}: ${r.status}`);
  }
  check((await call('/api/admin/leads', { cookie: e })).status === 403, 'editor read leads');
  { const r = await call('/api/admin/dataset', { cookie: e, method: 'DELETE' }); check([403, 405].includes(r.status), `editor DELETE dataset: ${r.status} ${JSON.stringify(r.j).slice(0, 200)}`); }

  // the master (super admin, no config) is unchanged
  const master = await call('/api/admin/dataset', { cookie: sup });
  check(!JSON.stringify(master.j).includes('temple-added-by-editor'), 'MASTER catalogue was changed by an editor');

  // ---- Add temple (temple-add): editor and owner, add-only, own workspace ----
  const before = JSON.stringify((await call('/api/admin/dataset', { cookie: e })).j);
  const idsOf = (j) => { const out = []; const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === 'object') { if (n.id != null) out.push(String(n.id)); Object.values(n).forEach(walk); } }; walk(j.categories); return out; };
  const idsBefore = idsOf(JSON.parse(before));
  const webp = 'data:image/webp;base64,' + (await sharp({ create: { width: 64, height: 64, channels: 3, background: '#D86B19' } }).webp().toBuffer()).toString('base64');
  const t1 = await call('/api/admin/temple-add', { cookie: e, body: { name: 'Marble Ganesh Mandir', description: 'Hand carved', size: '4 x 2 ft', code: 'MM-1', price: 125000, photo: webp, colours: [{ name: 'Ivory', hex: '#F2EBDD' }, { name: 'bad', hex: 'red' }] } });
  check(t1.status === 200 && t1.j.type?.id === 'marble-ganesh-mandir', `editor adds a temple: ${t1.status} ${JSON.stringify(t1.j).slice(0, 200)}`);
  const afterDs = (await call('/api/admin/dataset', { cookie: e })).j;
  const idsAfter = idsOf(afterDs);
  check(idsBefore.every((id) => idsAfter.includes(id)), 'adding a temple removed something');
  const inCopy = JSON.stringify(afterDs).includes('"marble-ganesh-mandir"');
  check(inCopy, 'the temple is not in the catalogue copy');
  const ty = afterDs.categories.flatMap((c) => c.types ?? []).find((x) => x.id === 'marble-ganesh-mandir');
  check(ty?.variants?.[0]?.fields?.price === 125000 && ty.variants[0].palette.length === 1 && /^previews\/temples\/temple-co\//.test(ty.preview), `temple shape: ${JSON.stringify(ty).slice(0, 300)}`);
  const t2 = await call('/api/admin/temple-add', { cookie: owner, body: { name: 'Marble Ganesh Mandir' } });
  check(t2.status === 200 && t2.j.type?.id === 'marble-ganesh-mandir-2', `same name again gets its own id: ${t2.status} ${JSON.stringify(t2.j).slice(0, 160)}`);
  check((await call('/api/admin/temple-add', { cookie: e, body: { name: 'x' } })).status === 400, 'one-letter name accepted');
  check((await call('/api/admin/temple-add', { cookie: e, body: { name: 'Bad Photo', photo: 'data:image/png;base64,AAAA' } })).status === 400, 'a non-WebP photo was accepted');
  check((await call('/api/admin/temple-add', { cookie: e, body: { name: 'Bad Price', price: 'free' } })).status === 400, 'a bad price was accepted');
  // an editor cannot aim at another workspace: showroomId is ignored, it lands in their own copy
  await call('/api/admin/temple-add', { cookie: e, body: { name: 'Aimed Away', showroomId: 'other-co' } });
  const otherDs = (await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: sup })).j;
  check(!JSON.stringify(otherDs).includes('aimed-away') && !JSON.stringify(otherDs).includes('marble-ganesh'), 'a temple reached another workspace');
  const master2 = await call('/api/admin/dataset', { cookie: sup });
  check(!JSON.stringify(master2.j).includes('marble-ganesh'), 'MASTER catalogue got a temple');
  rmSync(ROOT + 'studio/catalogue/previews/temples/temple-co', { recursive: true, force: true });
  rmSync(ROOT + 'web/public/studio/catalogue/previews/temples/temple-co', { recursive: true, force: true });

  // owner removes the editor; the editor can no longer act
  check((await call('/api/admin/user-delete', { cookie: owner, body: { userId: ed.j.user.id } })).status === 200, 'owner removes editor');
  check((await call('/api/admin/dataset', { cookie: e })).status === 401, 'removed editor still has access');
} catch (err) {
  problems.push(err.stack ?? String(err));
}
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS editor-role');
process.exit(0);
