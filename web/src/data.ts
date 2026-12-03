// Studio data: products (catalogue.json) + structure (dataset.json), with quick lookups.
import type { Catalogue, Choice, Colour, DataCategory, DataType, Dataset, RoomObject, SurfaceFinish, Variant, VariantOption, Field, RoomKind, Room, OptionGroupId } from './types';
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
}

export function typesOf(c: DataCategory): DataType[] {
  return [...(c.types ?? []), ...(c.groups ?? []).flatMap((g) => g.types)];
}

export function buildData(catalogue: Catalogue, dataset: Dataset): StudioData {
  const colours = new Map<string, Colour>();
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

export const isEmpty = (c: Choice | undefined) => !c || !(c.product || c.variant || c.surface || c.colour || c.type || c.note || c.refName);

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
  if (c.colour) parts.push(data.colours.get(c.colour)?.name ?? c.colour);
  if (c.note || c.refName) parts.push(c.note ? `Custom: ${c.note}` : 'Custom: reference photo');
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

/** Preview of a variant (or one of its colours): the stored image, else a drawn placeholder. */
export function variantPreview(type: DataType, v: Variant, libraryOf: Map<string, string>, colour?: Colour, size = 256): { src: string; placeholder: boolean } {
  const stored = colour ? colour.preview : v.preview;
  if (stored) return { src: previewSrc(stored), placeholder: !!(colour ? colour.previewPlaceholder : v.previewPlaceholder) };
  // a variant without its own image shows its first colour that has a real one
  const byColour = colour ? undefined : v.palette.find((c) => c.preview && !c.previewPlaceholder);
  if (byColour) return { src: previewSrc(byColour.preview), placeholder: false };
  const c = colour ?? v.palette[0] ?? v.archivedColours?.[0];
  const { material, tiles } = materialFor(type.id, v.id, c, c && (libraryOf.get(c.id) ?? v.libraries?.[0]));
  return { src: swatchUrl({ material, tiles, hex: c?.hex ?? '#B8AE9F', seed: `${type.id}/${v.id}/${c?.id ?? ''}`, finish: groupOptions(type, v)[0]?.id, size }), placeholder: true };
}

/** Preview of a type: its own image, else its first variant's. */
export function typePreview(type: DataType, libraryOf: Map<string, string>, size = 256): { src: string; placeholder: boolean } {
  if (type.preview) return { src: previewSrc(type.preview), placeholder: !!type.previewPlaceholder };
  const v = type.variants[0];
  if (!v) return { src: swatchUrl({ material: 'paint', hex: '#B8AE9F', seed: type.id, size }), placeholder: true };
  return variantPreview(type, v, libraryOf, undefined, size);
}
