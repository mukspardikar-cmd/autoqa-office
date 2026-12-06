"use client";

import clsx from "clsx";
import { motion } from "framer-motion";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { PipelineApi } from "@/hooks/usePipeline";
import { CodeTab } from "./CodeTab";
import { RegressionTab } from "./RegressionTab";
import { SetupTab } from "./SetupTab";
import { TestCasesTab } from "./TestCasesTab";

export type TabId = "setup" | "testcases" | "code" | "regression";

const TABS: { id: TabId; label: string; short: string }[] = [
  { id: "setup", label: "1. Setup", short: "FRD + URL" },
  { id: "testcases", label: "2. Test Cases", short: "Review & Export" },
  { id: "code", label: "3. Generated Code", short: "POM · Run Suite" },
  { id: "regression", label: "4. Regression", short: "Diff · Healing" },
];

const BUSY_STAGES = new Set(["intake", "analyzing", "exploring", "generating", "scripting", "executing", "regression", "healing"]);

/** Which tab the pipeline wants to show the user right now. */
function autoTab(api: PipelineApi): { key: string; tab: TabId } | null {
  const { state } = api;
  if (state.regression) return { key: `reg-${state.regression.scannedAt}`, tab: "regression" };
  if (state.summary?.kind === "suite") return { key: `suite-${state.summary.startedAt}`, tab: "code" };
  if (state.artifacts) return { key: `files-${state.artifacts.generatedAt}`, tab: "code" };
  if (state.awaitingApproval) return { key: "review", tab: "testcases" };
  return null;
}

export function WorkspacePanel({ api, onUrlChange, targetUrl }: { api: PipelineApi; onUrlChange: (url: string) => void; targetUrl: string }) {
  const { state } = api;
  const [tab, setTab] = useState<TabId>("setup");

  // Follow the pipeline: switch tab once when a new deliverable lands
  // (React's "adjust state while rendering" pattern — no effect needed).
  const auto = autoTab(api);
  const [lastAutoKey, setLastAutoKey] = useState<string | null>(null);
  if (auto && auto.key !== lastAutoKey) {
    setLastAutoKey(auto.key);
    setTab(auto.tab);
  }
  if (!state.runId && lastAutoKey !== null) {
    setLastAutoKey(null);
    setTab("setup");
  }

  // start each tab at the top
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  const [bannerSlot, setBannerSlot] = useState<HTMLDivElement | null>(null);

  const busy = BUSY_STAGES.has(state.stage);
  const counts: Partial<Record<TabId, number>> = {
    testcases: state.testCases.length,
    code: state.artifacts?.files.length ?? 0,
    regression: state.healing.filter((p) => p.status === "pending").length,
  };

  function onKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab);
    if (e.key === "ArrowRight") setTab(TABS[(i + 1) % TABS.length].id);
    if (e.key === "ArrowLeft") setTab(TABS[(i - 1 + TABS.length) % TABS.length].id);
  }

  return (
    <section aria-label="Workspace and artifacts" className="flex min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-900/50">
      <div role="tablist" aria-label="Workspace tabs" onKeyDown={onKey} className="flex gap-1 overflow-x-auto border-b border-slate-800 px-2 pt-2">
        {TABS.map((t) => {
          const selected = t.id === tab;
          const count = counts[t.id];
          const attention = t.id === "testcases" && state.awaitingApproval;
          return (
            <button
              key={t.id}
              id={`tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setTab(t.id)}
              data-testid={`tab-${t.id}`}
              className={clsx(
                "relative shrink-0 rounded-t-lg px-3 py-2 text-left transition",
                selected ? "text-white" : "text-slate-400 hover:text-slate-200",
              )}
            >
              <span className="block text-sm font-semibold">
                {t.label}
                {count ? <span className="ml-1.5 rounded-full bg-slate-700 px-1.5 text-[10px] text-slate-200">{count}</span> : null}
                {attention && <span className="ml-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-amber-400" aria-label="needs review" />}
              </span>
              <span className="block text-[11px] text-slate-500">{t.short}</span>
              {selected && <motion.span layoutId="tab-underline" className="absolute inset-x-2 -bottom-px h-0.5 rounded bg-sky-400" />}
            </button>
          );
        })}
      </div>

      {state.stage === "error" && state.error && (
        <div role="alert" className="mx-4 mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 sm:mx-5" data-testid="pipeline-error">
          <div className="font-semibold">The pipeline stopped</div>
          <div className="text-rose-200/90">{state.error}</div>
          <div className="mt-1 text-xs text-rose-300/70">Fix the input in Setup and start a new run.</div>
        </div>
      )}
      {/* Fixed (non-scrolling) slot for the Test Cases review banner — it can never cover the list. */}
      <div ref={setBannerSlot} hidden={tab !== "testcases"} className="border-b border-slate-800 px-4 py-3 shadow-[0_6px_12px_-8px_rgba(0,0,0,0.6)] empty:hidden sm:px-5" data-testid="banner-slot" />
      <div ref={panelRef} id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
        {/* Setup stays mounted so the form keeps its values when switching tabs */}
        <div hidden={tab !== "setup"}>
          <SetupTab
            disabled={busy || state.stage === "review"}
            hasRun={Boolean(state.runId)}
            onStart={api.start}
            onReset={api.reset}
            onUrlChange={onUrlChange}
          />
        </div>
        {/* Kept mounted so reviewer edits survive tab switches */}
        <div hidden={tab !== "testcases"}>
          <TestCasesTab
            key={state.runId ?? "none"}
            requirements={state.requirements}
            requirementsSource={state.requirementsSource}
            requirementsBy={state.requirementsBy}
            mapping={state.mapping}
            mappingSource={state.mappingSource}
            mappingBy={state.mappingBy}
            exploration={state.exploration}
            testCases={state.testCases}
            testCasesSource={state.testCasesSource}
            testCasesBy={state.testCasesBy}
            awaitingApproval={state.awaitingApproval && state.stage === "review"}
            reachedReview={state.awaitingApproval}
            targetUrl={targetUrl}
            onApprove={api.approve}
            onExport={api.exportCases}
            bannerSlot={bannerSlot}
          />
        </div>
        {tab === "code" && (
          <CodeTab
            runId={state.runId}
            artifacts={state.artifacts}
            results={state.results}
            summary={state.summary?.kind === "suite" ? state.summary : null}
            execution={state.execution?.kind === "suite" ? state.execution : null}
            busy={busy}
            running={state.stage === "executing"}
            onRunSuite={api.runSuite}
          />
        )}
        {tab === "regression" && (
          <RegressionTab
            canRun={Boolean(state.artifacts)}
            busy={busy}
            running={state.stage === "regression" || state.stage === "healing"}
            report={state.regression}
            proposals={state.healing}
            results={state.summary?.kind === "regression" || state.execution?.kind === "regression" ? state.results : []}
            summary={state.summary?.kind === "regression" ? state.summary : null}
            execution={state.execution?.kind === "regression" ? state.execution : null}
            onRun={api.runRegression}
            onDecide={api.decideProposal}
          />
        )}
      </div>
    </section>
  );
}
