// Pre-made ready looks: for every demo room x every look in dataset.json, ONE Meta Muse call (the room photo + the look's
// catalogue pictures as references + buildPrompt from web/db/prompt.mjs), saved as web/public/studio/rooms/<room>/looks/<look>.webp
// and listed in web/public/studio/rooms/<room>/looks.json. Runs PAR at a time; stops before the running cost passes CAP.
//   node tools/make_looks.mjs [--only living-01:modern,...] [--force] [--dry]
// The key is read from web/.env inside this process (META_API_KEY -> META_MUSE) and never printed.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const PUB = join(WEB, 'public', 'studio');
const { buildPrompt, SURFACE_CATEGORIES } = await import(join(WEB, 'db', 'prompt.mjs'));
const { edit } = await import(join(WEB, 'db', 'providers', 'muse.mjs'));
const sharp = (await import(join(WEB, 'node_modules', 'sharp', 'dist', 'index.mjs'))).default;

const PRICE = Number(process.env.LOOK_PRICE || 0.01), CAP = Number(process.env.LOOK_CAP || 0.6), PAR = Number(process.env.LOOK_PAR || 6);
const args = process.argv.slice(2);
const force = args.includes('--force'), dry = args.includes('--dry');
const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;

if (!dry) {
  const env = Object.fromEntries(readFileSync(join(WEB, '.env'), 'utf8').split('\n').map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]));
  process.env.META_MUSE = env.META_MUSE || env.META_API_KEY || '';
  if (!process.env.META_MUSE) throw new Error('no Muse key in web/.env');
}

const d = JSON.parse(readFileSync(join(PUB, 'catalogue', 'dataset.json'), 'utf8'));
const rooms = JSON.parse(readFileSync(join(PUB, 'rooms', 'index.json'), 'utf8'));
const types = new Map(), catOfType = new Map();
for (const c of d.categories) for (const t of c.types) { types.set(t.id, t); catOfType.set(t.id, c.id); }
const allColours = new Map();
for (const p of d.palettes ?? []) for (const c of p.colours ?? []) allColours.set(c.id, c);
for (const t of types.values()) for (const v of t.variants) for (const c of [...v.palette, ...(v.archivedColours ?? [])]) if (!allColours.has(c.id)) allColours.set(c.id, c);
const SURF = ['floor', 'wall', 'ceiling'];
const SIBLINGS = { curtains: ['curtains', 'blinds'], blinds: ['curtains', 'blinds'], chandelier: ['chandelier', 'pendant'], pendant: ['chandelier', 'pendant'] };
const file = (p) => join(PUB, 'catalogue', p.split('?')[0]);
const usable = (x) => x?.preview && !x.previewPlaceholder && x.previewApproved !== false && existsSync(file(x.preview));

/** Same targets as the studio's slotChanges(): surfaces by object id, the rest by the object's own type (+ siblings). */
function targets(roomId, room, kind, it) {
  const map = d.objectMap[roomId] ?? {};
  return room.objects.filter((o) => {
    const own = map[o.id];
    if (!own) return false;
    const s = SURF.find((x) => o.id.startsWith(`${x}-`));
    const cat = s ?? catOfType.get(own);
    if (kind && !kind.categories.includes(cat)) return false;
    if (s) return it.slot === s && catOfType.get(it.type) === s;
    return it.slot === own && [own, ...(SIBLINGS[own] ?? [])].includes(it.type);
  });
}

const jobs = [];
for (const { id: roomId } of rooms) {
  const room = JSON.parse(readFileSync(join(PUB, 'rooms', roomId, 'room.json'), 'utf8'));
  const kind = d.roomKinds.find((k) => k.room === roomId);
  for (const look of d.looks ?? []) {
    const edits = [];
    for (const it of room.lookItems?.[look.id] ?? look.items) {   // the room's own items when it has them (bathroom)
      const t = types.get(it.type), v = t?.variants.find((x) => x.id === it.variant);
      if (!t || !v) continue;
      const col = v.palette.find((c) => c.id === it.colour) ?? v.archivedColours?.find((c) => c.id === it.colour) ?? allColours.get(it.colour);
      const fin = Object.values(v.options ?? {}).flat().find((o) => o?.id === it.surface);
      const category = catOfType.get(t.id);
      const ref = usable(col) && v.palette.some((c) => c.id === col.id) ? col.preview : usable(v) ? v.preview : null;
      for (const o of targets(roomId, room, kind, it)) {
        const surface = SURFACE_CATEGORIES.includes(category);
        edits.push({ label: o.label.toLowerCase(), category, typeSlug: t.id, typeName: t.name, variantName: v.name, colourName: col?.name, hex: col?.hex,
          finishName: fin?.name, mode: surface ? 'surface' : ref ? 'product' : 'recolour', refKey: ref, template: null });
      }
    }
    if (edits.length) jobs.push({ roomId, room, kind, look, edits });
  }
}

const out = (j) => join(PUB, 'rooms', j.roomId, 'looks', `${j.look.id}.webp`);
const todo = jobs.filter((j) => (!only || only.has(`${j.roomId}:${j.look.id}`)) && (force || !existsSync(out(j))));
console.log(`${jobs.length} looks, ${todo.length} to make, ${PAR} at a time, cap $${CAP.toFixed(2)} at $${PRICE}/image`);
if (dry) { for (const j of todo) console.log(j.roomId, j.look.id, j.edits.map((e) => `${e.label}:${e.mode}${e.refKey ? '+ref' : ''}`).join(', ')); process.exit(0); }

let spent = 0, made = 0, failed = 0;
const queue = [...todo];
async function worker() {
  for (let j = queue.shift(); j; j = queue.shift()) {
    if (spent + PRICE > CAP + 1e-9) { console.log('budget cap reached: stopping'); queue.length = 0; return; }
    spent += PRICE;          // booked before the call
    const { prompt, refs } = buildPrompt({ roomType: (j.kind?.name ?? 'room').toLowerCase(), edits: j.edits });
    const [W, H] = j.room.size;
    try {
      const res = await edit({ room: readFileSync(join(PUB, 'rooms', j.roomId, j.room.photo)), refs: refs.map((k) => readFileSync(file(k))), prompt, width: W, height: H });
      mkdirSync(dirname(out(j)), { recursive: true });
      await sharp(res.image).resize(W, H, { fit: 'fill' }).webp({ quality: 82 }).toFile(out(j));
      made++; console.log(`ok   ${j.roomId}/${j.look.id} (${refs.length} refs)  $${spent.toFixed(2)}`);
    } catch (e) { failed++; console.log(`fail ${j.roomId}/${j.look.id}: ${String(e?.message).slice(0, 160)}`); }
  }
}
await Promise.all(Array.from({ length: PAR }, worker));

// manifest per room: every look image on disk
for (const { id: roomId } of rooms) {
  const list = (d.looks ?? []).filter((l) => existsSync(join(PUB, 'rooms', roomId, 'looks', `${l.id}.webp`))).map((l) => ({ id: l.id, name: l.name, image: `looks/${l.id}.webp` }));
  if (list.length) writeFileSync(join(PUB, 'rooms', roomId, 'looks.json'), JSON.stringify({ engine: 'muse', looks: list }, null, 1) + '\n');
}
console.log(`made ${made}, failed ${failed}, booked $${spent.toFixed(2)}`);
