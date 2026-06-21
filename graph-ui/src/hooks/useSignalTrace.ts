import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { callTool } from "../api/rpc";
import type { GraphData, GraphEdge, GraphNode } from "../lib/types";

export type TracePhase = "idle" | "searching" | "tracing" | "playback" | "exit";

export interface SearchMatch {
  name: string;
  qualified_name: string;
  label: string;
  file_path?: string;
}

export interface TraceHop {
  hop: number;
  nodeIds: number[];
  labels: string[];
}

export interface TraceState {
  phase: TracePhase;
  query: string;
  matches: SearchMatch[];
  targetName: string | null;
  targetQualifiedName: string | null;
  pathNodeIds: Set<number>;
  hops: TraceHop[];
  currentHopIndex: number;
  pathEdges: GraphEdge[];
  nodeHopMap: Map<number, number>;
  isPlaying: boolean;
  error: string | null;
}

const PLAY_INTERVAL_MS = 2200;

const INITIAL: TraceState = {
  phase: "idle",
  query: "",
  matches: [],
  targetName: null,
  targetQualifiedName: null,
  pathNodeIds: new Set(),
  hops: [],
  currentHopIndex: 0,
  pathEdges: [],
  nodeHopMap: new Map(),
  isPlaying: false,
  error: null,
};

interface SearchGraphResponse {
  results?: SearchMatch[];
  total?: number;
  error?: string;
}

interface TraceNodeResult {
  name: string;
  qualified_name: string;
  hop: number;
}

interface TracePathResponse {
  function?: string;
  callees?: TraceNodeResult[];
  callers?: TraceNodeResult[];
  error?: string;
}

function normalize(s: string): string {
  return s.trim().toLowerCase();
}

export function resolveNodeId(
  nodes: GraphNode[],
  name: string,
  qualifiedName?: string,
): number | null {
  if (qualifiedName) {
    const exact = nodes.find((n) => n.qualified_name === qualifiedName);
    if (exact) return exact.id;
    const qnLower = normalize(qualifiedName);
    const ci = nodes.find((n) => n.qualified_name && normalize(n.qualified_name) === qnLower);
    if (ci) return ci.id;
    const suffix = qualifiedName.split(".").pop();
    if (suffix) {
      const bySuffix = nodes.filter((n) => n.name === suffix);
      if (bySuffix.length === 1) return bySuffix[0].id;
    }
  }

  const byName = nodes.filter((n) => n.name === name);
  if (byName.length === 1) return byName[0].id;
  if (byName.length > 1 && qualifiedName) {
    const fileHint = qualifiedName.includes("/")
      ? qualifiedName
      : undefined;
    if (fileHint) {
      const narrowed = byName.filter(
        (n) => n.file_path && qualifiedName.includes(n.file_path.split("/").pop() ?? ""),
      );
      if (narrowed.length === 1) return narrowed[0].id;
    }
  }

  const nameLower = normalize(name);
  const ciName = nodes.filter((n) => normalize(n.name) === nameLower);
  if (ciName.length === 1) return ciName[0].id;

  return null;
}

function inferPathEdges(
  edges: GraphEdge[],
  pathNodeIds: Set<number>,
): GraphEdge[] {
  const callTypes = new Set([
    "CALLS",
    "ASYNC_CALLS",
    "HTTP_CALLS",
    "GRPC_CALLS",
    "GRAPHQL_CALLS",
    "TRPC_CALLS",
  ]);
  return edges.filter(
    (e) =>
      pathNodeIds.has(e.source) &&
      pathNodeIds.has(e.target) &&
      callTypes.has(e.type),
  );
}

function buildHopsFromTrace(
  nodes: GraphNode[],
  rootName: string,
  rootQn: string | null,
  trace: TracePathResponse,
): { hops: TraceHop[]; pathNodeIds: Set<number>; nodeHopMap: Map<number, number> } {
  const pathNodeIds = new Set<number>();
  const nodeHopMap = new Map<number, number>();
  const hopBuckets = new Map<number, { ids: number[]; labels: string[] }>();

  const rootId = resolveNodeId(nodes, rootName, rootQn ?? undefined);
  if (rootId !== null) {
    pathNodeIds.add(rootId);
    nodeHopMap.set(rootId, 0);
  }

  const addTraceNodes = (items: TraceNodeResult[] | undefined) => {
    if (!items) return;
    for (const item of items) {
      const id = resolveNodeId(nodes, item.name, item.qualified_name);
      if (id === null) continue;
      pathNodeIds.add(id);
      const existing = nodeHopMap.get(id);
      if (existing === undefined || item.hop < existing) {
        nodeHopMap.set(id, item.hop);
      }
    }
  };

  addTraceNodes(trace.callees);
  addTraceNodes(trace.callers);

  for (const [id, hop] of nodeHopMap) {
    let bucket = hopBuckets.get(hop);
    if (!bucket) {
      bucket = { ids: [], labels: [] };
      hopBuckets.set(hop, bucket);
    }
    if (!bucket.ids.includes(id)) {
      bucket.ids.push(id);
      const node = nodes.find((n) => n.id === id);
      bucket.labels.push(node?.name ?? `#${id}`);
    }
  }

  const hops: TraceHop[] = [...hopBuckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hop, { ids, labels }]) => ({ hop, nodeIds: ids, labels }));

  return { hops, pathNodeIds, nodeHopMap };
}

export function useSignalTrace(project: string | null, layoutData: GraphData | null) {
  const [state, setState] = useState<TraceState>(INITIAL);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const clearPlayTimer = useCallback(() => {
    if (playTimer.current) {
      clearInterval(playTimer.current);
      playTimer.current = null;
    }
  }, []);

  const exitTrace = useCallback(() => {
    clearPlayTimer();
    setState(INITIAL);
  }, [clearPlayTimer]);

  const setQuery = useCallback((query: string) => {
    setState((s) => ({ ...s, query, error: null }));
  }, []);

  const search = useCallback(
    async (query: string) => {
      if (!project || !query.trim()) {
        setState((s) => ({ ...s, matches: [], phase: "idle" }));
        return;
      }
      setState((s) => ({ ...s, phase: "searching", error: null }));
      try {
        const resp = await callTool<SearchGraphResponse>("search_graph", {
          project,
          query: query.trim(),
          limit: 5,
        });
        if (resp.error) {
          setState((s) => ({
            ...s,
            phase: "idle",
            matches: [],
            error: resp.error ?? "Search failed",
          }));
          return;
        }
        const matches = (resp.results ?? []).slice(0, 5);
        setState((s) => ({ ...s, phase: "idle", matches, error: null }));
      } catch (e) {
        setState((s) => ({
          ...s,
          phase: "idle",
          matches: [],
          error: e instanceof Error ? e.message : "Search failed",
        }));
      }
    },
    [project],
  );

  const debouncedSearch = useCallback(
    (query: string) => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (!query.trim()) {
        setState((s) => ({ ...s, matches: [], phase: "idle" }));
        return;
      }
      searchTimer.current = setTimeout(() => search(query), 280);
    },
    [search],
  );

  const startTrace = useCallback(
    async (match: SearchMatch) => {
      if (!project || !layoutData) return;
      clearPlayTimer();

      const traceName = match.qualified_name || match.name;
      setState((s) => ({
        ...s,
        phase: "tracing",
        targetName: match.name,
        targetQualifiedName: match.qualified_name || null,
        query: match.name,
        matches: [],
        error: null,
        isPlaying: false,
      }));

      try {
        const trace = await callTool<TracePathResponse>("trace_path", {
          project,
          function_name: traceName,
          direction: "both",
          depth: 4,
          mode: "calls",
        });

        if (trace.error) {
          setState((s) => ({
            ...s,
            phase: "idle",
            error: trace.error ?? "Trace failed",
          }));
          return;
        }

        const { hops, pathNodeIds, nodeHopMap } = buildHopsFromTrace(
          layoutData.nodes,
          match.name,
          match.qualified_name || null,
          trace,
        );

        if (pathNodeIds.size === 0) {
          setState((s) => ({
            ...s,
            phase: "idle",
            error: "No matching nodes found in the current graph layout",
          }));
          return;
        }

        const pathEdges = inferPathEdges(layoutData.edges, pathNodeIds);

        setState((s) => ({
          ...s,
          phase: "playback",
          pathNodeIds,
          hops,
          currentHopIndex: 0,
          pathEdges,
          nodeHopMap,
          isPlaying: false,
          error: null,
        }));
      } catch (e) {
        setState((s) => ({
          ...s,
          phase: "idle",
          error: e instanceof Error ? e.message : "Trace failed",
        }));
      }
    },
    [project, layoutData, clearPlayTimer],
  );

  const goToHop = useCallback((index: number) => {
    setState((s) => {
      if (s.phase !== "playback" || s.hops.length === 0) return s;
      const clamped = Math.max(0, Math.min(s.hops.length - 1, index));
      return { ...s, currentHopIndex: clamped };
    });
  }, []);

  const prevHop = useCallback(() => {
    setState((s) => {
      if (s.phase !== "playback") return s;
      return { ...s, currentHopIndex: Math.max(0, s.currentHopIndex - 1), isPlaying: false };
    });
    clearPlayTimer();
  }, [clearPlayTimer]);

  const nextHop = useCallback(() => {
    setState((s) => {
      if (s.phase !== "playback") return s;
      const next = Math.min(s.hops.length - 1, s.currentHopIndex + 1);
      if (next >= s.hops.length - 1) clearPlayTimer();
      return {
        ...s,
        currentHopIndex: next,
        isPlaying: next < s.hops.length - 1 ? s.isPlaying : false,
      };
    });
  }, [clearPlayTimer]);

  const togglePlay = useCallback(() => {
    setState((s) => {
      if (s.phase !== "playback" || s.hops.length <= 1) return s;
      const willPlay = !s.isPlaying;
      if (willPlay) {
        clearPlayTimer();
        playTimer.current = setInterval(() => {
          setState((inner) => {
            if (inner.phase !== "playback" || !inner.isPlaying) return inner;
            const next = inner.currentHopIndex + 1;
            if (next >= inner.hops.length) {
              clearPlayTimer();
              return { ...inner, currentHopIndex: inner.hops.length - 1, isPlaying: false };
            }
            return { ...inner, currentHopIndex: next };
          });
        }, PLAY_INTERVAL_MS);
      } else {
        clearPlayTimer();
      }
      return { ...s, isPlaying: willPlay };
    });
  }, [clearPlayTimer]);

  useEffect(() => {
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      clearPlayTimer();
    };
  }, [clearPlayTimer]);

  const isActive = state.phase === "playback" || state.phase === "tracing";

  const currentHopNodeIds = useMemo(() => {
    if (state.phase !== "playback" || state.hops.length === 0) return new Set<number>();
    const hop = state.hops[state.currentHopIndex];
    return new Set(hop?.nodeIds ?? []);
  }, [state.phase, state.hops, state.currentHopIndex]);

  const visibleHopNodeIds = useMemo(() => {
    if (state.phase !== "playback") return new Set<number>();
    const ids = new Set<number>();
    for (let i = 0; i <= state.currentHopIndex && i < state.hops.length; i++) {
      for (const id of state.hops[i].nodeIds) ids.add(id);
    }
    return ids;
  }, [state.phase, state.hops, state.currentHopIndex]);

  return {
    state,
    isActive,
    currentHopNodeIds,
    visibleHopNodeIds,
    setQuery,
    debouncedSearch,
    search,
    startTrace,
    exitTrace,
    prevHop,
    nextHop,
    togglePlay,
    goToHop,
  };
}
