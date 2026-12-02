// Auto-layout left to right with dagre.
import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';

export function layout<N extends Node>(nodes: N[], edges: Edge[], sizes: (n: N) => { w: number; h: number }, gap = { node: 28, rank: 90 }): N[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'LR', nodesep: gap.node, ranksep: gap.rank, marginx: 40, marginy: 40 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) {
    const s = sizes(n);
    g.setNode(n.id, { width: s.w, height: s.h });
  }
  for (const e of edges) g.setEdge(e.source, e.target);
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    const s = sizes(n);
    return { ...n, position: { x: p.x - s.w / 2, y: p.y - s.h / 2 } };
  });
}

/** Lay out each block (a category, an object row) on its own, then pack the blocks into columns. */
export function packBlocks<N extends Node>(
  blocks: { nodes: N[]; edges: Edge[] }[],
  sizes: (n: N) => { w: number; h: number },
  columns: number,
  gap = { node: 20, rank: 80, block: 64 },
): N[] {
  const laid = blocks.map((b) => {
    const nodes = layout(b.nodes, b.edges, sizes, gap);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      const s = sizes(n);
      x0 = Math.min(x0, n.position.x); y0 = Math.min(y0, n.position.y);
      x1 = Math.max(x1, n.position.x + s.w); y1 = Math.max(y1, n.position.y + s.h);
    }
    return { nodes, x0, y0, w: x1 - x0, h: y1 - y0 };
  });
  const colW = Math.max(...laid.map((b) => b.w)) + gap.block;
  const heights = new Array(columns).fill(0);
  const out: N[] = [];
  for (const b of laid) {
    const c = heights.indexOf(Math.min(...heights));
    const ox = c * colW - b.x0, oy = heights[c] - b.y0;
    for (const n of b.nodes) out.push({ ...n, position: { x: n.position.x + ox, y: n.position.y + oy } });
    heights[c] += b.h + gap.block;
  }
  return out;
}
