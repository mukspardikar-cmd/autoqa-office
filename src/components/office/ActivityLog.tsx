"use client";

import clsx from "clsx";
import { useEffect, useRef } from "react";
import { AGENTS } from "@/lib/pipeline/agents";
import type { LogEntry } from "@/hooks/usePipeline";

const LEVEL = {
  info: "text-slate-300",
  success: "text-emerald-300",
  warn: "text-amber-300",
  error: "text-rose-300",
} as const;

function time(at: number) {
  return new Date(at).toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function ActivityLog({ logs }: { logs: LogEntry[] }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-slate-800 bg-slate-950/70">
      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
        <h2 className="text-xs font-semibold tracking-wider text-slate-400 uppercase">Agent activity · live SSE</h2>
        <span className="font-mono text-[10px] text-slate-600">{logs.length} events</span>
      </div>
      <ol ref={ref} className="min-h-24 flex-1 space-y-0.5 overflow-y-auto px-3 py-2 font-mono text-[11.5px]" data-testid="activity-log" aria-live="off">
        {logs.length === 0 && <li className="text-slate-600">Waiting for the first run…</li>}
        {logs.map((l) => {
          const a = AGENTS[l.agent];
          return (
            <li key={`${l.seq}`} className="flex gap-2">
              <span className="shrink-0 text-slate-600">{time(l.at)}</span>
              <span className="w-14 shrink-0 truncate font-semibold" style={{ color: a.color }}>{a.name}</span>
              <span className={clsx("min-w-0 break-words", LEVEL[l.level])}>{l.message}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
