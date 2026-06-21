import { useEffect, useState, useCallback, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { useGraphData } from "../hooks/useGraphData";
import { useSignalTrace } from "../hooks/useSignalTrace";
import {
  GraphScene,
  computeCameraTarget,
  computeTopDownView,
  type CameraTarget,
} from "./GraphScene";
import { Sidebar } from "./Sidebar";
import { FilterPanel } from "./FilterPanel";
import { NodeDetailPanel } from "./NodeDetailPanel";
import { SignalTraceBar } from "./SignalTraceBar";
import { ResizeHandle } from "./ResizeHandle";
import { ErrorBoundary } from "./ErrorBoundary";
import type { GraphNode, GraphData } from "../lib/types";
import {
  applyLayoutMode,
  loadLayoutMode,
  saveLayoutMode,
  LAYOUT_MODES,
  LAYOUT_MODE_LABELS,
  type LayoutMode,
} from "../lib/layoutModes";

function loadWidth(key: string, fallback: number): number {
  try {
    const v = localStorage.getItem(key);
    if (v) return Math.max(150, Math.min(600, parseInt(v, 10)));
  } catch { /* ignore */ }
  return fallback;
}
function saveWidth(key: string, value: number) {
  try { localStorage.setItem(key, String(Math.round(value))); } catch { /* ignore */ }
}

interface GraphTabProps {
  project: string | null;
}

export function GraphTab({ project }: GraphTabProps) {
  const { data, loading, error, fetchOverview } = useGraphData();
  const [highlightedIds, setHighlightedIds] = useState<Set<number> | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget | null>(null);
  const [showLabels, setShowLabels] = useState(true);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(() => loadLayoutMode());
  const [leftWidth, setLeftWidth] = useState(() => loadWidth("cbm-left-w", 260));
  const [rightWidth, setRightWidth] = useState(() => loadWidth("cbm-right-w", 280));

  const [enabledLabels, setEnabledLabels] = useState<Set<string>>(new Set());
  const [enabledEdgeTypes, setEnabledEdgeTypes] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!data) return;
    const labels = new Set(data.nodes.map((n) => n.label));
    const types = new Set(data.edges.map((e) => e.type));
    for (const lp of data.linked_projects ?? []) {
      for (const n of lp.nodes) labels.add(n.label);
      for (const e of lp.edges) types.add(e.type);
      for (const e of lp.cross_edges) types.add(e.type);
    }
    setEnabledLabels(labels);
    setEnabledEdgeTypes(types);
  }, [data]);

  const filteredData: GraphData | null = useMemo(() => {
    if (!data) return null;

    const nodes = data.nodes.filter((n) => enabledLabels.has(n.label));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = data.edges.filter(
      (e) =>
        enabledEdgeTypes.has(e.type) &&
        nodeIds.has(e.source) &&
        nodeIds.has(e.target),
    );

    const linked_projects = data.linked_projects?.map((lp) => {
      const lpNodes = lp.nodes.filter((n) => enabledLabels.has(n.label));
      const lpIds = new Set(lpNodes.map((n) => n.id));
      const lpEdges = lp.edges.filter(
        (e) =>
          enabledEdgeTypes.has(e.type) && lpIds.has(e.source) && lpIds.has(e.target),
      );
      const crossEdges = lp.cross_edges.filter(
        (e) =>
          enabledEdgeTypes.has(e.type) && nodeIds.has(e.source) && lpIds.has(e.target),
      );
      return { ...lp, nodes: lpNodes, edges: lpEdges, cross_edges: crossEdges };
    });

    return { nodes, edges, total_nodes: data.total_nodes, linked_projects };
  }, [data, enabledLabels, enabledEdgeTypes]);

  const layoutData: GraphData | null = useMemo(() => {
    if (!filteredData) return null;
    return applyLayoutMode(filteredData, layoutMode);
  }, [filteredData, layoutMode]);

  const trace = useSignalTrace(project, layoutData);

  const handleLayoutModeChange = useCallback((mode: LayoutMode) => {
    setLayoutMode(mode);
    saveLayoutMode(mode);
    setCameraTarget(null);
  }, []);

  useEffect(() => {
    if (project) {
      fetchOverview(project);
      setHighlightedIds(null);
      setSelectedPath(null);
      trace.exitTrace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, fetchOverview]);

  /* Camera follows trace hop */
  useEffect(() => {
    if (!layoutData || trace.state.phase !== "playback") return;
    const hop = trace.state.hops[trace.state.currentHopIndex];
    if (!hop || hop.nodeIds.length === 0) return;
    const ids = new Set(hop.nodeIds);
    setCameraTarget(computeCameraTarget(layoutData.nodes, ids));
  }, [
    layoutData,
    trace.state.phase,
    trace.state.currentHopIndex,
    trace.state.hops,
  ]);

  /* Esc exits trace mode */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && trace.isActive) {
        trace.exitTrace();
        setHighlightedIds(null);
        setSelectedPath(null);
        setCameraTarget(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [trace]);

  const handleSelectPath = useCallback(
    (path: string, nodeIds: Set<number>) => {
      if (trace.isActive) return;
      if (!layoutData || !path || nodeIds.size === 0) {
        setHighlightedIds(null);
        setSelectedPath(null);
        setCameraTarget(null);
        return;
      }
      setSelectedPath(path);
      setHighlightedIds(nodeIds);
      setCameraTarget(computeCameraTarget(layoutData.nodes, nodeIds));
    },
    [layoutData, trace.isActive],
  );

  const handleNodeClick = useCallback(
    (node: GraphNode) => {
      if (!layoutData) return;
      if (trace.isActive) {
        setSelectedNode(node);
        return;
      }
      setSelectedNode(node);

      const connectedIds = new Set([node.id]);
      for (const edge of layoutData.edges) {
        if (edge.source === node.id) connectedIds.add(edge.target);
        if (edge.target === node.id) connectedIds.add(edge.source);
      }
      setHighlightedIds(connectedIds);
      setSelectedPath(node.file_path ?? null);
      setCameraTarget(computeCameraTarget(layoutData.nodes, connectedIds));
    },
    [layoutData, trace.isActive],
  );

  const handleNavigateToNode = useCallback(
    (node: GraphNode) => {
      handleNodeClick(node);
    },
    [handleNodeClick],
  );

  const toggleLabel = useCallback((label: string) => {
    setEnabledLabels((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }, []);

  const toggleEdgeType = useCallback((type: string) => {
    setEnabledEdgeTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  const enableAll = useCallback(() => {
    if (!data) return;
    const labels = new Set(data.nodes.map((n) => n.label));
    const types = new Set(data.edges.map((e) => e.type));
    for (const lp of data.linked_projects ?? []) {
      for (const n of lp.nodes) labels.add(n.label);
      for (const e of lp.edges) types.add(e.type);
      for (const e of lp.cross_edges) types.add(e.type);
    }
    setEnabledLabels(labels);
    setEnabledEdgeTypes(types);
  }, [data]);

  const disableAll = useCallback(() => {
    setEnabledLabels(new Set());
    setEnabledEdgeTypes(new Set());
  }, []);

  const handleExitTrace = useCallback(() => {
    trace.exitTrace();
    setHighlightedIds(null);
    setSelectedPath(null);
    setCameraTarget(null);
  }, [trace]);

  const currentHopNumber =
    trace.state.phase === "playback"
      ? (trace.state.hops[trace.state.currentHopIndex]?.hop ?? 0)
      : 0;

  if (!project) {
    return (
      <div className="flex items-center justify-center h-full">
        <p className="text-white/30 text-sm">
          Select a project from the Stats tab
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <div className="w-8 h-8 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin mx-auto mb-3" />
          <p className="text-white/40 text-sm">Computing layout...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center p-8">
          <p className="text-red-400 text-sm mb-2">{error}</p>
          <Button variant="outline" size="sm" onClick={() => fetchOverview(project)}>
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!data || !filteredData || !layoutData || layoutData.nodes.length === 0) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <p className="text-white/30 text-sm mb-3">
            {data && filteredData?.nodes.length === 0
              ? "All nodes filtered out"
              : "No nodes in this project"}
          </p>
          {data && filteredData?.nodes.length === 0 && (
            <Button size="sm" onClick={enableAll}>
              Reset Filters
            </Button>
          )}
        </div>
      </div>
    );
  }

  const inTrace = trace.state.phase === "playback";

  return (
    <div className="h-full flex">
      <div
        className="border-r border-border/30 flex flex-col h-full bg-[#0b1920]/90 backdrop-blur-md shrink-0"
        style={{ width: leftWidth }}
      >
        <FilterPanel
          data={data}
          enabledLabels={enabledLabels}
          enabledEdgeTypes={enabledEdgeTypes}
          showLabels={showLabels}
          traceActive={inTrace}
          onToggleLabel={toggleLabel}
          onToggleEdgeType={toggleEdgeType}
          onToggleShowLabels={() => setShowLabels((v) => !v)}
          onEnableAll={enableAll}
          onDisableAll={disableAll}
        />
        <Sidebar
          nodes={layoutData.nodes}
          onSelectPath={handleSelectPath}
          selectedPath={selectedPath}
        />
      </div>
      <ResizeHandle
        side="left"
        onResize={(d) => {
          setLeftWidth((w) => {
            const nw = Math.max(150, Math.min(500, w + d));
            saveWidth("cbm-left-w", nw);
            return nw;
          });
        }}
      />

      <div className="flex-1 relative overflow-hidden">
        <ErrorBoundary>
          <GraphScene
            data={layoutData}
            highlightedIds={inTrace ? null : highlightedIds}
            cameraTarget={cameraTarget}
            showLabels={showLabels}
            onNodeClick={handleNodeClick}
            traceMode={inTrace}
            pathNodeIds={inTrace ? trace.state.pathNodeIds : null}
            currentHopNodeIds={inTrace ? trace.currentHopNodeIds : null}
            pathEdges={inTrace ? trace.state.pathEdges : null}
            currentHop={currentHopNumber}
            nodeHopMap={inTrace ? trace.state.nodeHopMap : null}
          />
        </ErrorBoundary>

        <SignalTraceBar
          state={trace.state}
          onQueryChange={trace.setQuery}
          onSearch={trace.debouncedSearch}
          onSelectMatch={trace.startTrace}
          onPrev={trace.prevHop}
          onNext={trace.nextHop}
          onPlay={trace.togglePlay}
          onExit={handleExitTrace}
        />

        <div className="absolute top-4 left-4 text-[11px] text-white/30 pointer-events-none font-mono">
          <p>
            {layoutData.nodes.length.toLocaleString()} nodes /{" "}
            {layoutData.edges.length.toLocaleString()} edges
          </p>
          {layoutMode !== "default" && (
            <p className="text-cyan-400/40 mt-0.5">
              layout: {LAYOUT_MODE_LABELS[layoutMode]}
            </p>
          )}
          {data.nodes.length > layoutData.nodes.length && (
            <p className="text-white/25 mt-0.5">
              filtered from {data.nodes.length.toLocaleString()}
            </p>
          )}
          {inTrace && (
            <p className="text-cyan-400/60 mt-0.5">
              trace: {trace.state.targetName} · {trace.state.pathNodeIds.size} nodes
            </p>
          )}
          {!inTrace && highlightedIds && highlightedIds.size > 0 && (
            <p className="text-cyan-400/50 mt-0.5">
              {highlightedIds.size} selected
            </p>
          )}
        </div>

        <div className="absolute top-4 right-4 flex flex-wrap gap-2 justify-end max-w-[420px]">
          <div className="flex rounded-md overflow-hidden border border-border/50 bg-[#0b1920]/80 backdrop-blur-sm">
            {LAYOUT_MODES.map((mode) => (
              <Button
                key={mode}
                variant={layoutMode === mode ? "default" : "ghost"}
                size="sm"
                className="rounded-none h-8 px-2.5 text-xs"
                onClick={() => handleLayoutModeChange(mode)}
              >
                {LAYOUT_MODE_LABELS[mode]}
              </Button>
            ))}
          </div>
          {layoutMode !== "default" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setCameraTarget(computeTopDownView(layoutData.nodes))
              }
            >
              Top View
            </Button>
          )}
          {!inTrace && highlightedIds && (
            <Button
              size="sm"
              onClick={() => {
                setHighlightedIds(null);
                setSelectedPath(null);
                setSelectedNode(null);
                setCameraTarget(null);
              }}
            >
              Clear
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              trace.exitTrace();
              setHighlightedIds(null);
              setSelectedPath(null);
              setSelectedNode(null);
              setCameraTarget(null);
              fetchOverview(project);
            }}
          >
            Refresh
          </Button>
        </div>
      </div>

      {selectedNode && layoutData && (
        <>
          <ResizeHandle
            side="right"
            onResize={(d) => {
              setRightWidth((w) => {
                const nw = Math.max(200, Math.min(500, w + d));
                saveWidth("cbm-right-w", nw);
                return nw;
              });
            }}
          />
          <div
            className="border-l border-border shrink-0 h-full overflow-hidden"
            style={{ width: rightWidth, maxHeight: "100%" }}
          >
            <NodeDetailPanel
              node={selectedNode}
              allNodes={layoutData.nodes}
              allEdges={layoutData.edges}
              onClose={() => {
                setSelectedNode(null);
                if (!inTrace) {
                  setHighlightedIds(null);
                  setSelectedPath(null);
                }
              }}
              onNavigate={handleNavigateToNode}
            />
          </div>
        </>
      )}
    </div>
  );
}
