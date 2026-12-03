import type { StudioData } from './data';
import type { Choice } from './types';

export function swatchOf(c: Choice, data: StudioData) {
  if (c.colour) return data.colours.get(c.colour)?.hex;
  if (c.product) return data.colours.get(data.catalogue.products.find((p) => p.id === c.product)?.finish ?? '')?.hex;
  return undefined;
}
