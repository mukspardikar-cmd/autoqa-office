"use client";

import clsx from "clsx";
import { useMemo, useState } from "react";
import type { GeneratedFile, TestResult } from "@/lib/pipeline/types";
import { Badge, Button, EmptyState, PhaseNote } from "@/components/ui/primitives";
import { highlight } from "./highlight";

interface Props {
  files: GeneratedFile[];
  results: TestResult[];
  busy: boolean;
  running: boolean;
  onRunSuite: () => Promise<void>;
}

/** Group files into folders: pages/, tests/, locators/ */
function tree(files: GeneratedFile[]) {
  const groups = new Map<string, GeneratedFile[]>();
  for (const f of files) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    groups.set(dir, [...(groups.get(dir) ?? []), f]);
  }
  return [...groups.entries()];
}

export function CodeTab({ files, results, busy, running, onRunSuite }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const current = files.find((f) => f.path === selected) ?? files[0];
  const highlighted = useMemo(() => (current ? highlight(current.content, current.language) : null), [current]);

  if (!files.length) {
    return (
      <EmptyState icon="🧑‍💻" title="No scripts generated yet">
        Approve the Test Case Sheet and Dev will sprint to the Playwright desk to write the Page Objects, specs and locator registry.
      </EmptyState>
    );
  }

  const passed = results.filter((r) => r.status === "passed").length;
  const failed = results.filter((r) => r.status === "failed").length;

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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-slate-300">
          <Badge tone="emerald">{files.length} files</Badge>
          {results.length > 0 && (
            <span data-testid="suite-summary">
              <Badge tone={failed ? "rose" : "emerald"}>
                {passed} passed · {failed} failed
              </Badge>
            </span>
          )}
        </div>
        <div className="flex gap-2">
          <Button variant="success" size="sm" onClick={run} disabled={busy} data-testid="run-suite">
            {running ? "Running…" : "▶ Run Suite"}
          </Button>
          <Button variant="secondary" size="sm" disabled title="ZIP download of the generated project arrives in Phase 3">
            ⬇ ZIP
          </Button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-400">{error}</p>}

      <div className="grid overflow-hidden rounded-xl border border-slate-800 md:grid-cols-[200px_1fr]">
        <nav aria-label="Generated files" className="border-b border-slate-800 bg-slate-900/70 p-2 text-xs md:border-r md:border-b-0">
          {tree(files).map(([dir, list]) => (
            <div key={dir} className="mb-2">
              <div className="px-2 py-1 font-semibold text-slate-500">📁 {dir}/</div>
              {list.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setSelected(f.path)}
                  aria-current={current?.path === f.path}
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
            <span className="font-mono text-slate-400">{current?.path}</span>
            <Button variant="ghost" size="sm" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</Button>
          </div>
          <pre className="max-h-[420px] overflow-auto p-3 font-mono text-[12px] leading-relaxed text-slate-200" data-testid="code-view">
            <code>{highlighted}</code>
          </pre>
        </div>
      </div>

      {results.length > 0 && (
        <ul className="max-h-48 space-y-1 overflow-auto rounded-xl border border-slate-800 p-2 text-xs" aria-label="Test results">
          {results.map((r) => (
            <li key={r.testCaseId} className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-slate-900">
              <span className="truncate">
                <span className={r.status === "passed" ? "text-emerald-400" : "text-rose-400"}>{r.status === "passed" ? "✓" : "✗"}</span>{" "}
                <span className="font-mono text-slate-400">{r.testCaseId}</span> <span className="text-slate-200">{r.title}</span>
              </span>
              <span className="shrink-0 font-mono text-slate-500">{(r.durationMs / 1000).toFixed(1)}s</span>
            </li>
          ))}
        </ul>
      )}
      <PhaseNote phase={3}>
        Real POM/spec generation, live Playwright execution with the HTML report, and ZIP download replace this mock preview.
      </PhaseNote>
    </div>
  );
}
