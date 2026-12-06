"use client";

import { MotionConfig } from "framer-motion";
import { useState } from "react";
import { usePipeline } from "@/hooks/usePipeline";
import { STAGE_LABEL } from "@/lib/pipeline/agents";
import { ActivityLog } from "./office/ActivityLog";
import { OfficeFloor } from "./office/OfficeFloor";
import { StageStepper } from "./StageStepper";
import { Badge } from "./ui/primitives";
import { WorkspacePanel } from "./workspace/WorkspacePanel";

const CONNECTION = {
  idle: { tone: "slate", label: "Idle" },
  connecting: { tone: "amber", label: "Connecting…" },
  open: { tone: "emerald", label: "SSE live" },
  reconnecting: { tone: "amber", label: "Reconnecting…" },
  closed: { tone: "rose", label: "Disconnected" },
} as const;

const PROVIDER_NAME: Record<string, string> = { gemini: "Gemini", openai: "OpenAI", anthropic: "Anthropic" };

export function Dashboard() {
  const api = usePipeline();
  const { state } = api;
  const [targetUrl, setTargetUrl] = useState("");
  const conn = CONNECTION[state.connection];

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#070b14]/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-sky-400 to-emerald-400 text-lg shadow-lg shadow-sky-900/50" aria-hidden>
              🤖
            </div>
            <div>
              <h1 className="text-base leading-tight font-bold tracking-tight text-white">AutoQA Office</h1>
              <p className="text-[11px] text-slate-400">AI self-scripting test automation</p>
            </div>
          </div>
          <div className="order-3 w-full lg:order-none lg:w-auto lg:flex-1">
            <StageStepper stage={state.stage} hasScripts={Boolean(state.artifacts)} hasHealing={Boolean(state.regression)} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            {state.aiStatus ? (
              state.aiStatus.mode === "ai" ? (
                <span data-testid="ai-badge">
                  <Badge tone="emerald">
                    AI · {PROVIDER_NAME[state.aiStatus.provider] ?? state.aiStatus.provider} {state.aiStatus.model}
                    {state.aiStatus.viaFallbackModel ? " (fallback model)" : ""}
                  </Badge>
                </span>
              ) : (
                <span title={state.aiStatus.reason ?? undefined} data-testid="fallback-badge">
                  <Badge tone="amber">Demo fallback · not AI</Badge>
                </span>
              )
            ) : (
              <Badge tone="violet">Phase 2 · real agents</Badge>
            )}
            <Badge tone={conn.tone}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
              {conn.label}
            </Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-[1680px] flex-1 gap-5 px-4 py-5 sm:px-6 lg:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold text-slate-300">
              The Office <span className="text-slate-500">· {STAGE_LABEL[state.stage]}</span>
            </h2>
            {state.runId && <span className="font-mono text-[10px] text-slate-600">run {state.runId.slice(0, 8)}</span>}
          </div>
          <OfficeFloor state={state} targetUrl={state.browser?.url ?? targetUrl} />
          <div className="flex h-72 min-h-0 flex-col">
            <ActivityLog logs={state.logs} />
          </div>
        </div>
        <div className="flex min-w-0 flex-col lg:sticky lg:top-[84px] lg:h-[calc(100dvh-104px)]">
          <WorkspacePanel api={api} onUrlChange={setTargetUrl} targetUrl={targetUrl} />
        </div>
      </main>
    </div>
    </MotionConfig>
  );
}
