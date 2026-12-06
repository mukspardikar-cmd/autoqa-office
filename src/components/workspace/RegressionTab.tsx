"use client";

import { useId, useState } from "react";
import type { HealingProposal, RegressionReport, SuiteSummary, TestResult } from "@/lib/pipeline/types";
import { Badge, Button, EmptyState } from "@/components/ui/primitives";
import { CATEGORY_LABEL, ResultsList, SummaryBar } from "./ResultsPanel";

interface Props {
  canRun: boolean;
  busy: boolean;
  running: boolean;
  report: RegressionReport | null;
  proposals: HealingProposal[];
  results: TestResult[];
  summary: SuiteSummary | null;
  execution: { total: number; phase: string } | null;
  onRun: (note: string) => Promise<void>;
  onDecide: (id: string, decision: "approve" | "reject") => Promise<void>;
}

const DECISION: Record<HealingProposal["decision"], { label: string; tone: "emerald" | "amber" | "rose" }> = {
  healed: { label: "Retried automatically (confident)", tone: "emerald" },
  proposed: { label: "Proposal only — not retried", tone: "amber" },
  unhealed: { label: "No safe replacement", tone: "rose" },
};

function ProposalCard({ p, busy, onDecide }: { p: HealingProposal; busy: boolean; onDecide: Props["onDecide"] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function decide(d: "approve" | "reject") {
    setError(null);
    setPending(true);
    try {
      await onDecide(p.id, d);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  }
  const has = Boolean(p.newLocator);
  return (
    <article className="overflow-hidden rounded-xl border border-slate-800" data-testid="proposal" data-status={p.status} data-decision={p.decision}>
      <header className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-slate-500">{p.id}</span>
          <span className="truncate font-semibold text-slate-100">{p.key}</span>
          <span className="font-mono text-slate-500">{p.page}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={DECISION[p.decision].tone}>{DECISION[p.decision].label}</Badge>
          <Badge tone="slate">{Math.round(p.confidence * 100)}% match</Badge>
          <Badge tone="slate">{p.source === "runtime" ? "seen at runtime" : "regression scan"}</Badge>
        </div>
      </header>
      <div className="grid font-mono text-[11.5px] sm:grid-cols-2">
        <div className="border-b border-slate-800 bg-rose-500/[0.07] px-3 py-2 sm:border-r sm:border-b-0">
          <div className="mb-1 font-sans text-[10px] font-semibold tracking-wider text-rose-300/80 uppercase">Registry locator</div>
          <code className="break-all text-rose-200">− {p.oldLocator}</code>
        </div>
        <div className={has ? "bg-emerald-500/[0.07] px-3 py-2" : "bg-slate-900/40 px-3 py-2"}>
          <div className="mb-1 font-sans text-[10px] font-semibold tracking-wider text-emerald-300/80 uppercase">{has ? "Proposed locator" : "No safe replacement"}</div>
          <code className={has ? "break-all text-emerald-200" : "text-slate-500"}>{has ? `+ ${p.newLocator}` : "—"}</code>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 text-xs">
        <p className="min-w-0 text-slate-400">
          {p.reason}
          {p.testCaseIds.length > 0 && <span className="text-slate-500"> · used by {p.testCaseIds.join(", ")}</span>}
        </p>
        {p.status === "pending" ? (
          <div className="flex gap-2">
            <Button size="sm" variant="success" disabled={busy || pending} onClick={() => decide("approve")} data-testid="approve-patch">
              Approve patch
            </Button>
            <Button size="sm" variant="secondary" disabled={busy || pending} onClick={() => decide("reject")} data-testid="reject-patch">
              Reject
            </Button>
          </div>
        ) : (
          <Badge tone={p.status === "approved" ? "emerald" : p.status === "rejected" ? "slate" : "rose"}>{p.status === "n/a" ? "nothing to approve" : p.status}</Badge>
        )}
      </div>
      {error && (
        <p role="alert" className="px-3 pb-2 text-xs text-rose-400">
          {error}
        </p>
      )}
    </article>
  );
}

export function RegressionTab({ canRun, busy, running, report, proposals, results, summary, execution, onRun, onDecide }: Props) {
  const noteId = useId();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setError(null);
    try {
      await onRun(note);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const failed = results.filter((r) => r.category);
  const genuine = failed.filter((r) => r.category !== "broken-locator");
  const actionable = proposals.filter((p) => p.newLocator);
  const unhealable = proposals.filter((p) => !p.newLocator);

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-xl border border-slate-800 p-4">
        <label htmlFor={noteId} className="block text-sm font-semibold text-slate-100">
          What changed on the website? <span className="font-normal text-slate-500">(optional — used to prioritise tests)</span>
        </label>
        <textarea
          id={noteId}
          rows={3}
          value={note}
          maxLength={2000}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Checkout page redesigned, login button restyled…"
          className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          data-testid="regression-note"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="danger" onClick={run} disabled={!canRun || busy} data-testid="run-regression">
            {running ? "Scanning…" : "🚨 Run Regression"}
          </Button>
          {!canRun && <span className="text-xs text-slate-500">Generate scripts first — the explored UI and registry become the regression baseline.</span>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-400">
            {error}
          </p>
        )}
      </div>

      {!report && !proposals.length && !results.length ? (
        <EmptyState icon="🩺" title="No regression run yet">
          Medic re-reads the live pages, compares them with the saved semantic baseline, runs impacted tests first and proposes locator patches for your approval — it never changes the registry on its own.
        </EmptyState>
      ) : (
        <>
          {report && (
            <section className="space-y-2" data-testid="regression-report">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="sky">{report.pagesScanned} page(s) scanned</Badge>
                <Badge tone={report.changes.length ? "amber" : "emerald"}>{report.changes.length} change(s)</Badge>
                <Badge tone={report.brokenLocators.length ? "rose" : "emerald"}>{report.brokenLocators.length} broken locator(s)</Badge>
                <Badge tone="violet">{report.impacted.length} impacted test(s)</Badge>
              </div>
              {report.pageErrors.map((e) => (
                <p key={e} className="text-xs text-rose-300">
                  ⚠ {e}
                </p>
              ))}
              {report.changes.length > 0 && (
                <details open className="rounded-xl border border-slate-800 p-2 text-xs" data-testid="changes">
                  <summary className="cursor-pointer font-semibold text-slate-200">Changed elements</summary>
                  <ul className="mt-2 space-y-1">
                    {report.changes.map((c, i) => (
                      <li key={i} className="flex gap-2">
                        <Badge tone={c.kind === "removed" ? "rose" : c.kind === "added" ? "emerald" : "amber"}>{c.kind}</Badge>
                        <span className="font-mono text-slate-500">{c.page}</span>
                        <span className="text-slate-300">{c.description}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {report.impacted.length > 0 && (
                <details open className="rounded-xl border border-slate-800 p-2 text-xs" data-testid="impacted">
                  <summary className="cursor-pointer font-semibold text-slate-200">Impacted test cases (run first)</summary>
                  <ul className="mt-2 space-y-1">
                    {report.impacted.map((t) => (
                      <li key={t.testCaseId}>
                        <span className="font-mono text-slate-400">{t.testCaseId}</span> <span className="font-mono text-violet-300">{t.reqId}</span> <span className="text-slate-200">{t.title}</span>
                        <span className="text-slate-500"> — {t.reasons.join("; ")}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          <SummaryBar summary={summary} execution={execution} live={results} />

          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-amber-300">Locator patches awaiting review ({actionable.filter((p) => p.status === "pending").length})</h3>
            <p className="text-xs text-slate-500">Approving writes the new primary locator to locators/registry.json (old one kept as fallback, change recorded in history). Nothing is applied without your decision.</p>
            {actionable.length ? actionable.map((p) => <ProposalCard key={p.id} p={p} busy={busy} onDecide={onDecide} />) : <p className="text-xs text-slate-500">No proposals.</p>}
          </section>

          {unhealable.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-semibold text-rose-300">Broken locators without a safe match ({unhealable.length})</h3>
              {unhealable.map((p) => (
                <ProposalCard key={p.id} p={p} busy={busy} onDecide={onDecide} />
              ))}
            </section>
          )}

          <section className="space-y-2" data-testid="failures">
            <h3 className="text-sm font-semibold text-rose-300">
              Failed tests ({failed.length}) <span className="font-normal text-slate-500">— {genuine.length} not caused by a locator</span>
            </h3>
            {failed.length ? (
              <ul className="space-y-1 text-xs">
                {failed.map((r) => (
                  <li key={r.testCaseId} className="flex flex-wrap items-center gap-2" data-testid="failure-row" data-category={r.category!}>
                    <Badge tone={CATEGORY_LABEL[r.category!].tone}>{CATEGORY_LABEL[r.category!].label}</Badge>
                    <span className="font-mono text-slate-400">{r.testCaseId}</span>
                    <span className="text-slate-200">{r.title}</span>
                    <span className="text-slate-500">{(r.error ?? "").split("\n")[0].slice(0, 160)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-slate-500">{results.length ? "None 🎉" : "Run regression to see results."}</p>
            )}
          </section>

          <ResultsList results={results} testid="regression-results" />
        </>
      )}
    </div>
  );
}
