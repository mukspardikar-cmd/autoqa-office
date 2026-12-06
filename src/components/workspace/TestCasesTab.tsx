"use client";

import clsx from "clsx";
import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  PRIORITIES,
  TEST_CASE_TYPES,
  type ContentSource,
  type ExplorationSummary,
  type Priority,
  type Requirement,
  type RequirementMapping,
  type TestCase,
  type TestCaseType,
} from "@/lib/pipeline/types";
import { Badge, Button, EmptyState } from "@/components/ui/primitives";

interface Props {
  requirements: Requirement[];
  requirementsSource: ContentSource | null;
  requirementsBy: string | null;
  mapping: RequirementMapping[];
  mappingSource: ContentSource | null;
  mappingBy: string | null;
  exploration: ExplorationSummary | null;
  testCases: TestCase[];
  testCasesSource: ContentSource | null;
  testCasesBy: string | null;
  awaitingApproval: boolean;
  reachedReview: boolean;
  targetUrl: string;
  onApprove: (cases: TestCase[]) => Promise<void>;
  onExport: (format: "xlsx" | "csv", cases: TestCase[], targetUrl?: string) => Promise<void>;
  /** Fixed, non-scrolling container for the review banner (rendered via a portal). */
  bannerSlot?: HTMLElement | null;
}

type Row = TestCase & { included: boolean; edited: boolean };

const TYPE_TONE: Record<TestCaseType, "emerald" | "rose" | "amber" | "sky" | "violet" | "slate"> = {
  positive: "emerald",
  negative: "rose",
  boundary: "amber",
  validation: "violet",
  navigation: "sky",
  workflow: "slate",
};

const STATUS_TONE = { mapped: "emerald", partial: "amber", unmapped: "rose" } as const;

/** Never labels fallback output as AI; AI output names the provider/model that produced it. */
export function sourceLabel(src: ContentSource | null, by: string | null = null): { text: string; tone: "emerald" | "amber" | "slate" } {
  if (src === "ai") return { text: by ? `AI · ${by}` : "AI-generated", tone: "emerald" };
  if (src === "fallback") return { text: "Demo fallback · not AI", tone: "amber" };
  return { text: "Manual", tone: "slate" };
}

/** Problems that block approval for one row. */
export function rowProblems(r: Pick<TestCase, "title" | "steps" | "expected" | "reqId">): string[] {
  const p: string[] = [];
  if (r.title.trim().length < 3) p.push("title");
  if (!r.steps.some((s) => s.trim())) p.push("steps");
  if (!r.expected.trim()) p.push("expected result");
  if (!/^REQ-\d+$/.test(r.reqId)) p.push("requirement");
  return p;
}

function nextId(rows: Row[]): string {
  const max = rows.reduce((m, r) => Math.max(m, parseInt(r.id.replace(/\D/g, ""), 10) || 0), 0);
  return `TC-${String(max + 1).padStart(3, "0")}`;
}

const toRows = (cases: TestCase[]): Row[] => cases.map((c) => ({ ...c, included: true, edited: false }));
const stripRow = (r: Row): TestCase => {
  const c: Partial<Row> = { ...r };
  delete c.included;
  delete c.edited;
  return c as TestCase;
};

export function TestCasesTab(props: Props) {
  const { requirements, testCases, awaitingApproval } = props;

  // Editable copy of the generated cases (re-initialised when a new set arrives).
  const [source, setSource] = useState(testCases);
  const [rows, setRows] = useState<Row[]>(() => toRows(testCases));
  if (source !== testCases) {
    setSource(testCases);
    setRows(toRows(testCases));
  }

  const [query, setQuery] = useState("");
  const [fReq, setFReq] = useState("");
  const [fPri, setFPri] = useState("");
  const [fType, setFType] = useState("");
  const [busy, setBusy] = useState<null | "approve" | "xlsx" | "csv">(null);
  // Synchronous guard: a second click before React re-renders the disabled button is ignored,
  // and the first click is never lost to a pending state update.
  const approving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [showInvalid, setShowInvalid] = useState(false);

  const editable = awaitingApproval;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (!fReq || r.reqId === fReq) &&
        (!fPri || r.priority === fPri) &&
        (!fType || r.type === fType) &&
        (!q || [r.id, r.title, r.expected, r.preconditions, ...r.steps].some((t) => t.toLowerCase().includes(q))),
    );
  }, [rows, query, fReq, fPri, fType]);

  const included = rows.filter((r) => r.included);
  const invalid = included.filter((r) => rowProblems(r).length > 0);

  if (!props.reachedReview && rows.length === 0) {
    return (
      <EmptyState icon="🗂️" title="No test cases yet">
        Start a run from <strong>Setup</strong>. Quinn (QA Lead) will slide the Test Case Sheet here for your review.
      </EmptyState>
    );
  }

  const update = (id: string, patch: Partial<TestCase>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch, edited: true } : r)));
  const toggle = (id: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, included: !r.included } : r)));
  const remove = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id));
  const setAllFiltered = (value: boolean) => {
    const ids = new Set(filtered.map((r) => r.id));
    setRows((rs) => rs.map((r) => (ids.has(r.id) ? { ...r, included: value } : r)));
  };
  const add = () => {
    const reqId = fReq || requirements[0]?.id || "REQ-01";
    setRows((rs) => [
      {
        id: nextId(rs),
        reqId,
        title: "",
        type: "positive",
        priority: "P2",
        preconditions: "",
        steps: [""],
        expected: "",
        actualResult: "",
        status: "Not Run",
        elementRefs: [],
        source: "manual",
        included: true,
        edited: true,
      },
      ...rs,
    ]);
    setQuery("");
    setFPri("");
    setFType("");
  };

  async function approve() {
    if (approving.current) return;
    setError(null);
    if (invalid.length) {
      setShowInvalid(true);
      setError(`${invalid.length} selected case(s) are incomplete: ${invalid.slice(0, 4).map((r) => `${r.id} (${rowProblems(r).join(", ")})`).join("; ")}`);
      return;
    }
    approving.current = true;
    setBusy("approve");
    try {
      await props.onApprove(included.map(stripRow));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      approving.current = false;
      setBusy(null);
    }
  }

  async function exportAs(format: "xlsx" | "csv") {
    setError(null);
    const list = included.filter((r) => rowProblems(r).length === 0);
    if (!list.length) {
      setError("Select at least one complete test case to export.");
      return;
    }
    setBusy(format);
    try {
      await props.onExport(format, list.map(stripRow), props.targetUrl || undefined);
      if (list.length < included.length) setError(`Exported ${list.length} case(s); ${included.length - list.length} incomplete case(s) were skipped.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const casesSrc = sourceLabel(props.testCasesSource, props.testCasesBy);

  // The review banner and approval errors live in a fixed slot above the scrolling list
  // (provided by WorkspacePanel), so they never cover test case content.
  const banner = (awaitingApproval || error) && (
    <div className="space-y-2">
      {awaitingApproval && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-[#2a2410] px-4 py-3" data-testid="review-banner">
          <div className="text-sm">
            <div className="font-semibold text-amber-200">☕ Human review required</div>
            <div className="text-amber-200/80">Edit, add or remove cases, untick what you don&apos;t want automated, then approve.</div>
          </div>
          <Button variant="success" onClick={approve} disabled={busy !== null || included.length === 0} data-testid="approve-generate">
            {busy === "approve" ? "Approving…" : `Approve & Generate Scripts (${included.length})`}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg bg-rose-500/10 px-3 py-2 text-sm text-rose-300" data-testid="grid-error">
          {error}
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Render the banner in exactly one place: never inline first and then moved into the slot
          (that remount could swallow the first click on "Approve & Generate Scripts"). */}
      {banner && (props.bannerSlot === undefined ? banner : props.bannerSlot ? createPortal(banner, props.bannerSlot) : null)}

      <CoverageReport {...props} />

      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Test case filters and actions">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search test cases…"
          aria-label="Search test cases"
          className="min-w-40 flex-1 rounded-lg border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          data-testid="tc-search"
        />
        <Select label="Requirement" value={fReq} onChange={setFReq} options={requirements.map((r) => r.id)} testId="filter-req" />
        <Select label="Priority" value={fPri} onChange={setFPri} options={[...PRIORITIES]} testId="filter-priority" />
        <Select label="Type" value={fType} onChange={setFType} options={[...TEST_CASE_TYPES]} testId="filter-type" />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span data-testid="tc-counts">
            {included.length} of {rows.length} selected · showing {filtered.length}
          </span>
          <span data-testid="cases-source"><Badge tone={casesSrc.tone}>{casesSrc.text}</Badge></span>
          {editable && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setAllFiltered(true)}>Select shown</Button>
              <Button variant="ghost" size="sm" onClick={() => setAllFiltered(false)}>Clear shown</Button>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {editable && (
            <Button variant="secondary" size="sm" onClick={add} data-testid="add-case">
              ＋ Add test case
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={() => exportAs("csv")} disabled={busy !== null || included.length === 0} data-testid="export-csv">
            {busy === "csv" ? "Exporting…" : "⬇ CSV"}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => exportAs("xlsx")} disabled={busy !== null || included.length === 0} data-testid="export-xlsx">
            {busy === "xlsx" ? "Exporting…" : "⬇ Excel (.xlsx)"}
          </Button>
        </div>
      </div>

      {rows.length === 0 ? (
        <EmptyState icon="🔍" title="No traceable test cases were generated">
          No requirement could be matched to observed UI. Add cases manually with <strong>＋ Add test case</strong>, or check the target URL / login.
        </EmptyState>
      ) : (
        <div className="space-y-3" role="list" aria-label="Test cases" data-testid="testcase-table">
          {filtered.map((r) => (
            <CaseCard
              key={r.id}
              row={r}
              editable={editable}
              requirements={requirements}
              highlightInvalid={showInvalid}
              onToggle={() => toggle(r.id)}
              onChange={(patch) => update(r.id, patch)}
              onDelete={() => remove(r.id)}
            />
          ))}
          {filtered.length === 0 && <p className="rounded-xl border border-dashed border-slate-700 px-4 py-6 text-center text-sm text-slate-500">No test cases match the filters.</p>}
        </div>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options, testId }: { label: string; value: string; onChange: (v: string) => void; options: string[]; testId: string }) {
  return (
    <label className="flex items-center gap-1.5 text-xs text-slate-400">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        data-testid={testId}
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}

const fieldInput =
  "w-full rounded-lg border border-slate-700/70 bg-slate-950/50 px-2.5 py-1.5 text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:px-0";
const chipSelect =
  "rounded-md border border-slate-700 bg-slate-950/60 px-1.5 py-1 text-xs font-semibold focus:border-sky-500 focus:outline-none disabled:border-transparent disabled:bg-transparent disabled:appearance-none";
const fieldLabel = "mb-1 block text-[10px] font-semibold tracking-wider text-slate-500 uppercase";

function CaseCard({
  row,
  editable,
  requirements,
  highlightInvalid,
  onToggle,
  onChange,
  onDelete,
}: {
  row: Row;
  editable: boolean;
  requirements: Requirement[];
  highlightInvalid: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<TestCase>) => void;
  onDelete: () => void;
}) {
  const problems = row.included && highlightInvalid ? rowProblems(row) : [];
  const bad = (field: string) => problems.includes(field) && "border-rose-500/70 bg-rose-500/5";
  const id = (f: string) => `${row.id}-${f}`;
  return (
    <article
      role="listitem"
      aria-label={`${row.id} ${row.title || "untitled"}`}
      className={clsx(
        "@container rounded-xl border bg-slate-900/60 p-3 text-xs transition sm:p-4",
        problems.length ? "border-rose-500/50" : "border-slate-800",
        !row.included && "opacity-50",
      )}
      data-testid="tc-row"
      data-id={row.id}
    >
      {/* header: include · ID · REQ · type · priority · badges · status · delete */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <input type="checkbox" checked={row.included} onChange={onToggle} disabled={!editable} aria-label={`Include ${row.id}`} className="h-4 w-4 accent-emerald-500" />
        <span className="font-mono text-sm font-semibold text-slate-100">{row.id}</span>
        <select value={row.reqId} disabled={!editable} onChange={(e) => onChange({ reqId: e.target.value })} aria-label={`${row.id} requirement`} className={clsx(chipSelect, "font-mono text-sky-300", bad("requirement"))}>
          {!requirements.some((r) => r.id === row.reqId) && <option value={row.reqId}>{row.reqId}</option>}
          {requirements.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id}
            </option>
          ))}
        </select>
        {editable ? (
          <select value={row.type} onChange={(e) => onChange({ type: e.target.value as TestCaseType })} aria-label={`${row.id} type`} className={clsx(chipSelect, "text-slate-200")}>
            {TEST_CASE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        ) : (
          <Badge tone={TYPE_TONE[row.type]}>{row.type}</Badge>
        )}
        <select value={row.priority} disabled={!editable} onChange={(e) => onChange({ priority: e.target.value as Priority })} aria-label={`${row.id} priority`} className={clsx(chipSelect, "text-amber-200")} data-testid="tc-priority">
          {PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        {row.source === "manual" && <Badge tone="slate">manual</Badge>}
        {row.source === "fallback" && <Badge tone="amber">fallback</Badge>}
        {row.edited && row.source !== "manual" && <Badge tone="sky">edited</Badge>}
        <span className="ml-auto flex items-center gap-1.5">
          <span data-testid="tc-status">
            <Badge tone="slate">{row.status}</Badge>
          </span>
          {editable && (
            <button type="button" onClick={onDelete} aria-label={`Delete ${row.id}`} className="rounded-md px-1.5 py-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300" data-testid="tc-delete">
              🗑
            </button>
          )}
        </span>
      </div>

      {/* title */}
      <div className="mt-2.5">
        <label htmlFor={id("title")} className="sr-only">
          {row.id} title
        </label>
        <textarea id={id("title")} value={row.title} rows={1} disabled={!editable} onChange={(e) => onChange({ title: e.target.value })} aria-label={`${row.id} title`} placeholder="Test case title" className={clsx(fieldInput, "resize-y text-sm font-semibold field-sizing-content", bad("title"))} data-testid="tc-title" />
        {row.elementRefs.length > 0 && (
          <div className="mt-1 truncate font-mono text-[10px] text-slate-500" title={row.elementRefs.join(", ")}>
            UI evidence: {row.elementRefs.join(", ")}
          </div>
        )}
      </div>

      {/* steps + expected */}
      <div className="mt-3 grid gap-3 @lg:grid-cols-2">
        <div>
          <label htmlFor={id("steps")} className={fieldLabel}>
            Test steps <span className="font-normal normal-case">(one per line)</span>
          </label>
          <textarea
            id={id("steps")}
            value={row.steps.join("\n")}
            rows={Math.min(10, Math.max(3, row.steps.length + 1))}
            disabled={!editable}
            onChange={(e) => onChange({ steps: e.target.value.split("\n") })}
            aria-label={`${row.id} steps`}
            placeholder="One step per line"
            className={clsx(fieldInput, "resize-y leading-relaxed text-slate-200", bad("steps"))}
            data-testid="tc-steps"
          />
        </div>
        <div>
          <label htmlFor={id("expected")} className={fieldLabel}>
            Expected result
          </label>
          <textarea id={id("expected")} value={row.expected} rows={3} disabled={!editable} onChange={(e) => onChange({ expected: e.target.value })} aria-label={`${row.id} expected result`} placeholder="Expected result" className={clsx(fieldInput, "resize-y leading-relaxed text-slate-200", bad("expected result"))} data-testid="tc-expected" />
        </div>
      </div>

      {/* preconditions + execution fields */}
      <div className="mt-3 grid gap-3 @lg:grid-cols-2">
        <div>
          <label htmlFor={id("pre")} className={fieldLabel}>
            Preconditions
          </label>
          <input id={id("pre")} value={row.preconditions} disabled={!editable} onChange={(e) => onChange({ preconditions: e.target.value })} placeholder="None" className={clsx(fieldInput, "text-slate-300")} data-testid="tc-preconditions" />
        </div>
        <div className="grid grid-cols-[auto_1fr] gap-x-3">
          <div>
            <span className={fieldLabel}>Status</span>
            <span className="text-slate-300">{row.status}</span>
          </div>
          <div className="min-w-0">
            <span className={fieldLabel}>Actual result</span>
            <span className="block truncate text-slate-400" title={row.actualResult || "Recorded when the suite runs (Phase 3)"} data-testid="tc-actual">
              {row.actualResult || "— recorded when the suite runs"}
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}

function CoverageReport(props: Props) {
  const { requirements, mapping, exploration } = props;
  if (!requirements.length) return null;
  const counts = { mapped: 0, partial: 0, unmapped: 0 };
  for (const m of mapping) counts[m.status]++;
  const reqSrc = sourceLabel(props.requirementsSource, props.requirementsBy);
  const mapSrc = sourceLabel(props.mappingSource, props.mappingBy);
  const casesPerReq = (id: string) => props.testCases.filter((c) => c.reqId === id).length;

  return (
    <details className="rounded-xl border border-slate-800 bg-slate-950/40" data-testid="coverage-report">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-200">
        Requirements &amp; UI coverage
        <Badge tone="emerald">{counts.mapped} mapped</Badge>
        <Badge tone="amber">{counts.partial} partial</Badge>
        <Badge tone="rose">{counts.unmapped} not found on site</Badge>
        {exploration && <span className="text-xs font-normal text-slate-500">· {exploration.pages.length} pages explored in {(exploration.durationMs / 1000).toFixed(0)}s</span>}
      </summary>
      <div className="space-y-3 border-t border-slate-800 px-4 py-3 text-xs">
        <div className="flex flex-wrap gap-2 text-slate-400">
          Requirements: <Badge tone={reqSrc.tone}>{reqSrc.text}</Badge> Mapping: <Badge tone={mapSrc.tone}>{mapSrc.text}</Badge>
          {exploration && (
            <span>
              Login: {exploration.login.method}
              {exploration.login.attempted ? (exploration.login.succeeded ? " ✓" : " ✗") : ""}
            </span>
          )}
        </div>
        <ul className="space-y-1.5" aria-label="Requirement coverage">
          {requirements.map((r) => {
            const m = mapping.find((x) => x.reqId === r.id);
            return (
              <li key={r.id} className="flex gap-2" data-testid="coverage-item" data-status={m?.status ?? "unknown"}>
                <span className="w-14 shrink-0 font-mono text-sky-300">{r.id}</span>
                <span className="w-20 shrink-0">{m ? <Badge tone={STATUS_TONE[m.status]}>{m.status}</Badge> : <Badge>—</Badge>}</span>
                <span className="min-w-0">
                  <span className="font-medium text-slate-200">{r.title}</span>
                  <span className="text-slate-500"> · {casesPerReq(r.id)} case(s)</span>
                  {m?.rationale && <span className="block text-slate-500">{m.rationale}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        {exploration && (
          <div>
            <div className="mb-1 font-semibold text-slate-400">Pages the Explorer visited</div>
            <ul className="grid gap-1 sm:grid-cols-2" aria-label="Explored pages">
              {exploration.pages.map((p) => (
                <li key={p.ref} className="truncate font-mono text-[11px] text-slate-400" title={p.url}>
                  {p.ref} {safePath(p.url)} <span className="text-slate-600">“{p.title}” · {p.elementCount} el · {p.reachedVia}</span>
                </li>
              ))}
            </ul>
            {exploration.warnings.length > 0 && (
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-amber-300/80">
                {exploration.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

function safePath(u: string) {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return u;
  }
}
