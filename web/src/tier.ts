// Budget and price tiers: the visitor's budget (Low / Mid / High = Value / Premium / Luxury) and each catalogue variant's
// tier. An admin can set a variant's tier ("Price" in the admin); unset, a default is worked out here from the type and
// variant names (laminate = Value, engineered wood = Premium, Italian marble = Luxury ...). Nothing is stored for defaults.
import type { DataType, Variant } from './types';

export type Tier = 'value' | 'premium' | 'luxury';
export const TIERS: { id: Tier; name: string; budget: string }[] = [
  { id: 'value', name: 'Value', budget: 'Low' },
  { id: 'premium', name: 'Premium', budget: 'Mid' },
  { id: 'luxury', name: 'Luxury', budget: 'High' },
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
