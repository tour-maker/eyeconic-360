// Category icons for the category bar (the bar itself is in Studio.tsx).

/** 24 px line icons, one per dataset category icon name. */
export const CATEGORY_ICONS: Record<string, string> = {
  all: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  floor: 'M3 20l4-9h10l4 9zM10 11l-1.5 9M14 11l1.5 9M5 15.5h14',
  wall: 'M3 5h18v14H3zM3 9.7h18M3 14.3h18M9 5v4.7M15 5v4.7M6 9.7v4.6M12 9.7v4.6M18 9.7v4.6M9 14.3V19M15 14.3V19',
  furniture: 'M5 11V8a2 2 0 012-2h10a2 2 0 012 2v3M3 13a2 2 0 014 0v2h10v-2a2 2 0 014 0v4H3zM5 17v2M19 17v2',
  curtain: 'M3 4h18M5 4v16c2 0 3-1 3-3s-1-4-1-6 1-4 1-7M19 4v16c-2 0-3-1-3-3s1-4 1-6-1-4-1-7',
  electric: 'M9 18h6M10 21h4M12 3a6 6 0 00-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0012 3z',
  bathroom: 'M5 21V7a4 4 0 018 0M10 7h6M11 11v1M14 11v1M17 11v1M12 15v1M15 15v1M18 15v1',
  kitchen: 'M4 10h16v6a4 4 0 01-4 4H8a4 4 0 01-4-4zM2 10h2M20 10h2M9 7c0-1 1-1 1-2M14 7c0-1 1-1 1-2',
  ceiling: 'M3 4h18M12 4v5M7 15a5 5 0 0110 0zM10.5 18h3',
  artifacts: 'M12 21v-8M12 13c0-4-3-6-7-6 0 4 3 6 7 6zM12 11c0-3.5 2.5-6 6-6 0 3.5-2.5 6-6 6zM8 21h8',
};

export function LineIcon({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={CATEGORY_ICONS[name] ?? CATEGORY_ICONS.all} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** One distinct icon per showroom category (by category id), so no two dock buttons look the same. A category not listed
 *  here falls back to its dataset icon name (CATEGORY_ICONS), then to the grid. */
export const CATEGORY_ID_ICONS: Record<string, string> = {
  // wood grain: a board with wavy grain lines and a knot
  veneer: 'M4 4h16v16H4zM4 8.5c2.5-1.2 4.5 1.2 7 0s4.5-1.2 9 0M4 16c3-1.2 4.5 1.2 7 0M13.5 13.5a2.2 1.4 0 104.4 0 2.2 1.4 0 10-4.4 0',
  // layered sheets: three stacked panels
  laminate: 'M12 4l9 4-9 4-9-4zM3 12l9 4 9-4M3 16l9 4 9-4',
  // brick wall
  wall: CATEGORY_ICONS.wall,
  // floor tiles in perspective
  floor: CATEGORY_ICONS.floor,
  // a door with its handle
  door: 'M6 21V4a1 1 0 011-1h10a1 1 0 011 1v17M3 21h18M14.5 11.5v2',
  // light bulb
  lighting: CATEGORY_ICONS.electric,
  // bed: headboard, mattress and pillow
  bed: 'M3 6v14M3 15h18v5M21 15v-3a2 2 0 00-2-2h-8v5M5.5 12.5a2 1.5 0 104 0 2 1.5 0 10-4 0',
  // sofa: back, two arms, seat and feet
  sofas: 'M5 12V8a2 2 0 012-2h10a2 2 0 012 2v4M3 12a2 2 0 014 0v2h10v-2a2 2 0 014 0v6H3zM6 18v2M18 18v2',
  // temple: spire with its flag, pillars and a base
  temples: 'M12 2v4M12 3h3l-1.5 1.2L15 5.5h-3M6 11l6-5 6 5M7 11v8M17 11v8M10 19v-4a2 2 0 014 0v4M4 11h16M4 19h16v2H4z',
  // chair: back, seat and legs
  chairs: 'M7 3h10v7H7zM7 10v3M17 10v3M5.5 13h13M7 13v8M17 13v8M7 17h10',
  // bathtub with its tap
  bathroom: 'M3 12h18v3a4 4 0 01-4 4H7a4 4 0 01-4-4zM6 12V6a2 2 0 014 0v1M7 19l-1 2M17 19l1 2',
};

/** The path for a category: its own icon by id, else its dataset icon name, else the grid. */
export const categoryIconPath = (c: { id: string; icon?: string }) => CATEGORY_ID_ICONS[c.id] ?? CATEGORY_ICONS[c.icon ?? ''] ?? CATEGORY_ICONS.all;

/** The dock's category icon (same look as LineIcon), chosen by category id. */
export function CategoryIcon({ cat, size = 22 }: { cat: { id: string; icon?: string }; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" data-icon={CATEGORY_ID_ICONS[cat.id] ? cat.id : (cat.icon ?? 'all')}>
      <path d={categoryIconPath(cat)} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
