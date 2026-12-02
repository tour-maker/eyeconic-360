// Data shapes from docs/data-structure.md (catalogue.json, room.json, sessions, custom).

export interface Category { id: string; name: string; types: string[] }
export interface ObjectType { name: string; category: string; finishes: string[]; promptTemplate: string }
export interface Product {
  id: string; type: string; name: string; brand: string; finish: string; size: string;
  price: number | null; tags: string[]; thumb: string; prompt: string;
}
export interface Finish { id: string; name: string; group: string; hex: string }
export interface Catalogue {
  categories: Category[];
  objectTypes: Record<string, ObjectType>;
  products: Product[];
  finishes: Finish[];
}

export interface RoomOption { product: string; patch: string }
export interface RoomObject {
  id: string; type: string; label: string; mask: string;
  bbox: [number, number, number, number]; hotspot: [number, number]; layer: number;
  options: RoomOption[]; allowFinishes: boolean; allowCustom: boolean;
}
export interface Room { id: string; name: string; photo: string; size: [number, number]; objects: RoomObject[] }

/** What a visitor chose for one object. A finish can sit on top of a product. */
export type Choice =
  | { kind: 'product'; product: string; finish?: string }
  | { kind: 'finish'; finish: string }
  | { kind: 'custom'; generation: string };

export interface Session {
  sessionId: string;
  roomId: string;
  startedAt: string;
  choices: Record<string, Choice>;
  history: string[];
  contact: null | { name: string; phone: string; consent: true };
}
