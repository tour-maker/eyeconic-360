// Turns the visitor's picks into the edits the prompt builder needs, checking every id against the room and the catalogue.
// A pick names a part of the room and an item, in either form (at most MAX_EDITS, one per part):
//   by id    { zoneId, variantId, colourId? }                       (system UUIDs)
//   by name  { objectKey, type, variant, colour?, colourName?, hex?, surfaceName? }
//            what the studio keeps: the object id in room.json ("floor-1") and the catalogue slugs ("marble", "italian", "calacatta-gold");
//            colourName/hex/surfaceName are used when the colour is not in this variant's own list.
//   by area  { area: { mask, label? }, colourName, hex?, surfaceName? }
//            for the visitor's own photo: a PNG (white = the part to change) drawn in the studio, plus a colour and optional finish.
//   custom   { area: { mask, label } | { whole: true, label }, request?, image? }
//            the visitor's own words and / or a picture of their own product (data URL), instead of a catalogue item.
import sharp from 'sharp';
import { SURFACE_CATEGORIES, FINISH_CATEGORIES, MAX_EDITS, MAX_REFS, CUSTOM_MAX } from './prompt.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const HEX = /^#[0-9a-f]{6}$/i;
const bad = (m) => Object.assign(new Error(m), { status: 400 });
const name = (v, max = 60) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export const MAX_MASK = 2 * 1024 * 1024;
export const MAX_PICTURE = 2 * 1024 * 1024;

/** The visitor's own product picture: a data URL, checked and saved again as a plain JPEG (nothing else of the file is kept). */
async function readPicture(v) {
  if (v === undefined || v === null || v === '') return null;
  const no = () => bad('Your product picture could not be read. Please try a JPG or PNG.');
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(v));
  if (!m || m[1].length > MAX_PICTURE * 1.4) throw no();
  try { return await sharp(Buffer.from(m[1], 'base64')).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 88 }).toBuffer(); }
  catch { throw no(); }
}

/** A drawn area: decode the PNG (base64 or data URL), size-limit it, check it is a readable image. */
async function readMask(s) {
  if (s.area?.whole) return null;                       // no outline: everything of this kind
  const raw = String(s.area?.mask ?? '').replace(/^data:image\/png;base64,/, '');
  if (!raw || raw.length > MAX_MASK * 1.4 || !/^[A-Za-z0-9+/=]+$/.test(raw)) throw bad('The area you drew could not be read.');
  const mask = Buffer.from(raw, 'base64');
  if (mask.length > MAX_MASK) throw bad('The area you drew is too large.');
  try { const m = await sharp(mask).metadata(); if (m.format !== 'png') throw 0; } catch { throw bad('The area you drew could not be read.'); }
  return mask;
}

/** A drawn area without a catalogue item: a colour, or the visitor's own request / product picture. */
async function areaEdit(s, index) {
  const colourName = name(s.colourName);
  const request = name(s.request, CUSTOM_MAX);
  const image = await readPicture(s.image);
  const custom = !!(request || image);
  if (!colourName && !custom) throw bad('Pick a colour for the area you drew.');
  const mask = await readMask(s);
  if (!mask && !custom) throw bad('Pick an item, or draw the part you want to change.');
  const label = name(s.area?.label, 40) || `Drawn area ${index}`;
  return {
    mode: custom ? 'custom' : 'area', shown: label, areaMask: mask ?? undefined, label, category: 'area',
    colourName: colourName || undefined, hex: HEX.test(String(s.hex)) ? s.hex : undefined, finishName: name(s.surfaceName, 40) || undefined,
    ...(custom ? { whole: !!s.area?.whole, request: request || undefined, image: image ?? undefined } : {}),
  };
}
/** Pictures an area edit sends to the model: its marked photo and, for an own product, that picture. */
const areaRefs = (list) => list.reduce((n, e) => n + (e.areaMask ? 1 : 0) + (e.image ? 1 : 0), 0);

const WHOLE = { floor: 'floor', wall: 'walls', ceiling: 'ceiling' };
const wholeLabel = (v) => WHOLE[v.category] ?? `${v.type_name} (every one in the room)`;

/** A customer workspace's own products (added in its admin) are only in its catalogue copy, not in the product tables.
 *  The same shape as the database rows. Its texts are the workspace's own, so they are cleaned; its picture must be a
 *  catalogue picture (previews/…), never another stored file. */
function fromCatalogue(dataset, typeId, variantId, colourId) {
  for (const c of dataset?.categories ?? []) {
    const t = [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types ?? [])].find((x) => x.id === typeId);
    const v = t?.variants?.find((x) => x.id === variantId);
    if (!v) continue;
    const col = v.palette?.find((x) => x.id === colourId);
    const key = (p) => { const k = String(p ?? '').split('?')[0]; return /^previews\/[\w\-./]+\.(webp|png|jpe?g)$/.test(k) && !k.includes('..') ? k : null; };
    const asShown = !col || /^as shown$/i.test(col.name ?? '');   // the picture's own colour: nothing to repaint
    return {
      row: { variant_id: null, variant_name: name(v.name, 80), type_slug: t.id, type_name: name(t.name, 80), type_status: t.status ?? 'active', type_info: null, category: c.id,
        variant_img: key(v.preview), size_l: null, size_b: null, size_h: null },
      col: col ? { id: null, variant_id: null, status: 'active', name: asShown ? undefined : name(col.name, 40), hex: asShown || !HEX.test(String(col.hex)) ? undefined : col.hex, img: key(col.preview) } : null,
      asShown,
    };
  }
  return null;
}

export async function resolveSelections(sql, room, all, { catalogue = null } = {}) {
  if (!Array.isArray(all) || !all.length) throw bad('Choose at least one item.');
  if (all.length > MAX_EDITS) throw bad(`Choose at most ${MAX_EDITS} changes at a time.`);
  const areas = [];
  const selections = [];
  const hasItem = (s) => s?.variantId !== undefined || (s?.type !== undefined && s?.variant !== undefined);   // a drawn area can also carry a catalogue item
  for (const s of all) (s?.area && !hasItem(s) ? areas : selections).push(s);
  const areaEdits = [];
  for (const s of areas) areaEdits.push(await areaEdit(s, areaEdits.length + 1));
  if (areaRefs(areaEdits) > MAX_REFS) throw bad('Too many pictures in one go; choose fewer items.');
  if (!selections.length) return areaEdits;
  const zones = new Map((room.zones ?? []).map((z) => [z.id, z]));
  const byKey = new Map((room.zones ?? []).filter((z) => z.objectKey).map((z) => [z.objectKey, z]));

  // 1. which part of the room, and which variant (looked up by name when the pick is in name form)
  const picks = [];
  const seen = new Set();
  let drawn = 0;
  let own;   // the workspace's catalogue, read once, only when a pick is not in the product tables
  for (const s of selections) {
    const zone = s?.area ? { id: `area:${++drawn}`, label: name(s.area.label, 40) || `Drawn area ${drawn}`, areaMask: await readMask(s), whole: !!s.area.whole } : s?.zoneId !== undefined ? (UUID.test(String(s.zoneId)) ? zones.get(s.zoneId) : undefined) : (SLUG.test(String(s?.objectKey)) ? byKey.get(s.objectKey) : undefined);
    const byId = UUID.test(String(s?.variantId));
    const byName = s?.variantId === undefined && SLUG.test(String(s?.type)) && SLUG.test(String(s?.variant));
    if ((s?.zoneId !== undefined && !UUID.test(String(s.zoneId))) || (!byId && !byName) || (s.colourId && !UUID.test(String(s.colourId)))) throw bad('A selection is not valid.');
    if (!zone) throw bad('That part does not belong to this room.');
    if (seen.has(zone.id)) throw bad('Each part of the room can have only one choice.');
    seen.add(zone.id);
    let variantId = byId ? s.variantId : null;
    if (byName) variantId = (await sql`select v.id from variants v join types t on t.id = v.type_id where t.slug = ${s.type} and v.slug = ${s.variant}`)[0]?.id ?? null;
    if (!variantId && byName && catalogue) {
      const item = fromCatalogue(own ??= await catalogue(), s.type, s.variant, s.colour);
      if (item) {
        const plain = item.asShown && item.col;   // "As shown": send no colour name or code
        picks.push({ zone, own: item, variantId: null, colourId: null, colourName: plain ? '' : name(s.colourName), hex: !plain && HEX.test(String(s.hex)) ? s.hex : null, finish: name(s.surfaceName, 40) });
        continue;
      }
    }
    if (!variantId) throw bad('That product is not available.');
    let colourId = s.colourId ?? null;
    // a studio pick whose colour is hidden (or not listed) for this variant is still sent, by the colour's name and hex
    if (!colourId && s.colour && SLUG.test(String(s.colour))) colourId = (await sql`select id from colours where variant_id = ${variantId} and slug = ${s.colour} and status = 'active'`)[0]?.id ?? null;
    picks.push({ zone, variantId, colourId, colourName: name(s.colourName), hex: HEX.test(String(s.hex)) ? s.hex : null, finish: name(s.surfaceName, 40) });
  }

  // 2. the catalogue rows
  const ids = picks.map((p) => p.variantId).filter(Boolean);
  const rows = !ids.length ? [] : await sql`
    select v.id as variant_id, v.name as variant_name, v.size_l, v.size_b, v.size_h,
           t.slug as type_slug, t.name as type_name, t.status as type_status, t.additional_info as type_info,
           c.slug as category,
           vi.storage_key as variant_img, vi.status as variant_img_status
    from variants v join types t on t.id = v.type_id join categories c on c.id = t.category_id
    left join images vi on vi.id = v.image_id
    where v.id in ${sql(ids)}`;
  const colourIds = picks.map((p) => p.colourId).filter(Boolean);
  const cols = colourIds.length ? await sql`
    select col.id, col.variant_id, col.name, col.hex, col.status, ci.storage_key as img, ci.status as img_status
    from colours col left join images ci on ci.id = col.image_id where col.id in ${sql(colourIds)}` : [];
  const V = new Map(rows.map((r) => [r.variant_id, r])), C = new Map(cols.map((r) => [r.id, r]));

  // 3. one edit per pick
  let refCount = 0;
  const edits = picks.map((p) => {
    const v = p.own ? p.own.row : V.get(p.variantId);
    if (!v || v.type_status !== 'active') throw bad('That product is not available.');
    const col = p.own ? p.own.col : p.colourId ? C.get(p.colourId) : null;
    if (p.colourId && (!col || col.variant_id !== v.variant_id || col.status !== 'active')) throw bad('That colour does not belong to the product.');
    const surface = SURFACE_CATEGORIES.includes(v.category);
    const usable = (key, status) => (key && status !== 'rejected' ? key : null);
    const refKey = usable(col?.img, col?.img_status) ?? usable(v.variant_img, v.variant_img_status);
    const mode = surface ? 'surface' : FINISH_CATEGORIES.includes(v.category) && (refKey || col?.name || p.colourName) ? 'finish' : refKey ? 'product' : 'recolour';
    const colourName = col?.name ?? (p.colourName || undefined), hex = col?.hex ?? p.hex ?? undefined;
    if (mode === 'recolour' && !colourName) throw bad(`"${v.variant_name}" has no picture yet; pick a colour for it.`);
    const e = {
      shown: p.zone.label || p.zone.zone, zoneId: p.zone.areaMask || p.zone.whole ? null : p.zone.id, areaMask: p.zone.areaMask, variantId: v.variant_id, colourId: col?.id ?? null,
      label: p.zone.whole ? wholeLabel(v) : p.zone.label || p.zone.zone, category: v.category, typeSlug: v.type_slug, typeName: v.type_name, variantName: v.variant_name,
      colourName, hex, finishName: p.finish || undefined, sizeL: v.size_l, sizeB: v.size_b, sizeH: v.size_h,
      template: typeof v.type_info?.prompt === 'string' && v.type_info.prompt.trim() ? v.type_info.prompt.trim().slice(0, 600) : null,
      mode, refKey,
    };
    if ((e.refKey ? 1 : 0) + (e.areaMask ? 1 : 0) && (refCount += (e.refKey ? 1 : 0) + (e.areaMask ? 1 : 0)) > MAX_REFS) throw bad('Too many pictures in one go; choose fewer items.');
    return e;
  });
  if (refCount + areaRefs(areaEdits) > MAX_REFS) throw bad('Too many pictures in one go; choose fewer items.');
  return [...edits, ...areaEdits];
}
