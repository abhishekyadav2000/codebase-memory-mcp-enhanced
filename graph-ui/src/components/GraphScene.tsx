import { useState, useRef, useEffect, useCallback } from "react";
import { Canvas, useThree, useFrame } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { EffectComposer, Bloom } from "@react-three/postprocessing";
import * as THREE from "three";
import { NodeCloud } from "./NodeCloud";
import { EdgeLines } from "./EdgeLines";
import { NodeLabels } from "./NodeLabels";
import { NodeTooltip } from "./NodeTooltip";
import type { GraphData, GraphEdge, GraphNode, LinkedProject } from "../lib/types";

interface CameraTarget {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
}

function CameraAnimator({ target }: { target: CameraTarget | null }) {
  const { camera } = useThree();
  const targetRef = useRef<CameraTarget | null>(null);
  const progress = useRef(1);

  useEffect(() => {
    if (target) {
      targetRef.current = target;
      progress.current = 0;
    }
  }, [target]);

  useFrame(() => {
    if (!targetRef.current || progress.current >= 1) return;

    progress.current = Math.min(1, progress.current + 0.02);
    const t = 1 - Math.pow(1 - progress.current, 3);

    camera.position.lerp(targetRef.current.position, t * 0.08);
    camera.lookAt(targetRef.current.lookAt);
  });

  return null;
}

const IDLE_TIMEOUT_MS = 60_000;

function IdleAutoRotate({
  controlsRef,
  disabled,
}: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  disabled?: boolean;
}) {
  const lastInteraction = useRef(Date.now());

  const resetTimer = useCallback(() => {
    lastInteraction.current = Date.now();
    if (controlsRef.current) {
      controlsRef.current.autoRotate = false;
    }
  }, [controlsRef]);

  useEffect(() => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return;

    canvas.addEventListener("pointerdown", resetTimer);
    canvas.addEventListener("wheel", resetTimer);
    return () => {
      canvas.removeEventListener("pointerdown", resetTimer);
      canvas.removeEventListener("wheel", resetTimer);
    };
  }, [resetTimer]);

  useFrame(() => {
    if (!controlsRef.current || disabled) return;
    const idle = Date.now() - lastInteraction.current > IDLE_TIMEOUT_MS;
    controlsRef.current.autoRotate = idle;
  });

  return null;
}

interface GraphSceneProps {
  data: GraphData;
  highlightedIds: Set<number> | null;
  cameraTarget: CameraTarget | null;
  showLabels: boolean;
  onNodeClick: (node: GraphNode) => void;
  traceMode?: boolean;
  pathNodeIds?: Set<number> | null;
  currentHopNodeIds?: Set<number> | null;
  pathEdges?: GraphEdge[] | null;
  currentHop?: number;
  nodeHopMap?: Map<number, number> | null;
}

export type { CameraTarget };

export function GraphScene({
  data,
  highlightedIds,
  cameraTarget,
  showLabels,
  onNodeClick,
  traceMode = false,
  pathNodeIds = null,
  currentHopNodeIds = null,
  pathEdges = null,
  currentHop = 0,
  nodeHopMap = null,
}: GraphSceneProps) {
  const [hovered, setHovered] = useState<GraphNode | null>(null);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  const sceneHighlight = traceMode ? null : highlightedIds;

  return (
    <Canvas
      camera={{ position: [0, 0, 800], fov: 50, near: 0.1, far: 100000 }}
      style={{ background: "#06090f" }}
      dpr={[1, 2]}
      gl={{ antialias: true, alpha: false }}
    >
      <color attach="background" args={["#06090f"]} />
      <ambientLight intensity={0.5} />
      <pointLight position={[500, 500, 500]} intensity={0.6} />
      <pointLight
        position={[-300, -200, -300]}
        intensity={0.4}
        color="#6040ff"
      />

      <EdgeLines
        nodes={data.nodes}
        edges={data.edges}
        highlightedIds={sceneHighlight}
        traceMode={traceMode}
        pathNodeIds={pathNodeIds}
        pathEdges={pathEdges}
        currentHop={currentHop}
        nodeHopMap={nodeHopMap}
      />
      <NodeCloud
        nodes={data.nodes}
        highlightedIds={sceneHighlight}
        onHover={setHovered}
        onClick={onNodeClick}
        traceMode={traceMode}
        pathNodeIds={pathNodeIds}
        currentHopNodeIds={currentHopNodeIds}
      />
      {showLabels && (
        <NodeLabels
          nodes={data.nodes}
          highlightedIds={sceneHighlight}
          traceMode={traceMode}
          pathNodeIds={pathNodeIds}
        />
      )}

      {data.linked_projects?.map((lp: LinkedProject) => {
        const offsetNodes = lp.nodes.map((n) => ({
          ...n,
          x: n.x + lp.offset.x,
          y: n.y + lp.offset.y,
          z: n.z + lp.offset.z,
        }));
        return (
          <group key={lp.project}>
            <EdgeLines
              nodes={offsetNodes}
              edges={lp.edges}
              highlightedIds={null}
              opacity={traceMode ? 0.05 : 0.3}
            />
            <NodeCloud
              nodes={offsetNodes}
              highlightedIds={null}
              onHover={setHovered}
              onClick={onNodeClick}
              opacity={traceMode ? 0.05 : 0.5}
            />
            {lp.cross_edges && lp.cross_edges.length > 0 && (
              <EdgeLines
                nodes={data.nodes}
                targetNodes={offsetNodes}
                edges={lp.cross_edges}
                highlightedIds={sceneHighlight}
                opacity={traceMode ? 0.1 : 0.85}
              />
            )}
          </group>
        );
      })}

      {hovered && <NodeTooltip node={hovered} />}

      <CameraAnimator target={cameraTarget} />
      <IdleAutoRotate controlsRef={controlsRef} disabled={traceMode} />

      <EffectComposer>
        <Bloom
          luminanceThreshold={0.3}
          luminanceSmoothing={0.7}
          intensity={1.2}
          mipmapBlur
          radius={0.6}
        />
      </EffectComposer>

      <OrbitControls
        ref={controlsRef}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.5}
        zoomSpeed={1.5}
        minDistance={10}
        maxDistance={50000}
        autoRotateSpeed={0.4}
      />
    </Canvas>
  );
}

export function computeCameraTarget(
  nodes: GraphNode[],
  ids: Set<number>,
): CameraTarget | null {
  if (ids.size === 0) return null;

  let cx = 0,
    cy = 0,
    cz = 0,
    count = 0;
  for (const node of nodes) {
    if (ids.has(node.id)) {
      cx += node.x;
      cy += node.y;
      cz += node.z;
      count++;
    }
  }
  if (count === 0) return null;

  cx /= count;
  cy /= count;
  cz /= count;

  let maxDist = 0;
  for (const node of nodes) {
    if (ids.has(node.id)) {
      const d = Math.sqrt(
        (node.x - cx) ** 2 + (node.y - cy) ** 2 + (node.z - cz) ** 2,
      );
      if (d > maxDist) maxDist = d;
    }
  }

  const spreadDist = maxDist * 3;
  const minDist = count <= 5 ? 300 : 200;
  const distance = Math.max(minDist, spreadDist);
  const lookAt = new THREE.Vector3(cx, cy, cz);
  const position = new THREE.Vector3(
    cx + distance * 0.2,
    cy + distance * 0.15,
    cz + distance,
  );

  return { position, lookAt };
}

export function computeTopDownView(nodes: GraphNode[]): CameraTarget {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const n of nodes) {
    cx += n.x;
    cy += n.y;
    cz += n.z;
  }
  const count = nodes.length || 1;
  cx /= count;
  cy /= count;
  cz /= count;

  let maxR = 0;
  for (const n of nodes) {
    const dx = n.x - cx;
    const dz = n.z - cz;
    const r = Math.sqrt(dx * dx + dz * dz);
    if (r > maxR) maxR = r;
  }

  const height = Math.max(600, maxR * 2.2);
  return {
    position: new THREE.Vector3(cx, cy + height, cz),
    lookAt: new THREE.Vector3(cx, cy, cz),
  };
}
