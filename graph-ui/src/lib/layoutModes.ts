import type { GraphData, GraphNode, LinkedProject } from "./types";

export type LayoutMode = "default" | "sphere" | "face";

const STORAGE_KEY = "cbm-layout-mode";
const SPHERE_RADIUS = 480;

/* ── Persistence ─────────────────────────────────────────── */

export function loadLayoutMode(): LayoutMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "sphere" || v === "face" || v === "default") return v;
  } catch {
    /* ignore */
  }
  return "default";
}

export function saveLayoutMode(mode: LayoutMode): void {
  try {
    localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    /* ignore */
  }
}

/* ── Path helpers ────────────────────────────────────────── */

export function getTopFolder(filePath?: string): string {
  if (!filePath) return "_other";
  const parts = filePath.split("/").filter(Boolean);
  return parts[0]?.toLowerCase() ?? "_other";
}

function getClusterKey(filePath?: string): string {
  if (!filePath) return "_other";
  const parts = filePath.split("/").filter(Boolean);
  return parts.slice(0, Math.min(2, parts.length)).join("/").toLowerCase();
}

/* ── Deterministic pseudo-random from node id ────────────── */

function hash01(id: number, salt: number): number {
  let h = (id * 2654435761 + salt * 1597334677) >>> 0;
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  h = ((h >>> 16) ^ h) * 0x45d9f3b;
  h = (h >>> 16) ^ h;
  return (h & 0xffff) / 0xffff;
}

/* ── Spherical coordinates (Y = north pole) ─────────────── */

function spherePoint(theta: number, phi: number, r: number): { x: number; y: number; z: number } {
  const sinT = Math.sin(theta);
  return {
    x: r * sinT * Math.cos(phi),
    y: r * Math.cos(theta),
    z: r * sinT * Math.sin(phi),
  };
}

/* Face region patches — theta from north pole, phi azimuth in X-Z plane.
 * Top-down view (+Y): center = forehead, upper-left = left eye, etc. */
interface FaceRegion {
  thetaMin: number;
  thetaMax: number;
  phiMin: number;
  phiMax: number;
}

const FACE_REGIONS: Record<string, FaceRegion> = {
  /* packages + docs → forehead ring (center of top-down circle) */
  packages: { thetaMin: 0.12, thetaMax: 0.38, phiMin: 0, phiMax: Math.PI * 2 },
  docs: { thetaMin: 0.12, thetaMax: 0.38, phiMin: 0, phiMax: Math.PI * 2 },
  /* apps → left eye (upper-left quadrant) */
  apps: { thetaMin: 0.32, thetaMax: 0.62, phiMin: 2.15, phiMax: 2.95 },
  /* services → right eye (upper-right quadrant) */
  services: { thetaMin: 0.32, thetaMax: 0.62, phiMin: 0.35, phiMax: 1.15 },
  /* flexhuman-os → mouth (lower-center arc) */
  "flexhuman-os": { thetaMin: 0.48, thetaMax: 0.78, phiMin: 1.25, phiMax: 1.95 },
  /* periphery filler — cheeks & chin */
  _other: { thetaMin: 0.55, thetaMax: 0.88, phiMin: 0, phiMax: Math.PI * 2 },
};

function faceRegionForFolder(folder: string): FaceRegion {
  return FACE_REGIONS[folder] ?? FACE_REGIONS._other;
}

/* ── Golden-angle spiral on sphere for cluster centroids ─── */

function goldenSpiralOnSphere(count: number, index: number, r: number): { x: number; y: number; z: number } {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const t = count <= 1 ? 0.5 : index / (count - 1);
  const theta = Math.acos(1 - 2 * t); /* uniform on sphere */
  const phi = goldenAngle * index;
  return spherePoint(theta, phi, r);
}

/* ── Layout within a spherical patch ─────────────────────── */

function pointInPatch(
  region: FaceRegion,
  localIndex: number,
  localCount: number,
  nodeId: number,
  r: number,
): { x: number; y: number; z: number } {
  const u = localCount <= 1 ? 0.5 : localIndex / (localCount - 1);
  const v = hash01(nodeId, 7);
  const w = hash01(nodeId, 13);

  const theta = region.thetaMin + u * (region.thetaMax - region.thetaMin) + (w - 0.5) * 0.04;
  const phiSpan = region.phiMax - region.phiMin;
  const phi =
    phiSpan >= Math.PI * 1.9
      ? v * Math.PI * 2
      : region.phiMin + v * phiSpan + (w - 0.5) * 0.05;

  return spherePoint(
    Math.max(0.05, Math.min(Math.PI / 2 - 0.02, theta)),
    phi,
    r * (0.97 + hash01(nodeId, 3) * 0.06),
  );
}

/* ── Tangent jitter for intra-cluster spread ─────────────── */

function tangentJitter(
  base: { x: number; y: number; z: number },
  nodeId: number,
  spread: number,
): { x: number; y: number; z: number } {
  const len = Math.sqrt(base.x ** 2 + base.y ** 2 + base.z ** 2) || 1;
  const nx = base.x / len;
  const ny = base.y / len;
  const nz = base.z / len;

  /* Pick arbitrary tangent vector */
  let tx = 1 - nx * nx;
  let ty = -nx * ny;
  let tz = -nx * nz;
  const tLen = Math.sqrt(tx ** 2 + ty ** 2 + tz ** 2) || 1;
  tx /= tLen;
  ty /= tLen;
  tz /= tLen;

  const bx = ny * tz - nz * ty;
  const by = nz * tx - nx * tz;
  const bz = nx * ty - ny * tx;

  const j1 = (hash01(nodeId, 1) - 0.5) * spread;
  const j2 = (hash01(nodeId, 2) - 0.5) * spread;

  return {
    x: base.x + tx * j1 + bx * j2,
    y: base.y + ty * j1 + by * j2,
    z: base.z + tz * j1 + bz * j2,
  };
}

/* ── Sphere mode: cluster centroids on golden spiral ─────── */

function layoutNodesSphere(nodes: GraphNode[]): GraphNode[] {
  const clusters = new Map<string, GraphNode[]>();
  for (const node of nodes) {
    const key = getClusterKey(node.file_path);
    const list = clusters.get(key);
    if (list) list.push(node);
    else clusters.set(key, [node]);
  }

  const clusterKeys = [...clusters.keys()].sort();
  const result: GraphNode[] = [];

  for (let ci = 0; ci < clusterKeys.length; ci++) {
    const key = clusterKeys[ci];
    const members = clusters.get(key)!;
    const centroid = goldenSpiralOnSphere(clusterKeys.length, ci, SPHERE_RADIUS);
    const spread = Math.min(45, 12 + Math.sqrt(members.length) * 4);

    for (let i = 0; i < members.length; i++) {
      const n = members[i];
      const pos = tangentJitter(centroid, n.id, spread);
      result.push({ ...n, x: pos.x, y: pos.y, z: pos.z });
    }
  }

  return result;
}

/* ── Face mode: semantic folder → facial region ──────────── */

function layoutNodesFace(nodes: GraphNode[]): GraphNode[] {
  const buckets = new Map<string, GraphNode[]>();

  for (const node of nodes) {
    const folder = getTopFolder(node.file_path);
    const regionKey =
      folder === "packages" || folder === "docs"
        ? folder
        : folder === "apps" || folder === "services" || folder === "flexhuman-os"
          ? folder
          : "_other";
    const list = buckets.get(regionKey);
    if (list) list.push(node);
    else buckets.set(regionKey, [node]);
  }

  const result: GraphNode[] = [];

  for (const [regionKey, members] of buckets) {
    const region = faceRegionForFolder(regionKey);
    members.sort((a, b) => a.id - b.id);

    for (let i = 0; i < members.length; i++) {
      const n = members[i];
      const pos = pointInPatch(region, i, members.length, n.id, SPHERE_RADIUS);
      const spread = regionKey === "_other" ? 18 : 12;
      const jittered = tangentJitter(pos, n.id, spread);
      result.push({ ...n, x: jittered.x, y: jittered.y, z: jittered.z });
    }
  }

  return result;
}

function layoutNodeList(nodes: GraphNode[], mode: LayoutMode): GraphNode[] {
  if (mode === "default" || nodes.length === 0) return nodes;
  if (mode === "sphere") return layoutNodesSphere(nodes);
  return layoutNodesFace(nodes);
}

function layoutLinkedProjects(
  linked: LinkedProject[] | undefined,
  mode: LayoutMode,
): LinkedProject[] | undefined {
  if (!linked || mode === "default") return linked;
  return linked.map((lp) => ({
    ...lp,
    nodes: layoutNodeList(lp.nodes, mode),
  }));
}

/* ── Public API ────────────────────────────────────────────── */

export function applyLayoutMode(data: GraphData, mode: LayoutMode): GraphData {
  if (mode === "default") return data;

  return {
    ...data,
    nodes: layoutNodeList(data.nodes, mode),
    linked_projects: layoutLinkedProjects(data.linked_projects, mode),
  };
}

export const LAYOUT_MODE_LABELS: Record<LayoutMode, string> = {
  default: "Default",
  sphere: "Sphere",
  face: "Face",
};

export const LAYOUT_MODES: LayoutMode[] = ["default", "sphere", "face"];
