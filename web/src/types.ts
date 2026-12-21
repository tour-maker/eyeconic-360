// Data shapes: catalogue.json (products), dataset.json v3 (category > type > variant > options, colours, fields), room.json.

export interface Product {
  id: string; type: string; name: string; brand: string; finish: string; size: string;
  price: number | null; tags: string[]; thumb: string; prompt: string;
}
export interface CatalogueFinish { id: string; name: string; group: string; hex: string }
export interface Catalogue {
  products: Product[];
  finishes: CatalogueFinish[];
}

/** A colour of one variant. preview = square image path under /studio/catalogue/ (empty: a placeholder is drawn). */
export interface Colour { id: string; name: string; hex: string; preview?: string; previewPlaceholder?: boolean; previewApproved?: boolean; previewBad?: boolean; prompt?: string; aliases?: string[]; goesWith?: Suggestion[] }

/**
 * Where a look or a suggestion applies in a room: a surface category (floor, wall, ceiling) or an object type (sofa, curtains).
 * Every object of the room in that slot gets the choice.
 */
export type Slot = string;
/** One choice for a slot: type, variant, finish and colour (all from the dataset). */
export interface SlotChoice { slot: Slot; type: string; variant?: string; surface?: string; colour?: string }
/** "Goes well with": shown to visitors after they choose this variant or colour. */
export type Suggestion = SlotChoice;
/** A ready look: several slots set together (Modern, Royal ...). */
export interface Look { id: string; name: string; items: SlotChoice[] }
export type OptionGroupId = 'finish' | 'fabric' | 'material';
/** One finish, fabric or material of a variant. */
export interface VariantOption { id: string; name: string; hex: string; preview?: string; previewPlaceholder?: boolean; previewApproved?: boolean }
export interface LibraryOption { id: string; name: string; hex: string; contrast: number; detail: number }
export interface OptionGroup { id: OptionGroupId; name: string; options: LibraryOption[] }

export type FieldKind = 'text' | 'number' | 'dimensions' | 'select' | 'yesno' | 'price';
export interface Field {
  id: string; label: string; kind: FieldKind;
  /** shown on the visitor's option card (never for a price: prices are internal only) */
  show: boolean;
  unit?: string;
  /** select */ options?: string[];
  /** dimensions, e.g. ['L', 'W'] */ axes?: string[];
}
export type FieldValue = string | number | boolean | Record<string, number>;
export interface RoomKind { id: string; name: string; room: string | null; categories: string[] }

export interface Variant {
  id: string; name: string;
  /** short spec line, e.g. "Italian · Statuario look" */
  spec: string;
  preview: string;
  /** close-up swatch (2x2 tiles) shown in small places; preview stays for big views */
  swatch?: string;
  /** true when the stored preview is a drawn placeholder, not a photo */
  previewPlaceholder?: boolean;
  /** an admin approved this preview: bulk generation never replaces it */
  previewApproved?: boolean;
  /** marked bad in Review mode: listed for ChatGPT, counts as missing */
  previewBad?: boolean;
  /** "Goes well with" suggestions after this variant is chosen (a colour's own list wins) */
  goesWith?: Suggestion[];
  /** finishes, fabrics and materials; the type's optionGroup decides which list is used */
  options: Partial<Record<OptionGroupId, VariantOption[]>>;
  /** AI prompt; missing = the type's */
  prompt?: string;
  /** values of the type's fields and of extraFields */
  fields: Record<string, FieldValue>;
  extraFields?: Field[];
  aliases?: string[];
  /** this variant's colours, in order */
  palette: Colour[];
  /** hidden colours: kept, restorable in the admin, not offered to visitors */
  archivedColours?: Colour[];
  /** library palettes the colours came from (paint, wood ...), used for "add from library" */
  libraries?: string[];
  /** price tier set in the admin ("Price"); unset = worked out from the names (src/tier.ts) */
  tier?: 'value' | 'premium' | 'luxury';
  /** showroom catalogue: a sample piece (shows a "Sample" badge) */
  sample?: boolean;
}
export interface DataType {
  id: string; name: string; variants: Variant[];
  /** maker's name; when a category's types have one, visitors choose the brand before the type */
  brand?: string;
  /** AI prompt for previews; missing = the studio default (dataset.prompt) */
  prompt?: string;
  /** prompt for room images (Redo in the pipeline) */
  roomPrompt?: string;
  optionGroup: OptionGroupId | 'none';
  /** field templates, inherited by every variant */
  fields: Field[];
  aliases?: string[];
  preview: string; previewPlaceholder?: boolean; previewApproved?: boolean; previewBad?: boolean;
  /** close-up swatch shown in small places */
  swatch?: string;
  /** hidden products (variants): kept, restorable in the admin, never offered to visitors */
  archivedVariants?: Variant[];
}
export interface DataGroup { id: string; name: string; types: DataType[] }
export interface DataCategory {
  id: string; name: string; icon: string; types?: DataType[]; groups?: DataGroup[];
  /** hidden types (over the limit of 4), kept so they can be restored */
  archived?: DataType[];
  /** set by a workspace's layout: which tab of the category bar it is in */
  group?: 'primary' | 'secondary';
}
export interface SurfaceFinish { id: string; name: string; contrast: number; detail: number }
export interface Palette { id: string; name: string; colours: Colour[] }
export interface Dataset {
  version: number;
  finishes: SurfaceFinish[];
  palettes: Palette[];
  /** studio default AI prompt */
  prompt: string;
  /** AI for the visitor's Generate preview (settings key "ai", read by db/providers): the default model and the models allowed */
  ai?: { default: string; enabled: string[];
    /** "AI previews" switch (default off: Generate preview makes only the quick on-device preview) */ pipeline?: boolean;
    /** what the AI may cost per day, whole site, US$ (default 5) */ dailyBudgetUsd?: number;
    /** AI previews per visitor per hour (default 10) */ perVisitorHour?: number };
  optionGroups: OptionGroup[];
  roomKinds: RoomKind[];
  categories: DataCategory[];
  /** roomId -> objectId -> type id */
  objectMap: Record<string, Record<string, string>>;
  /** ready looks, first items of the visitor's dock */
  looks?: Look[];
  /** the showroom owner's logo (admin > Staff > Showroom logo; settings row 'branding'): the saved design image's corner */
  branding?: { logoUrl?: string };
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
/** lookItems: room-specific items for a ready look (by look id), used instead of the look's shared items (e.g. bathroom-safe materials). */
export interface Room { id: string; name: string; photo: string; size: [number, number]; objects: RoomObject[]; lookItems?: Record<string, SlotChoice[]> }

/**
 * What a visitor chose for one object. Every part is optional; an empty choice is the original.
 * product = a ready option (photo patch), variant = type/variant, surface = finish (gloss, matt ...), colour = palette colour.
 */
export interface Choice {
  product?: string; variant?: string; surface?: string; colour?: string;
  /** a different type than the object's own (e.g. marble for a carpet floor) */
  type?: string;
  /** Custom tab: what the visitor asked for, and the name of their reference photo (the photo stays on the device) */
  note?: string; refName?: string;
  /** set when a drawn area was moved or resized after picking, so the change counts as pending */
  shape?: number;
  /** "Upload your design" on a step (type, variant, finish, colour): the visitor's own picture for that step, used in
   *  place of a catalogue pick. A small JPEG data URL; kept on the device (session), not in design links. */
  uploads?: Partial<Record<'type' | 'variant' | 'finish' | 'colour', { name: string; src: string }>>;
}
