// Moodboard helpers for the dataset canvas: category chips in the top bar, and the category name pinned
// above each column so you always know which column you are in. Both live inside the React Flow provider.
import { useViewport } from '@xyflow/react';

export interface Col { id: string; name: string; x: number; width: number; height: number; open: boolean }

export function ColumnChips({ cols, onPick }: { cols: Col[]; onPick(c: Col): void }) {
  // the open column is highlighted (with ?open=all every column is open, so none is)
  const all = cols.every((c) => c.open);
  return (
    <nav className="column-chips" aria-label="Categories" data-testid="column-chips">
      {cols.map((c) => (
        <button key={c.id} className={`chip${c.open && !all ? ' active' : ''}`} aria-pressed={c.open && !all} onClick={() => onPick(c)} data-testid={`chip-${c.id}`}>{c.name}</button>
      ))}
    </nav>
  );
}

export function ColumnHeaders({ cols }: { cols: Col[] }) {
  const { x, zoom } = useViewport();
  return (
    <div className="column-heads" aria-hidden="true">
      {cols.map((c) => {
        const left = x + (c.x - 24) * zoom;
        const width = (c.width + 48) * zoom;
        return (
          <div key={c.id} className="column-head" style={{ left, width }} data-testid={`head-${c.id}`}>
            <span>{c.name}</span>
          </div>
        );
      })}
    </div>
  );
}
