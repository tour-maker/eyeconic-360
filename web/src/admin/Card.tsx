// One node card for both canvases: coloured top strip, badge, thumbnail, title, grey subtitle, dots left/right.
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { ReactNode } from 'react';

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
  /** type/variant key, for tests and links */
  key?: string;
}
export type CardNode = Node<CardData, 'card'>;

export const NODE_W = 240;

export function Card({ data, selected }: NodeProps<CardNode>) {
  return (
    <div className={`node${selected ? ' selected' : ''}${data.dim ? ' dim' : ''}${data.kind ? ` k-${data.kind}` : ''}`} style={{ ['--strip' as string]: data.strip, height: data.height }} data-testid={`node-${data.kind ?? 'card'}`} data-title={data.title} data-key={data.key}>
      {data.inputs !== false && <Handle type="target" position={Position.Left} />}
      <div className="node-strip" />
      <div className="node-badges">
        <span className="badge">{data.badge}</span>
        {data.badge2 && <span className="badge">{data.badge2}</span>}
      </div>
      {data.thumb && <div className="node-thumb">{data.thumb}{data.tag && <span className="thumb-tag">{data.tag}</span>}</div>}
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
      {data.outputs !== false && <Handle type="source" position={Position.Right} />}
    </div>
  );
}

export const nodeTypes = { card: Card };

/** Row of colour swatches used as a thumbnail. */
export function SwatchStrip({ hexes }: { hexes: string[] }) {
  return (
    <div className="swatch-strip">
      {hexes.slice(0, 12).map((h, i) => <span key={i} style={{ background: h }} />)}
    </div>
  );
}
