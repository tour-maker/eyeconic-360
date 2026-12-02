// Studio data: products (catalogue.json) + structure (dataset.json), with quick lookups.
import type { Catalogue, Choice, Colour, DataCategory, DataType, Dataset, RoomObject, SurfaceFinish } from './types';

export interface StudioData {
  catalogue: Catalogue;
  dataset: Dataset;
  colours: Map<string, Colour>;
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
  for (const p of dataset.palettes) for (const c of p.colours) colours.set(c.id, c); // dataset wins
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
