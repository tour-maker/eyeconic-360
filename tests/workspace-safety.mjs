// Safety of a customer workspace (FEATURE_SHOWROOMS=1), against a throwaway PGlite; Google is mocked (test key). 
//   cd web && npm run build:server
//   node tests/workspace-safety.mjs          (ports 4381 + PGlite 5491 must be free)
// The owner of workspace "Temple Co" (role admin) and their editors must never write the master catalogue or see another workspace, whether they
// sign in with email + password OR with Google. 360Eye's own admins keep their access.
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const ROOT = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = '4381', PGPORT = '5491', BASE = `http://127.0.0.1:${PORT}`;
const CLIENT = 'test-client.apps.googleusercontent.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ENV = { DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${PGPORT}/postgres`, FEATURE_SHOWROOMS: '1', PUBLISH_CATALOGUE: '0',
  ADMIN_PASSWORD: 'ws-' + randomBytes(9).toString('hex'), SUPER_ADMINS: 'boss@test.local', STAFF_SESSION_SECRET: randomBytes(12).toString('hex'),
  GOOGLE_CLIENT_ID: CLIENT, GOOGLE_TEST_JWKS: JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  S3_ENDPOINT: '', S3_BUCKET: '', S3_ACCESS_KEY_ID: '' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (email) => { const now = Math.floor(Date.now() / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' }), p = b64({ iss: 'https://accounts.google.com', aud: CLIENT, iat: now, exp: now + 3600, email_verified: true, sub: 'g-' + email, email, name: email });
  return `${h}.${p}.${sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`; };
// a local server writes the master to these files: if a check ever lets a write through, put them back
const KEEP = ['studio/catalogue/dataset.json', 'web/public/studio/catalogue/dataset.json'].map((f) => [ROOT + f, readFileSync(ROOT + f)]);
process.on('exit', () => KEEP.forEach(([f, was]) => { if (!readFileSync(f).equals(was)) writeFileSync(f, was); }));
const problems = []; const check = (ok, m) => { if (!ok) problems.push(m); };
const kids = [];
const start = (args, env, ready) => new Promise((ok, fail) => {
  const k = spawn(process.execPath, args, { cwd: ROOT + 'web', env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(k); let log = '';
  const t = setTimeout(() => fail(new Error(`not ready: ${args[0]}\n${log}`)), 40000);
  k.stdout.on('data', (b) => { log += b; if (ready.test(log)) { clearTimeout(t); ok(k); } });
  k.stderr.on('data', (b) => { log += b; });
  k.on('exit', (c) => { clearTimeout(t); fail(new Error(`${args[0]} exited ${c}\n${log}`)); });
});
process.on('exit', () => kids.forEach((k) => k.kill('SIGTERM')));
const call = async (path, { body, cookie, method = body === undefined ? 'GET' : 'POST' } = {}) => {
  const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: r.status, j: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie()[0]?.split(';')[0] };
};
try {
  await start([ROOT + 'tests/pglite-server.mjs', PGPORT], {}, /ready/);
  await start(['dist-server/server.mjs'], { PORT, HOST: '127.0.0.1', ...ENV }, /studio on http/);
  const sup = (await call('/api/admin/login', { body: { password: ENV.ADMIN_PASSWORD } })).cookie;
  const boss = (await call('/api/auth/google', { body: { credential: jwt('boss@test.local') } })).cookie;
  const mk = (name, email) => call('/api/admin/showroom-create', { cookie: sup, body: { name, owner: { name: name + ' Owner', email, password: 'owner-pass-12345' } } });
  check((await mk('Temple Co', 'owner.temple@test.local')).status === 200, 'create temple');
  const other = await mk('Other Co', 'owner.other@test.local'); check(other.status === 200, 'create other');
  check((await call('/api/auth/staff', { cookie: boss, body: { name: 'Mina Admin', email: 'mina@test.local', role: 'admin' } })).status === 200, 'add a 360Eye admin');
  const owner = (await call('/api/admin/login', { body: { email: 'owner.temple@test.local', password: 'owner-pass-12345' } })).cookie;
  const masterBefore = JSON.stringify((await call('/api/admin/dataset', { cookie: sup })).j);
  const all = (await call('/api/admin/showrooms', { cookie: sup })).j;
  const otherCfg = all.configs.find((c) => c.showroomId === 'other-co');
  const otherBefore = JSON.stringify((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: sup })).j);
  const changed = JSON.parse(masterBefore); changed.categories[0].name = 'CHANGED BY TEMPLE';

  // ---- 4.1 the owner (email login) cannot write the master catalogue ----
  check((await call('/api/admin/dataset', { cookie: owner, method: 'PUT', body: { dataset: changed } })).status === 200, 'owner saves their own catalogue');
  check(JSON.stringify((await call('/api/admin/dataset', { cookie: sup })).j) === masterBefore, '4.1 the master changed after an owner save');
  for (const [a, body] of [['config-save', { showroomId: 'agneya', name: 'x', dataset: changed }], ['config-save-as', { showroomId: 'agneya', name: 'y', dataset: changed }],
    ['config-activate', { showroomId: 'agneya', configId: null }], ['showroom-update', { id: 'agneya', name: 'Hacked' }], ['site-logo', { logoUrl: '/x.png' }], ['preview', { path: 'previews/x.webp', image: '' }]]) {
    const r = await call('/api/admin/' + a, { cookie: owner, body });
    check(r.status === 403, `4.1 owner ${a} on the master: ${r.status}`);
  }

  // ---- 4.2 the owner cannot see or touch another workspace ----
  const mine = (await call('/api/admin/showrooms', { cookie: owner })).j;
  check(mine.showrooms.length === 1 && mine.configs.every((c) => c.showroomId === 'temple-co') && mine.users.every((u) => u.showroomId === 'temple-co'), '4.2 owner list shows another workspace');
  check((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: owner })).status === 403, '4.2 owner read another catalogue');
  check((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: owner, method: 'PUT', body: { dataset: changed } })).status === 403, '4.2 owner wrote another catalogue');
  check((await call('/api/admin/config-create', { cookie: owner, body: { showroomId: 'temple-co', name: 'stolen', from: otherCfg.id } })).status === 403, '4.2 owner copied another catalogue');
  check((await call('/api/admin/branding?showroom=other-co', { cookie: owner })).j.showroomId === 'temple-co', '4.2 owner read another branding'); // always their own
  check((await call('/api/admin/user-update', { cookie: owner, body: { userId: other.j.owner.id, name: 'Hacked' } })).status === 403, '4.2 owner edited another owner');
  await call('/api/admin/temple-add', { cookie: owner, body: { showroomId: 'other-co', name: 'Aimed Away' } });
  check(JSON.stringify((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: sup })).j) === otherBefore, '4.2 another workspace changed');

  // ---- the same owner signing in with Google: their workspace admin, and NO 360Eye admin rights ----
  const g = await call('/api/auth/google', { body: { credential: jwt('owner.temple@test.local') } });
  check(g.status === 200 && g.j.user?.role === 'staff', `Google sign-in of a workspace owner should be staff in the studio, got ${g.status} ${g.j.user?.role}`);
  const gs = (await call('/api/admin/session', { cookie: g.cookie })).j;
  check(gs.ok === true && gs.google === true && gs.user?.role === 'admin' && gs.user?.showroomId === 'temple-co', 'Google: the owner gets their workspace admin: ' + JSON.stringify(gs));
  check((await call('/api/admin/dataset', { cookie: g.cookie, method: 'PUT', body: { dataset: changed } })).status === 200, 'Google: the owner saves their own catalogue');
  check(JSON.stringify((await call('/api/admin/dataset', { cookie: sup })).j) === masterBefore, 'Google: the master catalogue changed');
  for (const [a, body] of [['config-save', { showroomId: 'agneya', name: 'x', dataset: changed }], ['config-activate', { showroomId: 'agneya', configId: null }],
    ['showroom-update', { id: 'agneya', name: 'Hacked' }], ['site-logo', { logoUrl: '/x.png' }], ['preview', { path: 'previews/x.webp', image: '' }]]) {
    const r = await call('/api/admin/' + a, { cookie: g.cookie, body });
    check(r.status === 403, `Google: owner ${a} on the master: ${r.status}`);
  }
  const gl = (await call('/api/admin/showrooms', { cookie: g.cookie })).j;
  check(gl.showrooms?.length === 1 && gl.configs.every((c) => c.showroomId === 'temple-co'), 'Google: the owner sees another workspace');
  check((await call(`/api/admin/dataset?config=${otherCfg.id}`, { cookie: g.cookie })).status === 403, 'Google: the owner reads another catalogue');
  check((await call('/api/auth/staff', { cookie: g.cookie })).status === 403, 'Google: the owner sees the whole team list');
  check((await call('/api/auth/guest-settings', { cookie: g.cookie })).status === 403, 'Google: the owner reads guest settings');

  // ---- an editor on Google; removed people and strangers get nothing ----
  const made = await call('/api/admin/user-create', { cookie: owner, body: { name: 'Edi Editor', email: 'edi@test.local', role: 'editor', showroomId: 'temple-co', password: 'editor-pass-12345' } });
  check(made.status === 200, 'create editor');
  const e = await call('/api/auth/google', { body: { credential: jwt('edi@test.local') } });
  check((await call('/api/admin/session', { cookie: e.cookie })).j.user?.role === 'editor', 'Google: the editor gets the editor admin');
  check((await call('/api/admin/user-create', { cookie: e.cookie, body: { name: 'N', email: 'n@test.local', role: 'staff' } })).status === 403, 'Google: the editor adds people');
  check((await call('/api/admin/user-delete', { cookie: owner, body: { userId: made.j.user?.id } })).status === 200, 'remove editor');
  check((await call('/api/admin/session', { cookie: e.cookie })).j.ok !== true, 'Google: a removed editor is still logged in');
  const x = await call('/api/auth/google', { body: { credential: jwt('stranger@test.local') } });
  check((await call('/api/admin/session', { cookie: x.cookie })).j.ok !== true, 'Google: a stranger is logged in to the admin');
  check((await call('/api/admin/showrooms', { cookie: x.cookie })).status === 401, 'Google: a stranger lists workspaces');

  // ---- 360Eye's own admin keeps their access ----
  const m = await call('/api/auth/google', { body: { credential: jwt('mina@test.local') } });
  check(m.j.user?.role === 'admin', `360Eye admin role: ${m.j.user?.role}`);
  check((await call('/api/admin/dataset', { cookie: m.cookie })).status === 200, '360Eye admin lost the catalogue');
  check((await call('/api/auth/staff', { cookie: m.cookie })).status === 200, '360Eye admin lost the team list');
} catch (e) { problems.push(e.stack ?? String(e)); }
if (problems.length) { console.log(`FAIL (${problems.length})\n- ` + problems.join('\n- ')); process.exit(1); }
console.log('PASS workspace-safety');
process.exit(0);
