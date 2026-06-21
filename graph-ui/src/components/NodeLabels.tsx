import { useMemo } from "react";
import { Billboard, Text } from "@react-three/drei";
import type { GraphNode } from "../lib/types";

interface NodeLabelsProps {
  nodes: GraphNode[];
  highlightedIds: Set<number> | null;
  maxLabels?: number;
  traceMode?: boolean;
  pathNodeIds?: Set<number> | null;
}

export function NodeLabels({
  nodes,
  highlightedIds,
  maxLabels = 80,
  traceMode = false,
  pathNodeIds = null,
}: NodeLabelsProps) {
  const labeled = useMemo(() => {
    if (traceMode && pathNodeIds && pathNodeIds.size > 0) {
      return nodes.filter((n) => pathNodeIds.has(n.id));
    }

    const hasHighlight = highlightedIds && highlightedIds.size > 0;

    if (hasHighlight) {
      return nodes
        .filter((n) => highlightedIds.has(n.id))
        .sort((a, b) => b.size - a.size)
        .slice(0, maxLabels);
    }

    return [...nodes].sort((a, b) => b.size - a.size).slice(0, maxLabels);
  }, [nodes, highlightedIds, maxLabels, traceMode, pathNodeIds]);

  return (
    <group>
      {labeled.map((node) => (
        <Billboard
          key={node.id}
          position={[node.x, node.y + node.size * 0.7, node.z]}
          follow
        >
          <Text
            fontSize={Math.max(1.8, node.size * 0.4)}
            color={node.color}
            anchorX="center"
            anchorY="bottom"
            outlineWidth={0.2}
            outlineColor="#000000"
            fillOpacity={0.95}
          >
            {node.name}
          </Text>
        </Billboard>
      ))}
    </group>
  );
}
