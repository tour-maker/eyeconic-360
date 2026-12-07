// Admin "Room pipeline" (read only): shows Meet's AI engine as it is, by IMPORTING his modules (db/restyle.mjs,
// db/prompt.mjs, db/generate.mjs, db/themeCache.mjs, db/verify.mjs, db/providers). Nothing here copies his prompt text,
// and nothing here calls a model: "preview" builds the prompt with his own functions, "test run" shows the request
// that would be sent and stops there. Called only from api/admin/[action].ts after the admin session check.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { THEMES, BUDGETS, BUDGET_NAMES, restyleOf, restylePrompt } from '../db/restyle.mjs';
import { buildPrompt, cleanCustom, MAX_REFS, MAX_EDITS, CUSTOM_MAX, SURFACE_CATEGORIES } from '../db/prompt.mjs';
import * as promptMod from '../db/prompt.mjs';
import { layerKey, MAX_QUICK } from '../db/generate.mjs';
import * as themeCache from '../db/themeCache.mjs';
import { stressPrompt } from '../db/verify.mjs';
import { PROVIDERS, available, aiSettings, costOf } from '../db/providers/index.mjs';
import * as roomsMod from '../db/rooms.mjs';
import { resolveSelections } from '../db/selections.mjs';
import { storage } from '../db/storage.mjs';
import THEME_ITEMS from '../src/themes.json';

const web = (...p: string[]) => resolve(process.cwd(), ...p);
const P: any = promptMod;
// not in their .d.mts files (Meet's): read through the module object
const { themeSlot, SIZES } = themeCache as any;
const WORK_PX: number = (roomsMod as any).WORK_PX;
// a "database" that always fails: aiSettings() / available() then use their own defaults (laptop, no DATABASE_URL)
const noDb: any = () => { throw new Error('no database'); };

/** A default written in his source as `process.env.NAME || 'value'`, read from the file (not exported), or null. */
async function envDefault(file: string, name: string): Promise<string | null> {
  try {
    const src = await readFile(web('db', file), 'utf8');
    return new RegExp(`process\\.env\\.${name}\\s*\\|\\|\\s*(?:process\\.env\\.\\w+\\s*\\|\\|\\s*)?'([^']+)'`).exec(src)?.[1] ?? null;
  } catch { return null; }
}
const isSet = (k: string) => !!process.env[k];

async function demoRooms(): Promise<{ id: string; name: string }[]> {
  try { return JSON.parse(await readFile(web('public', 'studio', 'rooms', 'index.json'), 'utf8')); } catch { return []; }
}
// roomType of a demo area: api/rooms.ts keeps the map (DEMO_TYPE) unexported, so it is derived from the id the same way.
const demoType = (id: string) => ({ living: 'living_room', kitchen: 'kitchen', bedroom: 'bedroom', bathroom: 'bathroom', dining: 'dining_room' } as Record<string, string>)[id.split('-')[0]] ?? 'other';

const SAMPLE_THEME = THEMES[0];

/** Every node of the canvas with the text and settings his engine uses. */
export async function pipelineInfo(sql: any | null) {
  const db = sql ?? noDb;
  const settings = await aiSettings(db);
  const avail = await available(db).catch(() => []);
  const [museModel, nanoModel, verifyModel] = await Promise.all([envDefault('providers/muse.mjs', 'MUSE_MODEL'), envDefault('providers/nano.mjs', 'NANO_MODEL'), envDefault('verify.mjs', 'VERIFY_MODEL')]);
  const defaults: Record<string, string | null> = { muse: museModel, 'nano-banana-2': nanoModel, grok: null };
  const models = Object.entries(PROVIDERS as Record<string, any>).map(([id, p]) => ({
    id, name: p.name, keyEnv: p.keyEnv, keySet: isSet(p.keyEnv), ready: !!p.ready, enabled: settings.enabled.includes(id), default: settings.default === id,
    available: avail.some((a: any) => a.id === id), costUsd: costOf(id), modelDefault: defaults[id],
    modelEnv: id === 'muse' ? 'MUSE_MODEL' : id === 'nano-banana-2' ? 'NANO_MODEL' : null,
  }));
  return {
    rooms: await demoRooms(),
    themes: THEMES, budgets: BUDGETS, budgetNames: BUDGET_NAMES, sizes: SIZES,
    nodes: [
      { id: 'theme', title: 'Theme + budget rules', source: 'db/restyle.mjs', settings: { themes: THEMES.length, budgets: Object.keys(BUDGETS) },
        blocks: [
          ...THEMES.map((t: any) => ({ label: `Theme · ${t.name} (${t.id})`, text: t.look })),
          ...Object.entries(BUDGETS).map(([k, v]) => ({ label: `Budget · ${(BUDGET_NAMES as any)[k]} (${k})`, text: v as string })),
        ] },
      { id: 'photo', title: 'Room photo / version', source: 'db/generate.mjs, db/rooms.mjs', settings: { workPx: WORK_PX, sizes: SIZES, maxQuickBytes: MAX_QUICK, demoRooms: (await demoRooms()).map((r) => r.id) },
        blocks: [{ label: 'Version', text: 'base = an earlier done version: its picture becomes the photo the model edits (startGeneration "editing"). Theme pictures are cached only for demo rooms and never when editing.' }] },
      { id: 'products', title: 'Catalogue products + reference pictures', source: 'src/themes.json, db/selections.mjs, db/prompt.mjs', settings: { maxRefs: MAX_REFS, maxEdits: MAX_EDITS, surfaceCategories: SURFACE_CATEGORIES, themeRows: (THEME_ITEMS as any[]).length },
        blocks: [
          { label: 'Reference rule (REF_RULE)', text: P.REF_RULE },
          ...Object.entries(P.SIZE_FALLBACK ?? {}).map(([k, v]) => ({ label: `Size fallback · ${k}`, text: v as string })),
          ...(THEME_ITEMS as any[]).map((t) => ({ label: `themes.json · ${t.id}`, text: ['high', 'premium', 'value'].map((b) => `${b}: ${(t[b] ?? []).map((i: any) => `${i.slot}=${i.type}/${i.variant}${i.colour ? '/' + i.colour : ''}`).join(', ')}`).join('\n') })),
        ] },
      { id: 'edit', title: 'Edit / marking', source: 'db/prompt.mjs (buildPrompt), db/restyle.mjs (restylePrompt)', settings: { customMax: CUSTOM_MAX },
        blocks: [
          { label: `restylePrompt (sample: ${SAMPLE_THEME.name}, luxury, living room, no products)`, text: restylePrompt({ roomType: 'living_room', theme: SAMPLE_THEME, budget: 'luxury' }) },
          { label: 'buildPrompt (sample: one floor change, no picture)', text: buildPrompt({ roomType: 'living_room', edits: [{ label: 'floor', category: 'floor', typeName: 'Floor', variantName: 'sample', mode: 'surface' }] }).prompt },
        ] },
      { id: 'model', title: 'Model (Muse, backup)', source: 'db/providers/index.mjs', settings: { default: settings.default, enabled: settings.enabled, aiPreviewsOn: settings.pipeline, dailyBudgetUsd: settings.dailyBudgetUsd, perVisitorHour: settings.perVisitorHour, parallel: process.env.GEN_PARALLEL || '3 (default)', models },
        blocks: [{ label: 'Order', text: 'The chosen model first, then every other available model as backup, each call booked against the daily budget first.' }] },
      { id: 'check', title: 'Check', source: 'db/verify.mjs (checkChanges)', settings: { model: verifyModel, modelEnv: 'VERIFY_MODEL', keyEnv: 'GEMINI_KEY', keySet: isSet('GEMINI_KEY'), costUsd: costOf('verify'), aiVerifyEnv: process.env.AI_VERIFY === 'off' ? 'off' : 'on (default)' },
        blocks: [{ label: 'When it runs', text: 'Only for edits, never for theme pictures (check: !restyle); only with a daily budget; off when AI_VERIFY=off; one yes/no per change.' }] },
      { id: 'retry', title: 'Retry', source: 'db/verify.mjs (stressPrompt), db/generate.mjs', settings: { retriesAfterCheck: 1, layerAttempts: 2, minChangeEnv: process.env.AI_MIN_CHANGE ? 'set' : '6 (default)' },
        blocks: [{ label: 'stressPrompt (sample: one missed change)', text: stressPrompt('<the prompt above>', ['Floor: sample']) }] },
      { id: 'cache', title: 'Cache', source: 'db/themeCache.mjs (themeSlot), db/generate.mjs (layerKey)', settings: { themeKeyFields: ['demo room', 'size', 'theme id', 'budget', 'prompt', 'reference keys', 'room photo sha256'], themeKeyPrefix: 'theme:', layerKeyFields: ['room ref', 'part', 'variantId', 'colourId', 'colourName', 'hex', 'finishName', 'mode', 'prompt'] },
        blocks: [{ label: 'Rule', text: 'Demo-room theme pictures only, never uploads or edits; every colour/finish name must be in the published catalogue. Same key = no model call.' }] },
      { id: 'output', title: 'Output', source: 'db/generate.mjs (runJob, view)', settings: { files: ['clients/<client>/rooms/<room>/gen/v<N>-raw.png', 'clients/<client>/rooms/<room>/gen/v<N>.jpg', 'themes/<demo>/<key>.jpg (+ -thumb.jpg)'] },
        blocks: [{ label: 'Saved', text: 'generations row: status, provider_used, model, result/raw image, secs, drift, pasted_back, notes, cost.' }] },
    ],
  };
}

type Sel = { area?: { label?: string; whole?: boolean }; type?: string; variant?: string; colour?: string; colourName?: string; hex?: string; surfaceName?: string };

/** No database (laptop): the edits from the published dataset.json, the same fields resolveSelections() gives. */
async function editsFromDataset(items: Sel[]) {
  const d = JSON.parse(await readFile(web('public', 'studio', 'catalogue', 'dataset.json'), 'utf8'));
  const out: any[] = [];
  for (const s of items) {
    const cat = d.categories.find((c: any) => [...(c.types ?? []), ...(c.groups ?? []).flatMap((g: any) => g.types)].some((t: any) => t.id === s.type));
    const type = cat && [...(cat.types ?? []), ...(cat.groups ?? []).flatMap((g: any) => g.types)].find((t: any) => t.id === s.type);
    const v = type?.variants?.find((x: any) => x.id === s.variant);
    if (!v) continue;
    const col = v.palette?.find((c: any) => c.id === s.colour);
    const refKey = (col?.preview || v.preview || '').split('?')[0] || null;
    const surface = SURFACE_CATEGORIES.includes(cat.id);
    out.push({ label: s.area?.label ?? type.name, category: cat.id, typeSlug: type.id, typeName: type.name, variantName: v.name, colourName: col?.name ?? s.colourName, hex: col?.hex ?? s.hex,
      finishName: s.surfaceName, mode: surface ? 'surface' : refKey ? 'product' : 'recolour', refKey: refKey ? `catalogue/${refKey}` : null, template: null });
  }
  return out;
}

/** Same inputs startGeneration() uses -> the exact prompt, the reference pictures, the cache slot and (test) the request. */
export async function pipelinePreview(sql: any | null, body: any) {
  const rooms = await demoRooms();
  const demo = String(body?.room ?? '');
  if (!rooms.some((r) => r.id === demo)) throw Object.assign(new Error('Unknown demo area.'), { status: 400 });
  const selections: any[] = Array.isArray(body?.selections) ? body.selections.slice(0, MAX_EDITS + 1) : [];
  const wanted = selections[0]?.restyle;
  const restyle = wanted ? restyleOf(wanted) : null;
  if (wanted && !restyle) throw Object.assign(new Error('That theme is not available.'), { status: 400 });
  const items: Sel[] = restyle ? selections.slice(1) : selections;
  const meta = JSON.parse(await readFile(web('public', 'studio', 'rooms', demo, 'room.json'), 'utf8'));
  const room = { demoRoom: demo, roomType: demoType(demo), width: meta.size?.[0], height: meta.size?.[1], zones: [] as any[] };

  let edits: any[] = [], source = 'none';
  if (items.length) {
    if (sql) { edits = await resolveSelections(sql, room, items); source = 'database (resolveSelections)'; }
    else { edits = await editsFromDataset(items); source = 'dataset.json (no database on this server)'; }
  }
  if (!restyle && !edits.length) throw Object.assign(new Error('Pick a theme, or turn on the products.'), { status: 400 });
  // the same call startGeneration makes (restyleBuild / buildPrompt)
  const built = restyle
    ? { prompt: restylePrompt({ roomType: room.roomType, ...restyle, products: edits } as any), refs: edits.map((e) => e.refKey).filter(Boolean) as string[] }
    : buildPrompt({ roomType: room.roomType, edits, customText: body?.customText });
  let urlOf = (k: string) => (k.startsWith('catalogue/') ? `/studio/${k}` : k);
  if (sql) { try { const st = storage(); urlOf = (k) => (k.startsWith('catalogue/') ? `/studio/${k}` : st.url(k)); } catch { /* keep */ } }
  const size = SIZES.includes(wanted?.size) ? wanted.size : 'Medium';
  const slot = restyle ? await themeSlot(room, { size, ...restyle }, built, edits).catch(() => null) : null;
  const refs = built.refs.map((k: string, i: number) => ({ key: k, url: urlOf(k), place: i + 2, for: edits.find((e) => e.refKey === k)?.label ?? '' }));
  const out: any = {
    prompt: built.prompt, roomType: room.roomType, editsSource: source,
    edits: edits.map((e) => ({ label: e.label, mode: e.mode, typeName: e.typeName, variantName: e.variantName, colourName: e.colourName ?? null, hex: e.hex ?? null, finishName: e.finishName ?? null, refKey: e.refKey ?? null })),
    photo: `/studio/rooms/${demo}/${meta.photo}`, refs,
    check: !restyle, cache: slot ? { key: slot.key, roomRef: slot.roomRef, ref: slot.ref, file: slot.file } : null,
    layerKeys: restyle ? [] : edits.map((e) => layerKey(room, e, buildPrompt({ roomType: room.roomType, edits: [e] }).prompt)),
    customText: restyle ? null : cleanCustom(body?.customText) || null,
  };
  if (body?.test) {
    const db = sql ?? noDb;
    const settings = await aiSettings(db);
    const avail = (await available(db).catch(() => [])).map((a: any) => a.id);
    const chosen = avail[0] ?? settings.default;
    out.request = {
      sent: false, note: 'not sent — enable later',
      order: [chosen, ...avail.filter((x: string) => x !== chosen)],
      call: { provider: chosen, args: { room: out.photo, refs: refs.map((r: any) => r.url), prompt: built.prompt, width: room.width, height: room.height } },
      job: { check: !restyle, noPaste: false, shared: out.cache, budgetUsd: settings.dailyBudgetUsd, aiPreviewsOn: settings.pipeline },
    };
  }
  return out;
}
