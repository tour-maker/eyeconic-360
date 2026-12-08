// Studio data: products (catalogue.json) + structure (dataset.json), with quick lookups.
import type { Catalogue, Choice, Colour, DataCategory, DataType, Dataset, RoomObject, SurfaceFinish, Variant, VariantOption, Field, RoomKind, Room, OptionGroupId, SlotChoice, Look } from './types';
import { materialFor, swatchUrl } from './swatch';

export interface StudioData {
  catalogue: Catalogue;
  dataset: Dataset;
  colours: Map<string, Colour>;
  /** colour id -> library palette id (paint, wood ...) */
  libraryOf: Map<string, string>;
  surfaces: Map<string, SurfaceFinish>;
  types: Map<string, DataType>;
  /** type id -> category id */
  categoryOfType: Map<string, string>;
  typeOf(roomId: string, objectId: string): DataType | undefined;
  categoryOf(roomId: string, objectId: string): DataCategory | undefined;
  /** types a visitor can pick for this object, its own type first */
  typesFor(roomId: string, objectId: string): DataType[];
  kindOf(roomId: string): RoomKind | undefined;
  /** the room's objects whose category fits that kind of room */
  objectsOf(room: Room): RoomObject[];
  /** where looks and suggestions land: floor / wall / ceiling for surfaces, else the object's own type */
  slotOf(roomId: string, objectId: string): string | undefined;
  /** "Floor", "Walls", "Sofa" */
  slotName(slot: string): string;
}

export function typesOf(c: DataCategory): DataType[] {
  return [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
}

/** A colour from the colour wheel: id "custom-a1b2c3" (lowercase hex). */
export const customColourId = (hex: string) => `custom-${hex.replace('#', '').toLowerCase()}`;
export const customColourHex = (id: string | undefined) => (id && /^custom-[0-9a-f]{6}$/.test(id) ? `#${id.slice(7).toUpperCase()}` : undefined);
/** The colour library, plus any colour-wheel colour by its id, so the photo, names and AI all treat it like a catalogue colour. */
class ColourMap extends Map<string, Colour> {
  get(id: string) { const hex = customColourHex(id); return super.get(id) ?? (hex ? { id, name: `Custom ${hex}`, hex } : undefined); }
}

export function buildData(catalogue: Catalogue, dataset: Dataset): StudioData {
  const colours = new ColourMap();
  for (const f of catalogue.finishes) colours.set(f.id, { id: f.id, name: f.name, hex: f.hex });
  const libraryOf = new Map<string, string>();
  for (const p of dataset.palettes)
    for (const c of p.colours) {
      colours.set(c.id, c); // dataset wins
      libraryOf.set(c.id, p.id);
    }
  for (const c of dataset.categories) for (const t of typesOf(c)) for (const v of t.variants) for (const k of [...v.palette, ...(v.archivedColours ?? [])]) if (!colours.has(k.id)) colours.set(k.id, k); // hidden ones too, so old links still work
  const types = new Map<string, DataType>();
  const categoryOfType = new Map<string, string>();
  for (const c of dataset.categories)
    for (const t of typesOf(c)) {
      types.set(t.id, t);
      categoryOfType.set(t.id, c.id);
    }
  const typeOf = (roomId: string, objectId: string) => types.get(dataset.objectMap[roomId]?.[objectId] ?? '');
  // finishes, fabrics and materials: the library, plus any option an admin added to a variant
  const surfaces = new Map<string, SurfaceFinish>(dataset.finishes.map((f) => [f.id, f]));
  for (const g of dataset.optionGroups) for (const o of g.options) if (!surfaces.has(o.id)) surfaces.set(o.id, o);
  for (const t of types.values())
    for (const v of t.variants)
      for (const list of Object.values(v.options)) for (const o of list ?? []) if (!surfaces.has(o.id)) surfaces.set(o.id, { id: o.id, name: o.name, contrast: 1, detail: 1 });
  const cat = (id: string) => dataset.categories.find((c) => c.id === id);
  const surfaceCat = (objectId: string) => (/^floor-/.test(objectId) ? 'floor' : /^wall-/.test(objectId) ? 'wall' : /^ceiling-/.test(objectId) ? 'ceiling' : null);
  const categoryOf = (roomId: string, objectId: string) => {
    const s = surfaceCat(objectId);
    if (s && dataset.objectMap[roomId]?.[objectId]) return cat(s);
    const t = typeOf(roomId, objectId);
    return cat((t && categoryOfType.get(t.id)) ?? '');
  };
  const SIBLINGS: Record<string, string[]> = { curtains: ['curtains', 'blinds'], blinds: ['curtains', 'blinds'], chandelier: ['chandelier', 'pendant'], pendant: ['chandelier', 'pendant'] };
  const kindOf = (roomId: string) => dataset.roomKinds.find((k) => k.room === roomId);
  return {
    typesFor: (roomId, objectId) => {
      const own = typeOf(roomId, objectId);
      if (!own) return [];
      const s = surfaceCat(objectId);
      const more = s ? typesOf(cat(s)!) : (SIBLINGS[own.id] ?? []).flatMap((id) => types.get(id) ?? []);
      return [own, ...more.filter((t) => t.id !== own.id)];
    },
    kindOf,
    slotOf: (roomId, objectId) => {
      const s = surfaceCat(objectId);
      return s && dataset.objectMap[roomId]?.[objectId] ? s : typeOf(roomId, objectId)?.id;
    },
    slotName: (slot) => ({ floor: 'Floor', wall: 'Walls', ceiling: 'Ceiling' } as Record<string, string>)[slot] ?? cat(slot)?.name ?? types.get(slot)?.name ?? slot,
    objectsOf: (room) => {
      const k = kindOf(room.id);
      return k ? room.objects.filter((o) => k.categories.includes(categoryOf(room.id, o.id)?.id ?? '')) : room.objects;
    },
    catalogue,
    dataset,
    colours,
    libraryOf,
    surfaces,
    types,
    categoryOfType,
    typeOf,
    categoryOf,
  };
}

/** Floor, Wall and Ceiling are one surface each; every other category holds objects (the "Choose what to change" kind). */
export const SURFACE_CATEGORIES = new Set(['floor', 'wall', 'ceiling']);
export const isMultiCategory = (catId: string | undefined) => !!catId && !SURFACE_CATEGORIES.has(catId);

export const isEmpty = (c: Choice | undefined) => !c || !(c.product || c.variant || c.surface || c.colour || c.type || c.note || c.refName || hasUploads(c));
export const hasUploads = (c: Choice | undefined) => !!c?.uploads && Object.values(c.uploads).some(Boolean);
/** "Your design (sofa.jpg)": one line for the steps that have the visitor's own picture */
export const uploadsLine = (c: Choice) => (hasUploads(c) ? `Your design: ${Object.values(c.uploads!).filter(Boolean).map((u) => u!.name).join(', ')}` : '');

/** "Emerald velvet sofa · L-shape · Matt · Sage" */
export function describe(choice: Choice | undefined, data: StudioData, typeId?: string): string {
  if (isEmpty(choice)) return 'Original';
  const c = choice!;
  const parts: string[] = [];
  if (c.product) parts.push(data.catalogue.products.find((p) => p.id === c.product)?.name ?? c.product);
  if (c.type && c.type !== typeId) parts.push(data.types.get(c.type)?.name ?? c.type);
  typeId = c.type ?? typeId;
  if (c.variant) {
    const v = (typeId && data.types.get(typeId)?.variants.find((x) => x.id === c.variant)?.name) || c.variant;
    parts.push(v);
  }
  if (c.surface) parts.push(data.surfaces.get(c.surface)?.name ?? c.surface);
  if (c.colour) parts.push(colourName(c, data, typeId));
  if (c.note || c.refName) parts.push(c.note ? `Custom: ${c.note}` : 'Custom: reference photo');
  if (hasUploads(c)) parts.push(uploadsLine(c));
  return parts.join(' · ');
}

/** Does this choice change any pixels? (A type/variant alone is recorded, not drawn.) */
export const changesPixels = (c: Choice | undefined) => !!c && !!(c.product || c.surface || c.colour);

/** Options the team approved and that are ready to show visitors. */
export const readyOptions = (obj: RoomObject) => obj.options.filter((o) => o.approved !== false && (o.status ?? 'ready') === 'ready');

/** The variant's options in the type's group (none: no options). */
export const groupOptions = (t: DataType, v: Variant): VariantOption[] => (t.optionGroup === 'none' ? [] : v.options[t.optionGroup] ?? []);
export const groupName = (d: Dataset, g: OptionGroupId | 'none') => (g === 'none' ? '' : d.optionGroups.find((x) => x.id === g)?.name ?? g);

export const fieldsOf = (t: DataType, v: Variant): Field[] => [...t.fields, ...(v.extraFields ?? [])];
/** Fields a visitor may see: marked "show to visitors", and never a price (prices are for the team only). */
export const visitorFields = (t: DataType, v: Variant): Field[] => fieldsOf(t, v).filter((f) => f.show && f.kind !== 'price');
/** "600 × 1200 mm", "₹85,000", "Yes" */
export function fieldText(f: Field, value: unknown): string {
  if (value === undefined || value === null || value === '') return '';
  if (f.kind === 'dimensions') {
    const o = value as Record<string, number>;
    const ax = f.axes ?? ['L', 'W', 'H'];
    if (!ax.some((a) => Number.isFinite(o[a]))) return '';
    return `${ax.map((a) => (Number.isFinite(o[a]) ? o[a] : '–')).join(' × ')}${f.unit ? ` ${f.unit}` : ''}`;
  }
  if (f.kind === 'price') return `₹${Number(value).toLocaleString('en-IN')}`;
  if (f.kind === 'yesno') return value ? 'Yes' : 'No';
  return `${value}${f.kind === 'number' && f.unit ? ` ${f.unit}` : ''}`;
}

/** AI prompt template of a type / variant / colour: its own, else the parent's, up to the studio default. */
export function promptOf(d: Dataset, t?: DataType, v?: Variant, c?: Colour): { text: string; from: 'Studio default' | 'Type' | 'Variant' | 'Colour' } {
  if (c?.prompt) return { text: c.prompt, from: 'Colour' };
  if (v?.prompt) return { text: v.prompt, from: 'Variant' };
  if (t?.prompt) return { text: t.prompt, from: 'Type' };
  return { text: d.prompt, from: 'Studio default' };
}
/** Fill {type} {variant} {finish} {colour}; a missing part is dropped with its comma. */
export function fillPrompt(d: Dataset, t: DataType, v?: Variant, c?: Colour): string {
  const vals: Record<string, string> = { type: t.name, variant: v?.name ?? '', finish: (v && groupOptions(t, v)[0]?.name) || '', colour: c ? `${c.name} ${c.hex}` : '' };
  return promptOf(d, t, v, c).text.replace(/\{(type|variant|finish|colour)\}/g, (_, k) => vals[k]).replace(/(,\s*)+(?=,)/g, '').replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
}

/** Finishes and colours offered for a type: the chosen variant's, or all variants' together. */
export function optionsFor(type: DataType, variantId?: string): { options: VariantOption[]; colours: Colour[] } {
  const vs = type.variants.filter((v) => !variantId || v.id === variantId);
  const list = vs.length ? vs : type.variants;
  const ids = new Set<string>();
  const options = list.flatMap((v) => groupOptions(type, v)).filter((o) => !ids.has(o.id) && !!ids.add(o.id));
  const seen = new Set<string>();
  // a variant without colours of its own offers the type's
  const own = list.flatMap((v) => v.palette);
  const colours = (own.length ? own : type.variants.flatMap((v) => v.palette)).filter((c) => !seen.has(c.id) && !!seen.add(c.id));
  return { options, colours };
}

/** URL of a stored preview (paths are relative to /studio/catalogue/). */
export const previewSrc = (p: string | undefined) => (!p ? '' : /^(https?:|data:|blob:|\/)/.test(p) ? p : `/studio/catalogue/${p}`);

/** URL of an item's close-up swatch (small places only), if it has one. */
export const swatchSrc = (x: { swatch?: string } | undefined) => (x?.swatch ? previewSrc(x.swatch) : undefined);

/** Preview of a variant (or one of its colours): the stored image, else a drawn placeholder. */
export function variantPreview(type: DataType, v: Variant, libraryOf: Map<string, string>, colour?: Colour, size = 256, finish?: string): { src: string; placeholder: boolean } {
  const stored = colour ? colour.preview : v.preview;
  if (stored) return { src: previewSrc(stored), placeholder: !!(colour ? colour.previewPlaceholder : v.previewPlaceholder) };
  // a variant without its own image shows its first colour that has a real one
  const byColour = colour ? undefined : v.palette.find((c) => c.preview && !c.previewPlaceholder);
  if (byColour) return { src: previewSrc(byColour.preview), placeholder: false };
  const c = colour ?? v.palette[0] ?? v.archivedColours?.[0];
  const { material, tiles } = materialFor(type.id, v.id, c, c && (libraryOf.get(c.id) ?? v.libraries?.[0]));
  return { src: swatchUrl({ material, tiles, hex: c?.hex ?? '#B8AE9F', seed: `${type.id}/${v.id}/${c?.id ?? ''}`, finish: finish ?? groupOptions(type, v)[0]?.id, size }), placeholder: true };
}

/** Drawn sample of a fabric / material option (linen, velvet, leather, wood, metal, glass ...) in its own colour. */
export function optionSample(o: VariantOption, size = 240): string {
  const n = `${o.id} ${o.name}`.toLowerCase();
  const material = /wood/.test(n) ? 'wood' : /glass|gloss/.test(n) ? 'gloss' : /metal|brass|steel/.test(n) ? 'metal' : /stone|marble/.test(n) ? 'stone'
    : /velvet/.test(n) ? 'velvet' : /leather/.test(n) ? 'leather' : /linen|boucle|cotton|wool|upholster|fabric/.test(n) ? 'fabric' : 'paint';
  return swatchUrl({ material, hex: o.hex || '#B8AE9F', seed: `option/${o.id}`, size });
}

/** Preview of a type: its own image, else its first variant's. */
export function typePreview(type: DataType, libraryOf: Map<string, string>, size = 256): { src: string; placeholder: boolean } {
  if (type.preview) return { src: previewSrc(type.preview), placeholder: !!type.previewPlaceholder };
  const v = type.variants[0];
  if (!v) return { src: swatchUrl({ material: 'paint', hex: '#B8AE9F', seed: type.id, size }), placeholder: true };
  return variantPreview(type, v, libraryOf, undefined, size);
}

// ---------- looks, suggestions and the visitor's design list ----------

/** The visitor-facing choice for an object from a slot choice (the type is left out when it is the object's own). */
export function choiceOf(sc: SlotChoice, ownTypeId?: string): Choice {
  const c: Choice = {};
  if (sc.type && sc.type !== ownTypeId) c.type = sc.type;
  if (sc.variant) c.variant = sc.variant;
  if (sc.surface) c.surface = sc.surface;
  if (sc.colour) c.colour = sc.colour;
  return c;
}
/** Same type, variant, finish and colour (ready options and notes are not part of a slot choice). */
export function sameChoice(a: Choice | undefined, b: Choice, ownTypeId?: string): boolean {
  const ta = a?.type ?? ownTypeId, tb = b.type ?? ownTypeId;
  return !!a && ta === tb && a.variant === b.variant && a.surface === b.surface && a.colour === b.colour && !a.product;
}

/** Objects of a room in a slot that may take this choice (its type must be one the object offers). */
export function slotTargets(data: StudioData, room: Room, sc: SlotChoice): RoomObject[] {
  return data.objectsOf(room).filter((o) => data.slotOf(room.id, o.id) === sc.slot && data.typesFor(room.id, o.id).some((t) => t.id === sc.type));
}
/** objectId -> choice for every object a look or suggestion changes. */
export function slotChanges(data: StudioData, room: Room, items: SlotChoice[]): Record<string, Choice> {
  const out: Record<string, Choice> = {};
  for (const sc of items) for (const o of slotTargets(data, room, sc)) out[o.id] = choiceOf(sc, data.typeOf(room.id, o.id)?.id);
  return out;
}
/** Is this look what the room shows now (every object it touches still has its choice)? */
export function lookIsOn(data: StudioData, room: Room, look: Look, choices: Record<string, Choice>): boolean {
  const ch = slotChanges(data, room, look.items);
  const ids = Object.keys(ch);
  return ids.length > 0 && ids.every((id) => sameChoice(choices[id], ch[id], data.typeOf(room.id, id)?.id));
}
/** Looks that change something in this room (with the room's own items when room.json has them, e.g. the bathroom). */
export const looksFor = (data: StudioData, room: Room): Look[] => (data.dataset.looks ?? [])
  .map((l) => (room.lookItems?.[l.id]?.length ? { ...l, items: room.lookItems[l.id] } : l))
  .filter((l) => Object.keys(slotChanges(data, room, l.items)).length > 0);

/** Up to 2 "Goes well with" suggestions after a choice: the colour's own list, else the variant's. Only what the room has and does not show yet. */
export function suggestionsFor(data: StudioData, room: Room, objectId: string, c: Choice | undefined, choices: Record<string, Choice>): SlotChoice[] {
  if (!c || (!c.variant && !c.colour)) return [];
  const t = data.types.get(c.type ?? data.typeOf(room.id, objectId)?.id ?? '');
  if (!t) return [];
  const v = t.variants.find((x) => x.id === c.variant);
  const colour = c.colour ? optionsFor(t, c.variant).colours.find((k) => k.id === c.colour) : undefined;
  const rules = colour?.goesWith?.length ? colour.goesWith : v?.goesWith ?? [];
  const mine = data.slotOf(room.id, objectId);
  return rules
    .filter((r) => r.slot !== mine)
    .filter((r) => {
      const ch = slotChanges(data, room, [r]);
      const ids = Object.keys(ch);
      return ids.length > 0 && !ids.every((id) => sameChoice(choices[id], ch[id], data.typeOf(room.id, id)?.id));
    })
    .slice(0, 2);
}

/** "Italian marble · Statuario white": short, for the island and the design strip. */
export function shortChoice(c: Choice | undefined, data: StudioData, ownTypeId?: string): string {
  if (isEmpty(c)) return 'Original';
  const x = c!;
  if (x.product) return describe(x, data, ownTypeId);
  const t = data.types.get(x.type ?? ownTypeId ?? '');
  const v = t?.variants.find((y) => y.id === x.variant);
  const parts: string[] = [];
  if (v && t) parts.push(`${v.name} ${t.name.toLowerCase()}`.replace(/^(.)/, (m) => m.toUpperCase()));
  else if (x.type && t) parts.push(t.name);
  if (x.colour) parts.push(colourName(x, data, ownTypeId));
  else if (x.surface && !parts.length) parts.push(data.surfaces.get(x.surface)?.name ?? x.surface);
  if (!parts.length) return describe(x, data, ownTypeId);
  return parts.join(' · ');
}
/** "Marble · Italian · Polished · Statuario white": type, variant, finish and colour, for the design list. */
export function fullLine(c: Choice | undefined, data: StudioData, ownTypeId?: string): string {
  if (isEmpty(c)) return 'Original';
  const x = c!;
  const parts: string[] = [];
  if (x.product) parts.push(data.catalogue.products.find((p) => p.id === x.product)?.name ?? x.product);
  const t = data.types.get(x.type ?? ownTypeId ?? '');
  if (t && !x.product) parts.push(t.name);
  if (x.variant) parts.push(t?.variants.find((y) => y.id === x.variant)?.name ?? x.variant);
  if (x.surface) parts.push(data.surfaces.get(x.surface)?.name ?? x.surface);
  if (x.colour) parts.push(colourName(x, data, ownTypeId));
  if (x.note || x.refName) parts.push(x.note ? `Custom: ${x.note}` : 'Custom: reference photo');
  if (hasUploads(x)) parts.push(uploadsLine(x));
  return parts.join(' · ');
}
/** The chosen colour as the current catalogue names it: the chosen variant's own colour first ("Grey", as in the picker,
 *  not the library's or an old saved "Grey linen"), then the type's other variants, then an archived copy, then the
 *  library. Colour ids never change, names do: a restored session or an old link always shows today's name. */
export function colourOf(c: Choice | undefined, data: StudioData, ownTypeId?: string): Colour | undefined {
  if (!c?.colour) return undefined;
  const id = c.colour, lib = data.colours.get(id);
  const t = data.types.get(c.type ?? ownTypeId ?? '');
  const v = t?.variants.find((y) => y.id === c.variant);
  const own = v?.palette.find((k) => k.id === id)
    ?? t?.variants.flatMap((y) => y.palette).find((k) => k.id === id)
    ?? v?.archivedColours?.find((k) => k.id === id)
    ?? t?.variants.flatMap((y) => y.archivedColours ?? []).find((k) => k.id === id);
  return own ? { ...lib, ...own, hex: own.hex || lib?.hex || '' } : lib;
}
const colourName = (c: Choice, data: StudioData, ownTypeId?: string) => colourOf(c, data, ownTypeId)?.name ?? c.colour!;

/** Picture of a choice: the chosen variant's own picture of that colour; else the variant's picture with the colour as a
 *  chip (`chip`: the picture shows the variant's style, not this colour, as in the design kit); else the type's; or a
 *  plain colour. A colour's picture of ANOTHER variant (a tan leather Chesterfield for a grey 2-seater) is never shown. */
export function choiceThumb(c: Choice | undefined, data: StudioData, ownTypeId?: string): { src?: string; hex?: string; placeholder?: boolean; chip?: boolean } {
  if (!c) return {};
  const up = c.uploads && (c.uploads.colour ?? c.uploads.finish ?? c.uploads.variant ?? c.uploads.type);   // the visitor's own picture, the most specific
  if (up) return { src: up.src };
  const t = data.types.get(c.type ?? ownTypeId ?? '');
  const hex = colourOf(c, data, ownTypeId)?.hex || undefined;
  if (!t) return { hex };
  const v = t.variants.find((y) => y.id === c.variant);
  const good = (k: Colour | undefined) => !!k?.preview && !k.previewPlaceholder && !k.previewBad;
  // the colour's picture: of this variant only; a variant without colours of its own uses the type's shared ones
  const colour = c.colour ? (v ? (v.palette.length ? v.palette.find((k) => k.id === c.colour) : optionsFor(t, v.id).colours.find((k) => k.id === c.colour)) : optionsFor(t).colours.find((k) => k.id === c.colour)) : undefined;
  if (good(colour)) return { src: previewSrc(colour!.preview) };
  const chip = !!c.colour && !!hex;
  if (v?.swatch) return { src: previewSrc(v.swatch), ...(chip ? { hex, chip } : {}) };
  if (v) {
    const p = variantPreview(t, v, data.libraryOf, undefined, 160);
    if (!p.placeholder) return { src: p.src, ...(chip ? { hex, chip } : {}) };
  }
  if (!v && t.swatch) return { src: previewSrc(t.swatch), ...(chip ? { hex, chip } : {}) };
  if (hex) return { hex };
  const p = v ? variantPreview(t, v, data.libraryOf, undefined, 160) : typePreview(t, data.libraryOf, 160);
  return { src: p.src, placeholder: p.placeholder };
}
