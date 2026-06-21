import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { SearchMatch, TraceState } from "../hooks/useSignalTrace";

interface SignalTraceBarProps {
  state: TraceState;
  onQueryChange: (query: string) => void;
  onSearch: (query: string) => void;
  onSelectMatch: (match: SearchMatch) => void;
  onPrev: () => void;
  onNext: () => void;
  onPlay: () => void;
  onExit: () => void;
}

export function SignalTraceBar({
  state,
  onQueryChange,
  onSearch,
  onSelectMatch,
  onPrev,
  onNext,
  onPlay,
  onExit,
}: SignalTraceBarProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const showDropdown =
    open &&
    state.phase !== "playback" &&
    state.matches.length > 0 &&
    state.query.trim().length > 0;

  const inPlayback = state.phase === "playback";
  const tracing = state.phase === "tracing";

  return (
    <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-none w-full max-w-xl px-4">
      <div ref={wrapRef} className="pointer-events-auto w-full relative">
        <Input
          value={state.query}
          disabled={tracing}
          placeholder="Trace a function, route, or class…"
          className="h-10 bg-[#0b1920]/90 backdrop-blur-md border-border/50 text-sm shadow-lg"
          onChange={(e) => {
            onQueryChange(e.target.value);
            onSearch(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && state.matches.length > 0) {
              e.preventDefault();
              onSelectMatch(state.matches[0]);
              setOpen(false);
            }
            if (e.key === "Escape") {
              if (inPlayback) onExit();
              else setOpen(false);
            }
          }}
        />

        {state.phase === "searching" && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <div className="w-4 h-4 border-2 border-cyan-400/30 border-t-cyan-400 rounded-full animate-spin" />
          </div>
        )}

        {showDropdown && (
          <div className="absolute top-full mt-1 w-full rounded-md border border-border/50 bg-[#0b1920]/95 backdrop-blur-md shadow-xl overflow-hidden">
            {state.matches.map((m, i) => (
              <button
                key={`${m.qualified_name}-${i}`}
                type="button"
                className="w-full text-left px-3 py-2 hover:bg-white/[0.06] transition-colors border-b border-border/20 last:border-0"
                onClick={() => {
                  onSelectMatch(m);
                  setOpen(false);
                }}
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm text-foreground/90 font-medium truncate">
                    {m.name}
                  </span>
                  <span className="text-[10px] text-cyan-400/60 shrink-0">{m.label}</span>
                </div>
                {m.file_path && (
                  <p className="text-[10px] text-foreground/35 truncate mt-0.5 font-mono">
                    {m.file_path}
                  </p>
                )}
              </button>
            ))}
          </div>
        )}

        {state.error && (
          <p className="absolute top-full mt-1 text-[11px] text-red-400/90 text-center w-full">
            {state.error}
          </p>
        )}
      </div>

      {inPlayback && state.hops.length > 0 && (
        <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-border/50 bg-[#0b1920]/90 backdrop-blur-md px-2 py-1 shadow-lg">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            onClick={onPrev}
            disabled={state.currentHopIndex === 0}
          >
            ◀ Prev
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs"
            onClick={onNext}
            disabled={state.currentHopIndex >= state.hops.length - 1}
          >
            ▶ Next
          </Button>
          <Button
            variant={state.isPlaying ? "default" : "ghost"}
            size="sm"
            className="h-8 px-2 text-xs"
            onClick={onPlay}
            disabled={state.hops.length <= 1}
          >
            ▶▶ {state.isPlaying ? "Pause" : "Play"}
          </Button>
          <span className="text-[10px] text-foreground/40 px-2 tabular-nums">
            hop {state.hops[state.currentHopIndex]?.hop ?? 0}
            {" · "}
            {state.currentHopIndex + 1}/{state.hops.length}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-xs text-red-400/80 hover:text-red-400"
            onClick={onExit}
          >
            ✕ Exit
          </Button>
        </div>
      )}

      {tracing && (
        <p className="text-[11px] text-cyan-400/60 pointer-events-none animate-pulse">
          Tracing call graph…
        </p>
      )}
    </div>
  );
}
