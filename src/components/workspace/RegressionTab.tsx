"use client";

import { useId, useState } from "react";
import type { HealingDiff } from "@/lib/pipeline/types";
import { Badge, Button, EmptyState, PhaseNote } from "@/components/ui/primitives";

interface Props {
  canRun: boolean;
  busy: boolean;
  running: boolean;
  diffs: HealingDiff[];
  onRun: (note: string) => Promise<void>;
}

function DiffCard({ d }: { d: HealingDiff }) {
  const healed = d.verdict === "healed";
  return (
    <article className="overflow-hidden rounded-xl border border-slate-800" data-testid={`diff-${d.verdict}`}>
      <header className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-100">{d.element}</span>
          <span className="font-mono text-slate-500">{d.testCaseId}</span>
        </div>
        <div className="flex items-center gap-2">
          <Badge tone={healed ? "emerald" : "rose"}>{healed ? "🔧 Healed" : "🐞 Genuine bug"}</Badge>
          <Badge tone="slate">{Math.round(d.confidence * 100)}% match</Badge>
        </div>
      </header>
      <div className="grid font-mono text-[11.5px] sm:grid-cols-2">
        <div className="border-b border-slate-800 bg-rose-500/[0.07] px-3 py-2 sm:border-r sm:border-b-0">
          <div className="mb-1 font-sans text-[10px] font-semibold tracking-wider text-rose-300/80 uppercase">Baseline locator</div>
          <code className="break-all text-rose-200">− {d.oldLocator}</code>
        </div>
        <div className={healed ? "bg-emerald-500/[0.07] px-3 py-2" : "bg-slate-900/40 px-3 py-2"}>
          <div className="mb-1 font-sans text-[10px] font-semibold tracking-wider text-emerald-300/80 uppercase">{healed ? "Healed locator" : "No safe replacement"}</div>
          <code className={healed ? "break-all text-emerald-200" : "text-slate-500"}>{healed ? `+ ${d.newLocator}` : "—"}</code>
        </div>
      </div>
      <p className="border-t border-slate-800 px-3 py-2 text-xs text-slate-400">{d.reason}</p>
    </article>
  );
}

export function RegressionTab({ canRun, busy, running, diffs, onRun }: Props) {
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

  const healed = diffs.filter((d) => d.verdict === "healed");
  const bugs = diffs.filter((d) => d.verdict === "bug");

  return (
    <div className="space-y-5">
      <div className="space-y-2 rounded-xl border border-slate-800 p-4">
        <label htmlFor={noteId} className="block text-sm font-semibold text-slate-100">
          What changed on the website? <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <textarea
          id={noteId}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Checkout page redesigned, login button restyled…"
          className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          data-testid="regression-note"
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="danger" onClick={run} disabled={!canRun || busy} data-testid="run-regression">
            {running ? "Scanning…" : "🚨 Run Regression"}
          </Button>
          {!canRun && <span className="text-xs text-slate-500">Generate scripts first — they become the regression baseline.</span>}
        </div>
        {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}
      </div>

      {diffs.length === 0 ? (
        <EmptyState icon="🩺" title="No healing diffs yet">
          Medic diffs the live Accessibility Tree against the baseline, heals broken locators and separates them from real bugs.
        </EmptyState>
      ) : (
        <>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-emerald-300">Healed locators ({healed.length})</h3>
            {healed.map((d) => <DiffCard key={d.id} d={d} />)}
          </section>
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-rose-300">Genuine application bugs ({bugs.length})</h3>
            {bugs.length ? bugs.map((d) => <DiffCard key={d.id} d={d} />) : <p className="text-xs text-slate-500">None 🎉</p>}
          </section>
        </>
      )}
      <PhaseNote phase={3}>
        The real Self-Healer fixture, Accessibility-Tree baseline diffing and patch approval for <code>locators/registry.json</code> replace these mock diffs.
      </PhaseNote>
    </div>
  );
}
