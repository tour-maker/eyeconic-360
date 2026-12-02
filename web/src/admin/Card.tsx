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
}
export type CardNode = Node<CardData, 'card'>;

export const NODE_W = 240;

export function Card({ data, selected }: NodeProps<CardNode>) {
  return (
    <div className={`node${selected ? ' selected' : ''}${data.dim ? ' dim' : ''}`} style={{ ['--strip' as string]: data.strip }}>
      {data.inputs !== false && <Handle type="target" position={Position.Left} />}
      <div className="node-strip" />
      <div className="node-badges">
        <span className="badge">{data.badge}</span>
        {data.badge2 && <span className="badge">{data.badge2}</span>}
      </div>
      {data.thumb && <div className="node-thumb">{data.thumb}</div>}
      <div className="node-title">{data.title}</div>
      {data.subtitle && <div className="node-sub">{data.subtitle}</div>}
      {data.body}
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
