// Budget and price tiers: the visitor's budget (Low / Mid / High = Value / Premium / Luxury) and each catalogue variant's
// tier. An admin can set a variant's tier ("Price" in the admin); unset, a default is worked out here from the type and
// variant names (laminate = Value, engineered wood = Premium, Italian marble = Luxury ...). Nothing is stored for defaults.
import type { DataType, Variant } from './types';

export type Tier = 'value' | 'premium' | 'luxury';
export const TIERS: { id: Tier; name: string; budget: string }[] = [
  { id: 'value', name: 'Low', budget: 'Low' },
  { id: 'premium', name: 'Mid', budget: 'Mid' },
  { id: 'luxury', name: 'High', budget: 'High' },
];
export const tierName = (t?: string | null) => TIERS.find((x) => x.id === t)?.name ?? '';
export const isTier = (t: unknown): t is Tier => t === 'value' || t === 'premium' || t === 'luxury';

const LUXURY = /\b(italian|statuario|carrara|european|book-?matched|solid wood|herringbone|velvet|brass|chesterfield|crystal|walk-in|side by side|french door|smart|cassette|ducted|coffered|cove-lit|metallic|800 x 1600|slab|beams|jaali|sculpture|painting|full wall|glass enclosure|shower panel|8 seater|tiered|silk|leather|onyx|quartzite|marble)\b/;
const VALUE = /\b(laminate|vitrified|pvc|emulsion|matt|plain|sand|single door|3 blade|roller|sheer|flat|pop|gypsum|framed print|cushions|table plant|2 seater|single drawer|backless|carpet tiles|pedestal|floor mounted|hand shower|split|base|600 x 600|venetian|melamine|ceramic|cotton|single|wall mounted|runner)\b/;

/** The tier a variant gets when the admin has not set one. */
export function defaultTier(type: Pick<DataType, 'id' | 'name'>, v: Pick<Variant, 'name' | 'spec'>): Tier {
  const own = `${v.name} ${v.spec ?? ''}`.toLowerCase();
  // the variant's own words first ("Indian" marble is Premium, a "Laminate" wooden floor is Value)
  if (/\bindian\b|engineered/.test(own)) return 'premium';
  if (LUXURY.test(own)) return 'luxury';
  if (VALUE.test(own)) return 'value';
  const t = `${type.id} ${type.name}`.toLowerCase();
  if (/marble/.test(t)) return 'luxury';
  if (/vitrified|plain-ceiling|paint\b/.test(t) && !/texture/.test(t)) return 'value';
  return 'premium';
}
export const tierOf = (type: Pick<DataType, 'id' | 'name'>, v: Variant): Tier => (isTier(v.tier) ? v.tier : defaultTier(type, v));

const RANK: Record<Tier, number> = { value: 0, premium: 1, luxury: 2 };
/** How many options a budget shows in a list of n: Low the 3 most affordable (about 1/3 of a short list, at least 1),
 *  Mid 6 (about 2/3), High (or no budget yet) all of them. */
export function budgetCount(n: number, budget: Tier | null | undefined): number {
  if (!budget || budget === 'luxury' || n <= 1) return n;
  return budget === 'value' ? Math.max(1, Math.min(3, Math.round(n / 3))) : Math.max(1, Math.min(6, Math.round((n * 2) / 3)));
}
/** A variant's price, when the type has a price field with a number (else Infinity). */
const priceOf = (type: DataType, v: Variant): number => {
  const ids = [...(type.fields ?? []), ...(v.extraFields ?? [])].filter((f) => f.kind === 'price').map((f) => f.id);
  for (const id of ids) { const raw = v.fields?.[id]; const x = Number(raw); if (raw !== '' && raw != null && Number.isFinite(x)) return x; }
  return Infinity;
};
type Key = [number, number];
/** How affordable a variant is: its level, then its price (catalogue order breaks ties). */
export const affordKey = (type: DataType, v: Variant): Key => [RANK[tierOf(type, v)], priceOf(type, v)];
/** A type: its most affordable variant. */
export const typeAffordKey = (type: DataType): Key => type.variants.reduce<Key>((m, v) => { const k = affordKey(type, v); return k[0] < m[0] || (k[0] === m[0] && k[1] < m[1]) ? k : m; }, [9, Infinity]);
const cmp = (a: number, b: number) => (a === b ? 0 : a < b ? -1 : 1);
/** The ids a budget shows from a list (the caller keeps catalogue order); `keep` (the current choice) is always shown. */
export function budgetVisible<T>(items: T[], idOf: (x: T) => string, keyOf: (x: T) => Key, budget: Tier | null | undefined, keep?: string): Set<string> {
  const k = budgetCount(items.length, budget);
  const ranked = items.map((x, i) => ({ x, k: keyOf(x), i })).sort((a, b) => cmp(a.k[0], b.k[0]) || cmp(a.k[1], b.k[1]) || a.i - b.i);
  const ids = new Set(ranked.slice(0, k).map((r) => idOf(r.x)));
  if (keep) ids.add(keep);
  return ids;
}
