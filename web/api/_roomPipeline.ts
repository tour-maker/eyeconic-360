// Admin "Room pipeline" (read only): shows Meet's AI engine as it is, by IMPORTING his modules (db/restyle.mjs,
// db/prompt.mjs, db/generate.mjs, db/themeCache.mjs, db/verify.mjs, db/providers). Nothing here copies his prompt text,
// and nothing here calls a model: "preview" builds the prompt with his own functions, "test run" shows the request
// that would be sent and stops there. Called only from api/admin/[action].ts after the admin session check.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { THEMES, BUDGETS, BUDGET_NAMES, restyleOf } from '../db/restyle.mjs';
import { buildPrompt, cleanCustom, MAX_REFS, MAX_EDITS, CUSTOM_MAX, SURFACE_CATEGORIES, FINISH_CATEGORIES } from '../db/prompt.mjs';
import * as promptMod from '../db/prompt.mjs';
import { layerKey, MAX_QUICK } from '../db/generate.mjs';
import * as genMod from '../db/generate.mjs';
import { DEMO_TYPE } from './rooms';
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
// roomType of a demo area: Meet's DEMO_TYPE map from api/rooms.ts, the same lookup it uses.
const demoType = (id: string) => DEMO_TYPE[id.split('-')[0]] ?? 'other';
// generate.mjs exports (not in its .d.mts): restyleBuild, MIN_CHANGE, MAX_PARALLEL
const G: any = genMod;


/** Every node of the canvas with the text and settings his engine uses. */
export async function pipelineInfo(sql: any | null) {
  const db = sql ?? noDb;
  const settings = await aiSettings(db);
  const avail = await available(db).catch(() => []);
  const [museModel, nanoModel, verifyModel] = await Promise.all([envDefault('providers/muse.mjs', 'MUSE_MODEL'), envDefault('providers/nano.mjs', 'NANO_MODEL'), envDefault('verify.mjs', 'VERIFY_MODEL')]);
  const defaults: Record<string, string | null> = { muse: museModel, 'nano-banana-2': nanoModel, grok: null };
  const models = Object.entries(PROVIDERS as Record<string, any>).map(([id, p]) => ({
    id, name: p.name, keyEnv: p.keyEnv, keySet: p.hasKey ? !!p.hasKey() : isSet(p.keyEnv), ready: !!p.ready, enabled: settings.enabled.includes(id), default: settings.default === id,
    available: avail.some((a: any) => a.id === id), costUsd: costOf(id), modelDefault: defaults[id],
    modelEnv: id === 'muse' ? 'MUSE_MODEL' : id === 'nano-banana-2' ? 'NANO_MODEL' : null,
  }));
  return {
    rooms: await demoRooms(),
    themes: THEMES, budgets: BUDGETS, budgetNames: BUDGET_NAMES, sizes: SIZES,
    nodes: [
      { id: 'theme', title: 'Theme rules', source: 'db/restyle.mjs · THEMES, restyleOf()', settings: { themes: THEMES.length },
        blocks: THEMES.map((t: any) => ({ label: `${t.name} (${t.id})`, text: t.look })) },
      { id: 'budget', title: 'Budget rules', source: 'db/restyle.mjs · BUDGETS, BUDGET_NAMES', settings: { budgets: Object.keys(BUDGETS), sizes: SIZES },
        blocks: Object.entries(BUDGETS).map(([k, v]) => ({ label: `${(BUDGET_NAMES as any)[k]} (${k})`, text: v as string })) },
      { id: 'roomtype', title: 'Room type', source: 'api/rooms.ts · DEMO_TYPE', settings: { DEMO_TYPE },
        blocks: [{ label: 'Rule', text: "The demo area id before the dash picks the room type (unknown = 'other'); the prompt writes it with a space." }] },
      { id: 'photo', title: 'Room photo / version', source: 'db/generate.mjs · startGeneration() (base); db/rooms.mjs · WORK_PX', settings: { workPx: WORK_PX, sizes: SIZES, maxQuickBytes: MAX_QUICK, demoRooms: (await demoRooms()).map((r) => r.id) },
        blocks: [{ label: 'Version', text: 'base = an earlier done version: its picture becomes the photo the model edits (startGeneration "editing"). Theme pictures are cached only for demo rooms and never when editing.' }] },
      { id: 'product', title: 'Catalogue product', source: 'src/themes.json + src/themeItems.ts · themeItems(); db/selections.mjs · resolveSelections()', settings: { maxRefs: MAX_REFS, maxEdits: MAX_EDITS, surfaceCategories: SURFACE_CATEGORIES, themeRows: (THEME_ITEMS as any[]).length },
        blocks: [
          { label: 'Reference rule (REF_RULE)', text: P.REF_RULE },
          ...Object.entries(P.SIZE_FALLBACK ?? {}).map(([k, v]) => ({ label: `Size fallback · ${k}`, text: v as string })),
        ] },
      { id: 'edit', title: 'Edit / marking', source: 'db/prompt.mjs · editLine(), buildPrompt(); db/restyle.mjs · restylePrompt() (productBlock)', settings: { customMax: CUSTOM_MAX },
        blocks: [] },
      { id: 'builder', title: 'Prompt builder', source: 'db/generate.mjs · restyleBuild(); db/prompt.mjs · buildPrompt()', settings: {},
        blocks: [{ label: 'Which one', text: 'A theme picture: restyleBuild -> restylePrompt (db/restyle.mjs). Changes only: buildPrompt (db/prompt.mjs). The same call startGeneration makes.' }] },
      { id: 'prompt', title: 'Final prompt', source: 'db/generate.mjs · startGeneration() -> runJob()', settings: {}, blocks: [] },
      { id: 'model', title: 'Model (Muse, backup)', source: 'db/providers/index.mjs · PROVIDERS, available(), aiSettings()', settings: { default: settings.default, enabled: settings.enabled, aiPreviewsOn: settings.pipeline, dailyBudgetUsd: settings.dailyBudgetUsd, perVisitorHour: settings.perVisitorHour, parallel: G.MAX_PARALLEL(), models },
        blocks: [{ label: 'Order', text: 'The chosen model first, then every other available model as backup, each call booked against the daily budget first.' }] },
      { id: 'check', title: 'Check', source: 'db/verify.mjs · checkChanges()', settings: { model: verifyModel, modelEnv: 'VERIFY_MODEL', keyEnv: 'GEMINI_KEY', keySet: isSet('GEMINI_KEY'), costUsd: costOf('verify'), aiVerifyEnv: process.env.AI_VERIFY === 'off' ? 'off' : 'on (default)' },
        blocks: [{ label: 'When it runs', text: 'Only for edits, never for theme pictures (check: !restyle); only with a daily budget; off when AI_VERIFY=off; one yes/no per change.' }] },
      { id: 'retry', title: 'Retry', source: 'db/verify.mjs · stressPrompt(); db/generate.mjs · runJob(), MIN_CHANGE', settings: { minChange: G.MIN_CHANGE(), retriesAfterCheck: '1 (written inline in runJob, not a constant)', layerAttempts: '2 (written inline in runLayers, not a constant)' },
        blocks: [] },
      { id: 'cache', title: 'Cache', source: 'db/themeCache.mjs · themeSlot(); db/generate.mjs · layerKey()', settings: { themeKeyFields: ['demo room', 'size', 'theme id', 'budget', 'prompt', 'reference keys', 'room photo sha256'], themeKeyPrefix: 'theme:', layerKeyFields: ['room ref', 'part', 'variantId', 'colourId', 'colourName', 'hex', 'finishName', 'mode', 'prompt'] },
        blocks: [{ label: 'Rule', text: 'Demo-room theme pictures only, never uploads or edits; every colour/finish name must be in the published catalogue. Same key = no model call.' }] },
      { id: 'output', title: 'Output', source: 'db/generate.mjs · runJob(), view()', settings: { files: ['clients/<client>/rooms/<room>/gen/v<N>-raw.png', 'clients/<client>/rooms/<room>/gen/v<N>.jpg', 'themes/<demo>/<key>.jpg (+ -thumb.jpg)'] },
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
      finishName: s.surfaceName, mode: surface ? 'surface' : FINISH_CATEGORIES.includes(cat.id) && (refKey || col?.name || s.colourName) ? 'finish' : refKey ? 'product' : 'recolour', refKey: refKey ? `catalogue/${refKey}` : null, template: null });
  }
  return out;
}

/** Same inputs startGeneration() uses -> the exact prompt, the reference pictures, the cache slot and (test) the request,
 *  plus one value per canvas node for this example and the coloured spans of the final prompt. */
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
    ? G.restyleBuild(room, restyle, edits) as { prompt: string; refs: string[]; lines?: string[] }
    : buildPrompt({ roomType: room.roomType, edits, customText: body?.customText }) as { prompt: string; refs: string[]; lines?: string[] };
  let urlOf = (k: string) => (k.startsWith('catalogue/') ? `/studio/${k}` : k);
  if (sql) { try { const st = storage(); urlOf = (k) => (k.startsWith('catalogue/') ? `/studio/${k}` : st.url(k)); } catch { /* keep */ } }
  const size = SIZES.includes(wanted?.size) ? wanted.size : 'Medium';
  const slot = restyle ? await themeSlot(room, { size, ...restyle }, built, edits).catch(() => null) : null;
  const refs = built.refs.map((k: string, i: number) => ({ key: k, url: urlOf(k), place: i + 2, for: edits.find((e) => e.refKey === k)?.label ?? '' }));
  const photo = `/studio/rooms/${demo}/${meta.photo}`;
  const customText = restyle ? null : cleanCustom(body?.customText) || null;
  const layerKeys: string[] = restyle ? [] : edits.map((e) => layerKey(room, e, buildPrompt({ roomType: room.roomType, edits: [e] }).prompt));

  const db = sql ?? noDb;
  const settings = await aiSettings(db);
  const avail: string[] = (await available(db).catch(() => [])).map((a: any) => a.id);
  const chosen = avail[0] ?? settings.default;
  const order = [chosen, ...avail.filter((x) => x !== chosen)];
  const prompt = built.prompt;
  const roomWords = room.roomType.replace('_', ' ');
  const missed = edits.slice(0, 2).map((e) => `${e.typeName}: ${e.variantName}`);

  // ---- the example's value in every node (read from the objects above; nothing of his text is re-written) ----
  const prodIds = edits.map((_, i) => `product-${i}`);
  const values: Record<string, any> = {
    theme: restyle ? { summary: restyle.theme.name, text: restyle.theme.look, settings: { id: restyle.theme.id, name: restyle.theme.name } }
      : { summary: 'No theme (changes only)', text: '', settings: { theme: null } },
    budget: restyle ? { summary: `${(BUDGET_NAMES as any)[restyle.budget]} budget (${restyle.budget})`, text: (BUDGETS as any)[restyle.budget], settings: { budget: restyle.budget, size } }
      : { summary: 'Not used without a theme', text: '', settings: { budget: null } },
    roomtype: { summary: room.roomType, text: `DEMO_TYPE['${demo.split('-')[0]}'] -> '${room.roomType}', written "${roomWords}" in the prompt`, settings: { demoRoom: demo, roomType: room.roomType } },
    photo: { summary: `${meta.name ?? demo} · ${room.width}x${room.height}`, image: photo, text: 'The first image of the request: the canvas the model edits. A preview has no base version.', settings: { photo, width: room.width, height: room.height, workPx: WORK_PX, base: null } },
    edit: restyle
      ? { summary: edits.length ? `${edits.length} products, whole room` : 'Whole room, no products', text: edits.length ? 'Theme pictures list the products inside restylePrompt (productBlock). No red marking: the whole room changes.' : 'No products: the model designs the furniture itself.', settings: { marking: 'none (whole room)', products: edits.length, editsSource: source } }
      : { summary: `${edits.length} change${edits.length === 1 ? '' : 's'}${customText ? ' + client text' : ''}`, text: (built.lines ?? []).join('\n\n'), settings: { modes: edits.map((e) => e.mode), customText, editsSource: source } },
    builder: restyle
      ? { summary: 'restyleBuild -> restylePrompt', text: `restyleBuild(room, { theme: '${restyle.theme.id}', budget: '${restyle.budget}' }, ${edits.length} edits)`, settings: { fn: 'restyleBuild', refs: built.refs.length } }
      : { summary: 'buildPrompt', text: `buildPrompt({ roomType: '${room.roomType}', edits: ${edits.length}, customText })`, settings: { fn: 'buildPrompt', refs: built.refs.length } },
    prompt: { summary: `${prompt.length} characters · ${1 + refs.length} images`, text: prompt, settings: { chars: prompt.length, images: 1 + refs.length } },
    model: { summary: `${chosen ?? 'none'} first${order.length > 1 ? `, then ${order.slice(1).join(', ')}` : ''}`, text: 'The chosen model first, then every other available model as backup.', settings: { order, default: settings.default, enabled: settings.enabled, aiPreviewsOn: settings.pipeline, parallel: G.MAX_PARALLEL() } },
    check: { summary: restyle ? 'Off (theme picture)' : 'On: one yes/no per change', text: restyle ? 'check: !restyle, so theme pictures are not checked.' : edits.map((e) => `${e.typeName}: ${e.variantName}`).join('\n'), settings: { check: !restyle } },
    retry: { summary: restyle ? 'No check, so no stress retry' : `Stress retry when a change is missed`, text: restyle ? '' : stressPrompt('<the prompt above>', missed), settings: { minChange: G.MIN_CHANGE(), stressRetry: !restyle } },
    cache: { summary: slot ? `${slot.key.slice(0, 20)}…` : restyle ? 'Not cached for this example' : `${layerKeys.length} layer key${layerKeys.length === 1 ? '' : 's'}`, text: slot ? JSON.stringify(slot, null, 2) : layerKeys.join('\n'), settings: { cache: slot, layerKeys } },
    output: { summary: slot ? slot.file : 'clients/<client>/rooms/<room>/gen/v<N>.jpg', text: 'A generations row: status, provider_used, model, result image, cost.', settings: { file: slot?.file ?? 'clients/<client>/rooms/<room>/gen/v<N>.jpg' } },
  };
  edits.forEach((e, i) => {
    const ref = refs.find((r: any) => r.key === e.refKey);
    values[prodIds[i]] = {
      title: [e.typeName, e.variantName].filter(Boolean).join(' · '),
      summary: [e.colourName, e.finishName, e.hex].filter(Boolean).join(' · ') || e.mode,
      image: ref?.url ?? null, place: ref?.place ?? null, text: '',
      settings: { label: e.label, mode: e.mode, category: e.category, type: e.typeSlug, typeName: e.typeName, variantName: e.variantName, colourName: e.colourName ?? null, hex: e.hex ?? null, finishName: e.finishName ?? null, refKey: e.refKey ?? null, imagePlace: ref?.place ?? null },
    };
  });

  // ---- spans: where each node's own text sits inside the built prompt (located with indexOf, never rebuilt) ----
  const spans: { start: number; end: number; node: string; label: string }[] = [];
  const add = (start: number, end: number, node: string, label: string) => { if (start >= 0 && end > start) spans.push({ start, end, node, label }); };
  const all = (text: string, node: string, label: string) => { if (!text) return; for (let i = prompt.indexOf(text); i >= 0; i = prompt.indexOf(text, i + text.length)) add(i, i + text.length, node, label); };
  const lineEnd = (i: number) => { const e = prompt.indexOf('\n', i); return e < 0 ? prompt.length : e; };
  const section = (head: string, node: string, label: string) => { const s = prompt.indexOf(head); if (s < 0) return; const e = prompt.indexOf('\n\n', s); add(s, e < 0 ? prompt.length : e, node, label); };
  if (restyle) {
    all(restyle.theme.look, 'theme', 'theme look');
    all(restyle.theme.name, 'theme', 'theme name');
    all((BUDGETS as any)[restyle.budget], 'budget', 'budget text');
    const cp = prompt.indexOf('CATALOGUE PRODUCTS');
    if (cp >= 0) {
      add(cp, lineEnd(cp), 'edit', 'products heading');
      let last = lineEnd(cp);
      edits.forEach((e, i) => {
        const at = prompt.indexOf(`\n- ${[e.typeName, e.variantName].filter(Boolean).join(', ')}`, cp);
        if (at < 0) return;
        add(at + 1, lineEnd(at + 1), prodIds[i], 'product line');
        last = Math.max(last, lineEnd(at + 1));
      });
      const e = prompt.indexOf('\n\n', last);
      add(last + 1, e < 0 ? prompt.length : e, 'edit', 'product rules');
    }
    section('THIS IS AN IN-PLACE REPLACEMENT', 'builder', 'in-place rules');
    section('KEEP THE ARCHITECTURE EXACTLY AS IT IS:', 'builder', 'architecture rules');
  } else {
    (built.lines ?? []).forEach((l, i) => { const at = prompt.indexOf(l); if (at >= 0) add(at, at + l.length, prodIds[i], 'edit line'); });
    if (customText) all(customText, 'edit', 'client text');
    const r = prompt.indexOf('The FIRST image is'); if (r >= 0) add(r, lineEnd(r), 'photo', 'image roles');
    section('PRESERVE THE ORIGINAL (strict):', 'builder', 'architecture rules');
    for (const h of ['PRODUCT FIDELITY', 'REPLACE = REMOVE FIRST', 'CORRECT SCALE', 'PERFECT FIT AND PLACEMENT']) section(h, 'edit', 'product rules');
  }
  section('FINAL CHECK before answering', 'builder', 'final check');
  all(roomWords, 'roomtype', 'room type');
  // keep the first (longest) span at each place: no overlaps
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: typeof spans = [];
  for (const s of spans) if (!kept.length || s.start >= kept[kept.length - 1].end) kept.push(s);

  const out: any = {
    prompt, roomType: room.roomType, editsSource: source,
    edits: edits.map((e) => ({ label: e.label, mode: e.mode, typeName: e.typeName, variantName: e.variantName, colourName: e.colourName ?? null, hex: e.hex ?? null, finishName: e.finishName ?? null, refKey: e.refKey ?? null })),
    photo, refs, check: !restyle, cache: slot ? { key: slot.key, roomRef: slot.roomRef, ref: slot.ref, file: slot.file } : null,
    layerKeys, customText, values, products: prodIds, spans: kept,
  };
  if (body?.test) {
    out.request = {
      sent: false, note: 'not sent — enable later',
      order,
      call: { provider: chosen, args: { room: photo, refs: refs.map((r: any) => r.url), prompt, width: room.width, height: room.height } },
      job: { check: !restyle, noPaste: false, shared: out.cache, budgetUsd: settings.dailyBudgetUsd, aiPreviewsOn: settings.pipeline },
    };
  }
  return out;
}
