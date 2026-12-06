"use client";

import clsx from "clsx";
import { useMemo, useState } from "react";
import type { ArtifactsInfo, GeneratedFile, SuiteSummary, TestResult } from "@/lib/pipeline/types";
import { Badge, Button, EmptyState } from "@/components/ui/primitives";
import { highlight } from "./highlight";
import { ResultsList, SummaryBar } from "./ResultsPanel";

interface Props {
  runId: string | null;
  artifacts: ArtifactsInfo | null;
  results: TestResult[];
  summary: SuiteSummary | null;
  execution: { total: number; phase: string } | null;
  busy: boolean;
  running: boolean;
  onRunSuite: () => Promise<void>;
}

const ORDER = ["pages", "tests", "locators", "fixtures", "test-data", "reporters", "."];

/** Group files into folders: pages/, tests/, locators/ … */
function tree(files: GeneratedFile[]) {
  const groups = new Map<string, GeneratedFile[]>();
  for (const f of files) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    groups.set(dir, [...(groups.get(dir) ?? []), f]);
  }
  return [...groups.entries()].sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
}

export function CodeTab({ runId, artifacts, results, summary, execution, busy, running, onRunSuite }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"code" | "trace">("code");

  const files = useMemo(() => artifacts?.files ?? [], [artifacts]);
  const firstSpec = files.find((f) => f.path.startsWith("tests/"))?.path;
  const current = files.find((f) => f.path === selected) ?? files.find((f) => f.path === firstSpec) ?? files[0];
  const highlighted = useMemo(() => (current ? highlight(current.content, current.language) : null), [current]);
  const resultBy = useMemo(() => new Map(results.map((r) => [r.testCaseId, r])), [results]);

  if (!artifacts) {
    return (
      <EmptyState icon="🧑‍💻" title="No scripts generated yet">
        Review the Test Case Sheet and press <strong>Approve &amp; Generate Scripts</strong>. Only the cases you approve are turned into Page Objects, specs and a locator registry.
      </EmptyState>
    );
  }

  const automated = artifacts.trace.filter((t) => t.automated).length;

  async function run() {
    setError(null);
    try {
      await onRunSuite();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function copy() {
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("Clipboard access was blocked by the browser.");
    }
  }

  return (
    <div className="@container space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
          <Badge tone="emerald">{files.length} files</Badge>
          <Badge tone="sky">
            {automated}/{artifacts.trace.length} automated
          </Badge>
          {artifacts.source === "ai" ? (
            <Badge tone="violet" className="max-w-[260px] truncate">
              Plans: AI · {artifacts.generatedBy}
            </Badge>
          ) : (
            <Badge tone="amber">Plans: DEMO FALLBACK (rule-based, not AI)</Badge>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="success" size="sm" onClick={run} disabled={busy} data-testid="run-suite">
            {running ? "Running…" : "▶ Run Suite"}
          </Button>
          <a
            href={runId ? `/api/runs/${runId}/zip` : undefined}
            download
            className="inline-flex items-center rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            data-testid="download-zip"
          >
            ⬇ ZIP
          </a>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-rose-400">
          {error}
        </p>
      )}

      <SummaryBar summary={summary} execution={execution} live={results} />

      <div role="tablist" aria-label="Code view" className="flex gap-1 text-xs">
        {(["code", "trace"] as const).map((v) => (
          <button
            key={v}
            role="tab"
            type="button"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={clsx("rounded-md px-2.5 py-1", view === v ? "bg-slate-800 text-slate-100" : "text-slate-400 hover:text-slate-200")}
            data-testid={`view-${v}`}
          >
            {v === "code" ? "Files" : "Requirement traceability"}
          </button>
        ))}
      </div>

      {view === "code" ? (
        <div className="grid overflow-hidden rounded-xl border border-slate-800 @lg:grid-cols-[210px_1fr]">
          <nav aria-label="Generated files" className="max-h-[460px] overflow-auto border-b border-slate-800 bg-slate-900/70 p-2 text-xs @lg:border-r @lg:border-b-0">
            {tree(files).map(([dir, list]) => (
              <div key={dir} className="mb-2">
                <div className="px-2 py-1 font-semibold text-slate-500">📁 {dir === "." ? "project root" : `${dir}/`}</div>
                {list.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelected(f.path)}
                    aria-current={current?.path === f.path}
                    title={f.path}
                    className={clsx(
                      "block w-full truncate rounded-md px-2 py-1 pl-5 text-left font-mono transition",
                      current?.path === f.path ? "bg-sky-500/15 text-sky-200" : "text-slate-300 hover:bg-slate-800",
                    )}
                    data-testid="file-tree-item"
                  >
                    {f.path.split("/").pop()}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="min-w-0 bg-[#0a0f1c]">
            <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-xs">
              <span className="truncate font-mono text-slate-400">{current?.path}</span>
              <Button variant="ghost" size="sm" onClick={copy}>
                {copied ? "Copied ✓" : "Copy"}
              </Button>
            </div>
            <pre className="max-h-[420px] overflow-auto p-3 font-mono text-[12px] leading-relaxed text-slate-200" data-testid="code-view">
              <code>{highlighted}</code>
            </pre>
          </div>
        </div>
      ) : (
        <div className="overflow-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs" data-testid="trace-table">
            <thead className="bg-slate-900 text-slate-400">
              <tr>
                <th className="px-2 py-1.5">Requirement</th>
                <th className="px-2 py-1.5">Test case</th>
                <th className="px-2 py-1.5">Spec</th>
                <th className="px-2 py-1.5">Last result</th>
              </tr>
            </thead>
            <tbody>
              {artifacts.trace.map((t) => {
                const r = resultBy.get(t.testCaseId);
                return (
                  <tr key={t.testCaseId} className="border-t border-slate-800 align-top">
                    <td className="px-2 py-1.5 font-mono text-violet-300">{t.reqId}</td>
                    <td className="px-2 py-1.5">
                      <span className="font-mono text-slate-400">{t.testCaseId}</span> <span className="text-slate-200">{t.title}</span>
                      {!t.automated && <div className="text-amber-300">test.fixme — {t.reason}</div>}
                    </td>
                    <td className="px-2 py-1.5 font-mono text-slate-400">{t.specFile}</td>
                    <td className="px-2 py-1.5">{r ? <span className={r.category ? "text-rose-300" : r.status === "passed" ? "text-emerald-300" : "text-slate-400"}>{r.category ?? r.status}</span> : <span className="text-slate-600">not run</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ResultsList results={results} />
    </div>
  );
}
