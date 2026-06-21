import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { GraphNode } from "../lib/types";

interface NodeCloudProps {
  nodes: GraphNode[];
  highlightedIds: Set<number> | null;
  onHover: (node: GraphNode | null) => void;
  onClick: (node: GraphNode) => void;
  opacity?: number;
  traceMode?: boolean;
  pathNodeIds?: Set<number> | null;
  currentHopNodeIds?: Set<number> | null;
}

export function NodeCloud({
  nodes,
  highlightedIds,
  onHover,
  onClick,
  opacity = 1.0,
  traceMode = false,
  pathNodeIds = null,
  currentHopNodeIds = null,
}: NodeCloudProps) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const tempObj = useMemo(() => new THREE.Object3D(), []);
  const tempColor = useMemo(() => new THREE.Color(), []);
  const pulsePhase = useRef(0);

  const colors = useMemo(() => {
    const arr = new Float32Array(nodes.length * 3);
    const hasHighlight = highlightedIds && highlightedIds.size > 0;

    for (let i = 0; i < nodes.length; i++) {
      tempColor.set(nodes[i].color);
      const onPath = traceMode && pathNodeIds?.has(nodes[i].id);
      const isCurrentHop =
        traceMode && currentHopNodeIds?.has(nodes[i].id);

      if (traceMode) {
        if (!onPath) {
          tempColor.multiplyScalar(0.05);
        } else if (isCurrentHop) {
          const brightness = (tempColor.r + tempColor.g + tempColor.b) / 3;
          tempColor.multiplyScalar(1.8 + brightness * 1.2);
        } else {
          const brightness = (tempColor.r + tempColor.g + tempColor.b) / 3;
          tempColor.multiplyScalar(1.0 + brightness * 0.6);
        }
      } else if (hasHighlight && !highlightedIds.has(nodes[i].id)) {
        tempColor.multiplyScalar(0.15);
      } else {
        const brightness = (tempColor.r + tempColor.g + tempColor.b) / 3;
        const boost = 1.2 + brightness * 0.8;
        tempColor.multiplyScalar(boost);
      }
      arr[i * 3] = tempColor.r * opacity;
      arr[i * 3 + 1] = tempColor.g * opacity;
      arr[i * 3 + 2] = tempColor.b * opacity;
    }
    return arr;
  }, [nodes, highlightedIds, tempColor, opacity, traceMode, pathNodeIds, currentHopNodeIds]);

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    pulsePhase.current += delta * 4;
    const pulse = 1 + Math.sin(pulsePhase.current) * 0.35;

    const hasHighlight = highlightedIds && highlightedIds.size > 0;

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      tempObj.position.set(n.x, n.y, n.z);

      const onPath = traceMode && pathNodeIds?.has(n.id);
      const isCurrentHop =
        traceMode && currentHopNodeIds?.has(n.id);
      const isHighlighted =
        traceMode ? onPath : !hasHighlight || highlightedIds.has(n.id);

      let scale = n.size * (isHighlighted ? 0.5 : 0.2);
      if (isCurrentHop) {
        scale *= pulse;
      }
      tempObj.scale.set(scale, scale, scale);
      tempObj.updateMatrix();
      mesh.setMatrixAt(i, tempObj.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, undefined, nodes.length]}
      frustumCulled={false}
      onPointerOver={(e) => {
        e.stopPropagation();
        if (e.instanceId !== undefined && e.instanceId < nodes.length) {
          onHover(nodes[e.instanceId]);
        }
      }}
      onPointerOut={() => onHover(null)}
      onClick={(e) => {
        e.stopPropagation();
        if (e.instanceId !== undefined && e.instanceId < nodes.length) {
          onClick(nodes[e.instanceId]);
        }
      }}
    >
      <sphereGeometry args={[1, 32, 24]} />
      <meshBasicMaterial vertexColors toneMapped={false} />
      <instancedBufferAttribute
        attach="geometry-attributes-color"
        args={[colors, 3]}
      />
    </instancedMesh>
  );
}
