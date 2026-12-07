// Which catalogue products a theme uses at a budget, for one room. These are the AI's reference pictures for V2.
// themes.json holds each theme's High / Mid / Low products; the four ready looks in dataset.json (admin) override High.
import { choiceOf, type StudioData } from './data';
import type { DrawnArea } from './store';
import THEME_ITEMS from './themes.json';
import type { Choice, Room, SlotChoice } from './types';
import type { Budget } from '../db/restyle.mjs';

type Row = { id: string; high: SlotChoice[]; premium: SlotChoice[]; value: SlotChoice[] };
const merge = (items: SlotChoice[], over: SlotChoice[]) => [...items.filter((i) => !over.some((o) => o.slot === i.slot)), ...over];
const WARM = /warm|bohemian|mid-century|industrial/, CANE = /bohemian|mid-century|scandinavian/;

/** Armchair, coffee table and bedside table, so those come from the catalogue too. */
function extras(theme: string, budget: Budget): SlotChoice[] {
  const chair = CANE.test(theme) ? 'cane' : { value: 'accent', premium: 'lounge', luxury: 'wingback' }[budget];
  const table = { value: ['rectangular', 'oak'], premium: ['round', 'walnut'], luxury: ['round', 'white_marble'] }[budget];
  const side = { value: 'single-drawer', premium: 'two-drawer', luxury: 'floating' }[budget];
  return [
    { slot: 'armchair', type: 'armchair', variant: chair, surface: WARM.test(theme) ? 'velvet' : 'linen', colour: WARM.test(theme) ? 'rust_velvet' : 'armchair_oatmeal_linen' },
    { slot: 'coffee-table', type: 'coffee-table', variant: table[0], surface: 'matt', colour: table[1] },
    { slot: 'bedside-table', type: 'bedside-table', variant: side, surface: 'matt', colour: 'walnut' },
  ];
}

/** Bathroom products (wet-safe), by budget; the theme picks the tile and fitting colour. */
function bathroom(theme: string, budget: Budget): SlotChoice[] {
  const tile = /warm|bohemian|royal|mid-century/.test(theme) ? 'bathroom_tiles_green_zellige' : /industrial|modern|contemporary|art-deco/.test(theme) ? 'bathroom_tiles_grey_large' : 'bathroom_tiles_white_subway';
  const metal = /royal|art-deco|traditional|transitional|contemporary/.test(theme) ? 'brass' : /industrial/.test(theme) ? 'shower_black' : 'chrome';
  const p = {
    value: { floor: ['vitrified-tile', '600-x-600', 'matt', 'vitrified_tile_grey'], tile, wc: 'floor-mounted', basin: 'pedestal', shower: 'hand-shower', metal: 'chrome' },
    premium: { floor: ['vitrified-tile', '800-x-1600', 'matt', 'vitrified_tile_light_grey'], tile, wc: 'wall-hung', basin: 'wall-hung', shower: 'rain-shower', metal },
    luxury: { floor: ['marble', 'italian', 'honed', 'statuario_white'], tile, wc: 'smart', basin: 'counter-top', shower: 'glass-enclosure', metal },
  }[budget];
  return [
    { slot: 'floor', type: p.floor[0], variant: p.floor[1], surface: p.floor[2], colour: p.floor[3] },
    { slot: 'bathroom-tiles', type: 'bathroom-tiles', variant: 'wall', surface: 'gloss', colour: p.tile },
    { slot: 'wc', type: 'wc', variant: p.wc, surface: 'gloss', colour: 'white' },
    { slot: 'wash-basin', type: 'wash-basin', variant: p.basin, surface: 'gloss', colour: 'white' },
    { slot: 'shower', type: 'shower', variant: p.shower, surface: 'polished', colour: p.metal },
  ];
}

/** The slots a room of this name takes, in the order their pictures are sent (at most 8). No ceiling: ceiling products
 *  (cove-lit, coffered, slats) reshape the ceiling, and the architecture must not change. */
export function slotsFor(roomName: string): string[] {
  const base = ['floor', 'wall'];
  if (/bath/i.test(roomName)) return ['floor', 'bathroom-tiles', 'wc', 'wash-basin', 'shower'];
  if (/kitchen|balcony/i.test(roomName)) return base;
  if (/bed/i.test(roomName)) return [...base, 'bed', 'bedside-table', 'curtains'];
  if (/office/i.test(roomName)) return [...base, 'sofa', 'armchair', 'coffee-table', 'blinds'];
  return [...base, 'sofa', 'armchair', 'coffee-table', 'curtains'];
}

export function themeItems(data: StudioData, room: Room | null, roomName: string, theme: string, budget: Budget): SlotChoice[] {
  const row = (THEME_ITEMS as Row[]).find((t) => t.id === theme);
  if (!row) return [];
  // High only: the room's own materials (office, bathroom ready looks) are High-end, so Low and Mid keep their own
  const own = room?.lookItems?.[theme] ?? [];
  const wet = /bath/i.test(roomName);
  let items = budget === 'luxury' ? merge(row.high, data.dataset.looks?.find((l) => l.id === theme)?.items ?? []) : row[budget];
  items = wet ? bathroom(theme, budget) : merge(items, extras(theme, budget));
  if (budget === 'luxury') items = merge(items, own);
  return slotsFor(roomName).flatMap((slot) => items.filter((i) => i.slot === slot).slice(0, 1));
}

/** An uploaded photo has no outlines: each product is a "change all of this kind" area (shown under Your designs). */
export function themeAreas(items: SlotChoice[], data: StudioData): { areas: DrawnArea[]; choices: Record<string, Choice> } {
  const areas: DrawnArea[] = [], choices: Record<string, Choice> = {};
  for (const item of items) {
    const cat = data.dataset.categories.find((c) => c.types?.some((t) => t.id === item.type));
    if (!cat) continue;
    const id = `theme-${item.slot}`;
    areas.push({ id, label: `All ${data.types.get(item.type)?.name ?? item.slot}`, cat: cat.id, whole: true });
    choices[id] = choiceOf(item);
  }
  return { areas, choices };
}
