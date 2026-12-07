// Demo data for trying showrooms by hand (LOCAL TEST DATA ONLY). Needs a running app with FEATURE_SHOWROOMS=1 and a
// database (tests/start-showroom-demo.sh starts both and runs this):
//   ADMIN_PASSWORD=<the app's> node tests/showroom-demo.mjs http://localhost:4400
// Seeds (safe to run again: existing showrooms/logins are kept, the demo configs are overwritten):
//   showroom "Agneya Surat"  (agneya-surat)  admin surat.admin@test.local  config "Surat catalogue" (master copy + a few prices)
//   showroom "Demo Showroom" (demo-showroom) admin demo.admin@test.local   config "Demo catalogue"  (one type hidden, a tier changed)
// Passwords: SURAT_PASSWORD / DEMO_PASSWORD from the environment, else the readable defaults below. The super admin is the
// ADMIN_PASSWORD login (leave the email empty); admin/user-create only makes showroom admins, so no super email user.
const BASE = (process.argv[2] ?? 'http://localhost:4400').replace(/\/$/, '');
const PW = process.env.ADMIN_PASSWORD;
if (!PW) { console.error('Set ADMIN_PASSWORD (the app\'s super admin password).'); process.exit(2); }
const SURAT_PW = process.env.SURAT_PASSWORD || 'surat-test-pass-1';
const DEMO_PW = process.env.DEMO_PASSWORD || 'demo-test-pass-1';

let cookie = '';
async function call(path, body, { okStatus = [] } = {}) {
  const r = await fetch(BASE + path, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => ({}));
  if (!r.ok && !okStatus.includes(r.status)) throw new Error(`${path}: ${r.status} ${out.error ?? ''}`);
  return { status: r.status, out, r };
}

const login = await fetch(BASE + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: PW }) });
if (!login.ok) { console.error(`Super admin login failed (${login.status}). Is ADMIN_PASSWORD the app's?`); process.exit(1); }
cookie = login.headers.getSetCookie()[0].split(';')[0];
if (!(await call('/api/admin/config')).out.showrooms) { console.error('The app runs without FEATURE_SHOWROOMS=1.'); process.exit(1); }
const master = (await call('/api/admin/dataset')).out;

const allTypes = (c) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
/** price field values on the first variant of a few types (only where the type has a price field) */
function addPrices(d, list) {
  for (const [typeId, price] of list)
    for (const c of d.categories) for (const t of allTypes(c)) {
      if (t.id !== typeId) continue;
      const f = t.fields.find((x) => x.kind === 'price');
      if (f && t.variants[0]) t.variants[0].fields = { ...(t.variants[0].fields ?? {}), [f.id]: price };
    }
}

const showrooms = [
  { id: 'agneya-surat', name: 'Agneya Surat', email: 'surat.admin@test.local', password: SURAT_PW, config: 'Surat catalogue', branding: { colours: { primary: '#1C1C1E', accent: '#B08D57' } },
    change(d) { addPrices(d, [['vitrified-tile', 85], ['wooden-flooring', 240], ['sofa', 65000]]); return 'prices on 3 variants'; } },
  { id: 'demo-showroom', name: 'Demo Showroom', email: 'demo.admin@test.local', password: DEMO_PW, config: 'Demo catalogue', branding: { colours: { primary: '#23395B', accent: '#C9A227' } },
    change(d) {
      const notes = [];
      const floor = d.categories.find((c) => c.id === 'floor');
      const hide = floor && allTypes(floor).at(-1);
      if (hide) { floor.types = (floor.types ?? []).filter((t) => t !== hide); floor.archived = [...(floor.archived ?? []), hide]; notes.push(`hid ${floor.name} › ${hide.name}`); }
      const t = floor && allTypes(floor)[0];
      if (t?.variants[0]) { t.variants[0].tier = 'luxury'; notes.push(`${t.name} › ${t.variants[0].name} tier = Luxury`); }
      addPrices(d, [['vitrified-tile', 99]]);
      return notes.join('; ');
    } },
];

for (const s of showrooms) {
  const made = await call('/api/admin/showroom-create', { id: s.id, name: s.name }, { okStatus: [409] });
  await call('/api/admin/showroom-update', { id: s.id, name: s.name, branding: s.branding });
  const u = await call('/api/admin/user-create', { email: s.email, password: s.password, showroomId: s.id }, { okStatus: [409] });
  if (u.status === 409) { // keep the login, but make sure the password is the one printed below
    const users = (await call('/api/admin/showrooms')).out.users;
    const me = users.find((x) => x.email === s.email);
    if (me) await call('/api/admin/user-reset', { userId: me.id, password: s.password });
  }
  const d = structuredClone(master);
  const what = s.change(d);
  const { out } = await call('/api/admin/config-save', { showroomId: s.id, name: s.config, dataset: d, overwrite: true });
  await call('/api/admin/config-activate', { showroomId: s.id, configId: out.config.id });
  console.log(`${made.status === 409 ? 'kept' : 'made'} ${s.name} (${s.id}): active config "${s.config}" (${what})`);
}

const host = BASE.replace('0.0.0.0', 'localhost');
console.log(`
Showroom demo ready (local test logins only):
  Admin:           ${host}/admin
  Super admin:     leave Email empty, password = $ADMIN_PASSWORD
  Agneya Surat:    surat.admin@test.local / ${SURAT_PW}     visitor link ${host}/s/agneya-surat/
  Demo Showroom:   demo.admin@test.local / ${DEMO_PW}      visitor link ${host}/s/demo-showroom/
`);
