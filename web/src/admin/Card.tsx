// One node card for both canvases: coloured top strip, badge, thumbnail, title, grey subtitle, dots left/right.
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, type ReactNode } from 'react';

export interface CardData extends Record<string, unknown> {
  strip: string;
  badge: string;
  badge2?: string;
  thumb?: ReactNode;
  title: string;
  subtitle?: string;
  body?: ReactNode;
  inputs?: boolean;
  outputs?: boolean;
  dim?: boolean;
  /** fixed height, so the auto-layout knows the exact size */
  height?: number;
  /** collapse / expand arrow on the right edge */
  toggle?: { open: boolean; onClick(): void; label: string };
  /** small tag over the thumbnail, e.g. "Placeholder" */
  tag?: string;
  kind?: string;
  /** plain name, for tests (the title may include the type) */
  name?: string;
  /** pencil on the image's top-right corner */
  onEdit?: () => void;
  /** type/variant key, for tests and links */
  key?: string;
  /** where edges enter and leave (default left / right); outLeft puts the outgoing dot at this x */
  inPos?: 'left' | 'top';
  outPos?: 'right' | 'bottom';
  outLeft?: number;
}
export type CardNode = Node<CardData, 'card'>;

/** Faint background behind one category column (not clickable). */
export interface ColumnData extends Record<string, unknown> { strip: string; name: string; width: number; height: number }
export type ColumnNode = Node<ColumnData, 'column'>;
export function Column({ data }: NodeProps<ColumnNode>) {
  return <div className="column-bg" style={{ width: data.width, height: data.height }} data-testid="column-bg" data-title={data.name} />;
}

export const NODE_W = 240;

export function Card({ data, selected }: NodeProps<CardNode>) {
  return (
    <div className={`node${selected ? ' selected' : ''}${data.dim ? ' dim' : ''}${data.kind ? ` k-${data.kind}` : ''}`} style={{ ['--strip' as string]: data.strip, height: data.height }} data-testid={`node-${data.kind ?? 'card'}`} data-title={data.name ?? data.title} data-key={data.key}>
      {data.inputs !== false && <Handle type="target" position={data.inPos === 'top' ? Position.Top : Position.Left} />}
      <div className="node-strip" />
      <div className="node-badges">
        <span className="badge">{data.badge}</span>
        {data.badge2 && <span className="badge">{data.badge2}</span>}
      </div>
      {data.thumb && <div className="node-thumb">{data.thumb}{data.tag && <span className="thumb-tag">{data.tag}</span>}
        {data.onEdit && <button className="node-edit nodrag nopan" title="Edit" aria-label={`Edit ${data.title}`} data-testid={`edit-${data.key}`} onClick={(e) => { e.stopPropagation(); data.onEdit!(); }}>✏️</button>}
      </div>}
      <div className="node-title">{data.title}</div>
      {data.subtitle && <div className="node-sub">{data.subtitle}</div>}
      {data.body}
      {data.toggle && (
        <button
          className={`node-toggle nodrag nopan${data.toggle.open ? ' open' : ''}`}
          onClick={(e) => { e.stopPropagation(); data.toggle!.onClick(); }}
          aria-label={data.toggle.label}
          aria-expanded={data.toggle.open}
          data-testid="node-toggle"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      )}
      {data.outputs !== false && (
        <Handle type="source" position={data.outPos === 'bottom' ? Position.Bottom : Position.Right} style={data.outLeft !== undefined ? { left: data.outLeft } : undefined} />
      )}
    </div>
  );
}

export const nodeTypes = { card: memo(Card), column: memo(Column) };

/** Row of colour swatches used as a thumbnail. */
export function SwatchStrip({ hexes }: { hexes: string[] }) {
  return (
    <div className="swatch-strip">
      {hexes.slice(0, 12).map((h, i) => <span key={i} style={{ background: h }} />)}
    </div>
  );
}
