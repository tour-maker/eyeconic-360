// Studio data: products (catalogue.json) + structure (dataset.json), with quick lookups.
import type { Catalogue, Choice, Colour, DataCategory, DataType, Dataset, RoomObject, SurfaceFinish, Variant } from './types';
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
  for (const c of dataset.categories) for (const t of typesOf(c)) for (const v of t.variants) for (const k of v.palette) if (!colours.has(k.id)) colours.set(k.id, k);
  const types = new Map<string, DataType>();
  const categoryOfType = new Map<string, string>();
  for (const c of dataset.categories)
    for (const t of typesOf(c)) {
      types.set(t.id, t);
      categoryOfType.set(t.id, c.id);
    }
  const typeOf = (roomId: string, objectId: string) => types.get(dataset.objectMap[roomId]?.[objectId] ?? '');
  return {
    catalogue,
    dataset,
    colours,
    libraryOf,
    surfaces: new Map(dataset.finishes.map((f) => [f.id, f])),
    types,
    categoryOfType,
    typeOf,
    categoryOf: (roomId, objectId) => {
      const t = typeOf(roomId, objectId);
      const cid = t && categoryOfType.get(t.id);
      return dataset.categories.find((c) => c.id === cid);
    },
  };
}

export const isEmpty = (c: Choice | undefined) => !c || !(c.product || c.variant || c.surface || c.colour);

/** "Emerald velvet sofa · L-shape · Matt · Sage" */
export function describe(choice: Choice | undefined, data: StudioData, typeId?: string): string {
  if (isEmpty(choice)) return 'Original';
  const c = choice!;
  const parts: string[] = [];
  if (c.product) parts.push(data.catalogue.products.find((p) => p.id === c.product)?.name ?? c.product);
  if (c.variant) {
    const v = (typeId && data.types.get(typeId)?.variants.find((x) => x.id === c.variant)?.name) || c.variant;
    parts.push(v);
  }
  if (c.surface) parts.push(data.surfaces.get(c.surface)?.name ?? c.surface);
  if (c.colour) parts.push(data.colours.get(c.colour)?.name ?? c.colour);
  return parts.join(' · ');
}

/** Does this choice change any pixels? (A type/variant alone is recorded, not drawn.) */
export const changesPixels = (c: Choice | undefined) => !!c && !!(c.product || c.surface || c.colour);

/** Options the team approved and that are ready to show visitors. */
export const readyOptions = (obj: RoomObject) => obj.options.filter((o) => o.approved !== false && (o.status ?? 'ready') === 'ready');

/** Finishes and colours offered for a type: the chosen variant's, or all variants' together. */
export function optionsFor(type: DataType, variantId?: string): { finishes: string[]; colours: Colour[] } {
  const vs = type.variants.filter((v) => !variantId || v.id === variantId);
  const list = vs.length ? vs : type.variants;
  const finishes = [...new Set(list.flatMap((v) => v.finishes))];
  const seen = new Set<string>();
  const colours = list.flatMap((v) => v.palette).filter((c) => !seen.has(c.id) && !!seen.add(c.id));
  return { finishes, colours };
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
  const c = colour ?? v.palette[0];
  const { material, tiles } = materialFor(type.id, v.id, c, c && (libraryOf.get(c.id) ?? v.libraries?.[0]));
  return { src: swatchUrl({ material, tiles, hex: c?.hex ?? '#B8AE9F', seed: `${type.id}/${v.id}/${c?.id ?? ''}`, finish: v.finishes[0], size }), placeholder: true };
}

/** Preview of a type: its own image, else its first variant's. */
export function typePreview(type: DataType, libraryOf: Map<string, string>, size = 256): { src: string; placeholder: boolean } {
  if (type.preview) return { src: previewSrc(type.preview), placeholder: !!type.previewPlaceholder };
  const v = type.variants[0];
  if (!v) return { src: swatchUrl({ material: 'paint', hex: '#B8AE9F', seed: type.id, size }), placeholder: true };
  return variantPreview(type, v, libraryOf, undefined, size);
}
