"use client";

import clsx from "clsx";
import { useState } from "react";
import type { FailureCategory, SuiteSummary, TestResult } from "@/lib/pipeline/types";
import { Badge } from "@/components/ui/primitives";

export const CATEGORY_LABEL: Record<FailureCategory, { label: string; tone: "rose" | "amber" | "sky" | "violet" | "slate" }> = {
  "broken-locator": { label: "🔧 Broken locator", tone: "amber" },
  "application-bug": { label: "🐞 Application bug", tone: "rose" },
  auth: { label: "🔐 Auth / session", tone: "violet" },
  environment: { label: "🌐 Network / environment", tone: "sky" },
  "test-data": { label: "🧪 Test data", tone: "amber" },
  "test-script": { label: "📜 Test script", tone: "slate" },
  unknown: { label: "❓ Unclassified", tone: "slate" },
};

const STATUS_ICON: Record<TestResult["status"], string> = { passed: "✓", failed: "✗", timedOut: "⏱", skipped: "○", interrupted: "■" };

export function SummaryBar({ summary, execution, live }: { summary: SuiteSummary | null; execution: { total: number; phase: string } | null; live: TestResult[] }) {
  if (!summary && !execution) return null;
  if (!summary && execution) {
    const done = live.length;
    return (
      <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-xs text-sky-200" data-testid="suite-progress" aria-live="polite">
        Running{execution.phase !== "all" ? ` (${execution.phase} tests)` : ""}… {done}/{execution.total} finished · {live.filter((r) => r.status === "passed").length} passed ·{" "}
        {live.filter((r) => r.category).length} failed
      </div>
    );
  }
  const s = summary!;
  return (
    <div className="space-y-2 rounded-xl border border-slate-800 p-3" data-testid="suite-summary">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge tone={s.status === "passed" ? "emerald" : "rose"}>{s.status === "passed" ? "PASSED" : s.status.toUpperCase()}</Badge>
        <Badge tone="emerald">{s.passed} passed</Badge>
        <Badge tone={s.failed ? "rose" : "slate"}>{s.failed} failed</Badge>
        <Badge tone="slate">{s.skipped} skipped</Badge>
        {s.healed > 0 && <Badge tone="amber">{s.healed} healed at runtime</Badge>}
        {(Object.entries(s.byCategory) as [FailureCategory, number][]).map(([c, n]) => (
          <span key={c} data-testid="failure-category" data-category={c}>
            <Badge tone={CATEGORY_LABEL[c].tone}>
              {n} × {CATEGORY_LABEL[c].label}
            </Badge>
          </span>
        ))}
        <span className="font-mono text-slate-400">{(s.durationMs / 1000).toFixed(1)}s</span>
        <span className="text-slate-500">· {new Date(s.startedAt).toLocaleTimeString()}</span>
      </div>
      {s.message && <p className="text-xs text-amber-300">{s.message}</p>}
      {s.reports.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {s.reports.map((r) => (
            <a key={r.url} href={r.url} target="_blank" rel="noopener noreferrer" className="rounded-md border border-sky-500/40 px-2 py-1 text-sky-300 hover:bg-sky-500/10" data-testid="report-link">
              📊 Playwright HTML report{s.reports.length > 1 ? ` — ${r.label}` : ""} ↗
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function ResultsList({ results, testid = "results-list" }: { results: TestResult[]; testid?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!results.length) return null;
  const sorted = [...results].sort((a, b) => Number(Boolean(b.category)) - Number(Boolean(a.category)) || a.testCaseId.localeCompare(b.testCaseId));
  return (
    <ul className="space-y-1 rounded-xl border border-slate-800 p-2 text-xs" aria-label="Test results" data-testid={testid}>
      {sorted.map((r) => {
        const bad = Boolean(r.category);
        const expanded = open === r.testCaseId;
        return (
          <li key={r.testCaseId} className="rounded-md hover:bg-slate-900/60" data-testid="result-row" data-status={r.status} data-category={r.category ?? ""}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left"
              onClick={() => setOpen(expanded ? null : r.testCaseId)}
              aria-expanded={expanded}
              disabled={!r.error && !r.skipReason && !r.healed.length}
            >
              <span className="min-w-0 truncate">
                <span className={clsx(bad ? "text-rose-400" : r.status === "passed" ? "text-emerald-400" : "text-slate-500")}>{STATUS_ICON[r.status]}</span>{" "}
                <span className="font-mono text-slate-400">{r.testCaseId}</span> <span className="font-mono text-violet-300">{r.reqId}</span> <span className="text-slate-200">{r.title}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {r.healed.length > 0 && <Badge tone="amber">healed</Badge>}
                {r.category && <Badge tone={CATEGORY_LABEL[r.category].tone}>{CATEGORY_LABEL[r.category].label}</Badge>}
                <span className="font-mono text-slate-500">{(r.durationMs / 1000).toFixed(1)}s</span>
              </span>
            </button>
            {expanded && (
              <div className="space-y-1 px-2 pb-2">
                <div className="font-mono text-[11px] text-slate-500">{r.specFile}</div>
                {r.healed.map((h) => (
                  <div key={h} className="rounded bg-amber-500/10 px-2 py-1 font-mono text-[11px] text-amber-200">🔧 {h} — logged for approval in the Regression tab</div>
                ))}
                {r.skipReason && <div className="text-slate-400">Skipped: {r.skipReason}</div>}
                {r.error && <pre className="max-h-56 overflow-auto rounded bg-rose-500/[0.07] p-2 font-mono text-[11px] whitespace-pre-wrap text-rose-200" data-testid="result-error">{r.error}</pre>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
