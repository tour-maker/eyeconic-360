// Shared node canvas: dark dotted grid, pan/zoom, minimap, controls. Opens zoomed on the first block.
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, type Edge } from '@xyflow/react';
import { useEffect, type ReactNode } from 'react';
import { nodeTypes, type CardNode, type ColumnNode } from './Card';

export type Rect = { x: number; y: number; width: number; height: number };
type AnyNode = CardNode | ColumnNode;

interface Props {
  nodes: AnyNode[];
  edges: Edge[];
  first: { id: string }[];
  /** open on this area instead of the first nodes */
  firstRect?: Rect;
  /** mouse wheel scrolls the board (pinch or Ctrl + wheel zooms) */
  panOnScroll?: boolean;
  onNodeClick?(id: string): void;
  onPaneClick?(): void;
  testId: string;
  children?: ReactNode;
  /** zoom to these nodes whenever key changes (e.g. after expanding a type) */
  focus?: { key: number; ids?: string[]; rect?: Rect };
}

export function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Flow {...props} />
    </ReactFlowProvider>
  );
}

function Flow({ nodes, edges, first, firstRect, panOnScroll, onNodeClick, onPaneClick, testId, children, focus }: Props) {
  const rf = useReactFlow();
  useEffect(() => {
    if (!focus?.ids?.length && !focus?.rect) return;
    const t = window.setTimeout(() => {
      if (focus.rect) rf.fitBounds(focus.rect, { padding: 0.04, duration: 350 });
      else rf.fitView({ nodes: focus.ids!.map((id) => ({ id })), padding: 0.12, maxZoom: 0.95, duration: 350 });
    }, 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key]);
  // keep React Flow's own node state so it can measure cards (needed by the minimap)
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<AnyNode>(nodes);
  // keep each box's measured size across updates, so React Flow never hides boxes while it re-measures
  useEffect(
    () =>
      setRfNodes((prev) => {
        const seen = new Map(prev.map((n) => [n.id, n.measured]));
        return nodes.map((n) => (seen.get(n.id) ? { ...n, measured: seen.get(n.id) } : n));
      }),
    [nodes, setRfNodes],
  );
  return (
    <div className="canvas" data-testid={testId}>
      <ReactFlow
        nodes={rfNodes}
        edges={edges}
        onNodesChange={onNodesChange}
        nodeTypes={nodeTypes}
        onNodeClick={(_, n) => onNodeClick?.(n.id)}
        onPaneClick={onPaneClick}
        nodesDraggable={false}
        nodesConnectable={false}
        panOnScroll={panOnScroll}
        zoomOnPinch
        fitView={!firstRect}
        fitViewOptions={{ nodes: first, padding: 0.1, maxZoom: 0.9 }}
        onInit={(inst) => { if (firstRect) inst.fitBounds(firstRect, { padding: 0.03 }); }}
        minZoom={0.1}
        defaultEdgeOptions={{ style: { stroke: '#4A4E58', strokeWidth: 1.5 } }}
        colorMode="dark"
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#2A2D35" />
        <MiniMap pannable zoomable nodeColor={(n) => (n.data as { strip: string }).strip} nodeBorderRadius={4} bgColor="#121318" maskColor="rgba(14,15,18,0.65)" />
        <Controls showInteractive={false} />
      </ReactFlow>
      {children}
    </div>
  );
}
