// Category filter for the hotspots: left rail on desktop, top bar on tablets, chips on phones.
import type { StudioData } from '../data';
import { useStore } from '../store';
import type { Room } from '../types';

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

export function CategoryBar({ room, data }: { room: Room; data: StudioData }) {
  const category = useStore((s) => s.category);
  const setCategory = useStore((s) => s.setCategory);
  const counts = new Map<string, number>();
  const objects = data.objectsOf(room);
  const allowed = data.kindOf(room.id)?.categories;
  for (const o of objects) {
    const c = data.categoryOf(room.id, o.id)?.id;
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const items = [{ id: null as string | null, name: 'All', icon: 'all' }, ...data.dataset.categories.filter((c) => !allowed || allowed.includes(c.id)).map((c) => ({ id: c.id as string | null, name: c.name, icon: c.icon }))];
  return (
    <nav className="categories" aria-label="Categories">
      {items.map((c) => {
        const n = c.id ? counts.get(c.id) ?? 0 : objects.length;
        return (
          <button
            key={c.id ?? 'all'}
            className={`cat${category === c.id ? ' active' : ''}${n ? '' : ' empty'}`}
            aria-pressed={category === c.id}
            onClick={() => setCategory(category === c.id ? null : c.id)}
            title={n ? `${c.name}: ${n} in this room` : `${c.name}: none in this room`}
            data-testid={`cat-${c.id ?? 'all'}`}
          >
            <LineIcon name={c.icon} />
            <span>{c.name}</span>
          </button>
        );
      })}
    </nav>
  );
}
