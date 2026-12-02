// Shared node canvas: dark dotted grid, pan/zoom, minimap, controls. Opens zoomed on the first block.
import { Background, BackgroundVariant, Controls, MiniMap, ReactFlow, useNodesState, type Edge } from '@xyflow/react';
import { useEffect, type ReactNode } from 'react';
import { nodeTypes, type CardNode } from './Card';

interface Props {
  nodes: CardNode[];
  edges: Edge[];
  first: { id: string }[];
  onNodeClick?(id: string): void;
  onPaneClick?(): void;
  testId: string;
  children?: ReactNode;
}

export function Canvas({ nodes, edges, first, onNodeClick, onPaneClick, testId, children }: Props) {
  // keep React Flow's own node state so it can measure cards (needed by the minimap)
  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<CardNode>(nodes);
  useEffect(() => setRfNodes(nodes), [nodes, setRfNodes]);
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
        fitView
        fitViewOptions={{ nodes: first, padding: 0.1, maxZoom: 0.9 }}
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
