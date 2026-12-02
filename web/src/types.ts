// Data shapes: catalogue.json (products), dataset.json (category > type > variants, finishes, palette), room.json.

export interface Product {
  id: string; type: string; name: string; brand: string; finish: string; size: string;
  price: number | null; tags: string[]; thumb: string; prompt: string;
}
export interface CatalogueFinish { id: string; name: string; group: string; hex: string }
export interface Catalogue {
  products: Product[];
  finishes: CatalogueFinish[];
}

export interface Variant { id: string; name: string }
export interface DataType {
  id: string; name: string; variants: Variant[];
  /** surface finish ids (gloss, matt ...) */
  finishes: string[];
  /** palette ids (paint, wood ...) */
  palette: string[];
  prompt: string; thumb: string;
}
export interface DataGroup { id: string; name: string; types: DataType[] }
export interface DataCategory { id: string; name: string; icon: string; types?: DataType[]; groups?: DataGroup[] }
export interface SurfaceFinish { id: string; name: string; contrast: number; detail: number }
export interface Colour { id: string; name: string; hex: string }
export interface Palette { id: string; name: string; colours: Colour[] }
export interface Dataset {
  version: number;
  finishes: SurfaceFinish[];
  palettes: Palette[];
  categories: DataCategory[];
  /** roomId -> objectId -> type id */
  objectMap: Record<string, Record<string, string>>;
}

export interface RoomOption {
  product: string; patch: string;
  model?: string; costUsd?: number; status?: 'generating' | 'ready' | 'failed'; approved?: boolean;
}
export interface RoomObject {
  id: string; type: string; label: string; mask: string;
  bbox: [number, number, number, number]; hotspot: [number, number]; layer: number;
  options: RoomOption[]; allowFinishes: boolean; allowCustom: boolean;
}
export interface Room { id: string; name: string; photo: string; size: [number, number]; objects: RoomObject[] }

/**
 * What a visitor chose for one object. Every part is optional; an empty choice is the original.
 * product = a ready option (photo patch), variant = type/variant, surface = finish (gloss, matt ...), colour = palette colour.
 */
export interface Choice { product?: string; variant?: string; surface?: string; colour?: string }
