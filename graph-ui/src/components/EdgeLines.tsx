import { useMemo } from "react";
import * as THREE from "three";
import type { GraphNode, GraphEdge } from "../lib/types";

interface EdgeLinesProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
  highlightedIds: Set<number> | null;
  opacity?: number;
  targetNodes?: GraphNode[];
  traceMode?: boolean;
  pathNodeIds?: Set<number> | null;
  pathEdges?: GraphEdge[] | null;
  currentHop?: number;
  nodeHopMap?: Map<number, number> | null;
}

function getClusterKey(fp?: string): string {
  if (!fp) return "";
  const parts = fp.split("/");
  return parts.slice(0, Math.min(2, parts.length)).join("/");
}

const EDGE_TYPE_COLORS: Record<string, string> = {
  CALLS: "#1DA27E",
  IMPORTS: "#3b82f6",
  DEFINES: "#a855f7",
  DEFINES_METHOD: "#a855f7",
  CONTAINS_FILE: "#22c55e",
  CONTAINS_FOLDER: "#22c55e",
  CONTAINS_PACKAGE: "#22c55e",
  HANDLES: "#eab308",
  IMPLEMENTS: "#f97316",
  HTTP_CALLS: "#e11d48",
  ASYNC_CALLS: "#ec4899",
  GRPC_CALLS: "#f59e0b",
  GRAPHQL_CALLS: "#e879f9",
  TRPC_CALLS: "#a78bfa",
  CROSS_HTTP_CALLS: "#fb923c",
  CROSS_ASYNC_CALLS: "#fb7185",
  CROSS_GRPC_CALLS: "#fbbf24",
  CROSS_GRAPHQL_CALLS: "#f0abfc",
  CROSS_TRPC_CALLS: "#c4b5fd",
  CROSS_CHANNEL: "#fdba74",
  MEMBER_OF: "#64748b",
  TESTS_FILE: "#06b6d4",
};

const DEFAULT_EDGE_COLOR = "#1C8585";

function edgeKey(e: GraphEdge): string {
  return `${e.source}:${e.target}:${e.type}`;
}

export function EdgeLines({
  nodes,
  edges,
  highlightedIds,
  opacity = 1.0,
  targetNodes,
  traceMode = false,
  pathNodeIds = null,
  pathEdges = null,
  currentHop = 0,
  nodeHopMap = null,
}: EdgeLinesProps) {
  const geometry = useMemo(() => {
    const srcMap = new Map<number, number>();
    for (let i = 0; i < nodes.length; i++) {
      srcMap.set(nodes[i].id, i);
    }
    const tgtArr = targetNodes ?? nodes;
    const tgtMap = targetNodes ? new Map<number, number>() : srcMap;
    if (targetNodes) {
      for (let i = 0; i < targetNodes.length; i++) {
        tgtMap.set(targetNodes[i].id, i);
      }
    }

    const hasHighlight = highlightedIds && highlightedIds.size > 0;
    const activeEdges = traceMode && pathEdges ? pathEdges : edges;

    const pathEdgeSet = traceMode && pathEdges
      ? new Set(pathEdges.map(edgeKey))
      : null;

    const positions = new Float32Array(activeEdges.length * 6);
    const colors = new Float32Array(activeEdges.length * 6);
    let validCount = 0;

    const currentHopNum = traceMode && nodeHopMap ? currentHop : -1;

    for (const edge of activeEdges) {
      const si = srcMap.get(edge.source);
      const ti = tgtMap.get(edge.target);
      if (si === undefined || ti === undefined) continue;

      const s = nodes[si];
      const t = tgtArr[ti];

      if (traceMode && pathNodeIds) {
        if (!pathNodeIds.has(s.id) || !pathNodeIds.has(t.id)) continue;
      }

      const sHL = !hasHighlight || highlightedIds.has(s.id);
      const tHL = !hasHighlight || highlightedIds.has(t.id);
      if (!traceMode && hasHighlight && !sHL && !tHL) continue;

      const sameCluster =
        getClusterKey(s.file_path) === getClusterKey(t.file_path);

      let intensity = sameCluster ? 0.25 : 0.06;
      if (traceMode && nodeHopMap && pathEdgeSet?.has(edgeKey(edge))) {
        const sh = nodeHopMap.get(s.id) ?? 999;
        const th = nodeHopMap.get(t.id) ?? 999;
        const maxH = Math.max(sh, th);
        const minH = Math.min(sh, th);
        if (maxH <= currentHopNum) {
          const atCurrentHop = maxH === currentHopNum || minH === currentHopNum;
          intensity = atCurrentHop ? 1.0 : 0.55;
        } else {
          continue;
        }
      } else if (hasHighlight) {
        intensity = sHL && tHL ? 0.5 : 0.04;
      }

      const off = validCount * 6;
      positions[off] = s.x;
      positions[off + 1] = s.y;
      positions[off + 2] = s.z;
      positions[off + 3] = t.x;
      positions[off + 4] = t.y;
      positions[off + 5] = t.z;

      const edgeColor = new THREE.Color(
        EDGE_TYPE_COLORS[edge.type] ?? DEFAULT_EDGE_COLOR,
      );
      colors[off] = edgeColor.r * intensity;
      colors[off + 1] = edgeColor.g * intensity;
      colors[off + 2] = edgeColor.b * intensity;
      colors[off + 3] = edgeColor.r * intensity;
      colors[off + 4] = edgeColor.g * intensity;
      colors[off + 5] = edgeColor.b * intensity;
      validCount++;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.BufferAttribute(positions.slice(0, validCount * 6), 3),
    );
    geo.setAttribute(
      "color",
      new THREE.BufferAttribute(colors.slice(0, validCount * 6), 3),
    );
    return geo;
  }, [
    nodes,
    edges,
    highlightedIds,
    targetNodes,
    traceMode,
    pathNodeIds,
    pathEdges,
    currentHop,
    nodeHopMap,
  ]);

  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial
        vertexColors
        transparent
        opacity={opacity}
        blending={THREE.AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </lineSegments>
  );
}
