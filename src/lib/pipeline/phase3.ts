/**
 * Phase 3: approved cases → Automation Engineer (plans) → generated POM project →
 * controlled execution → regression scan + self-healing proposals (human-approved).
 * Server-only.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadScoringSource, manifestOf, render, sha256, verifyManifest, writeProject } from "@/lib/codegen/generate";
import type { LocatorRegistry, TestPlan } from "@/lib/codegen/model";
import { planWithHeuristics, planWithLlm } from "@/lib/codegen/planner";
import { createLlmClient, LlmError, type LlmClient } from "@/lib/llm/client";
import { PROVIDER_LABEL } from "@/lib/llm/providers";
import { scanRegression, type ScanOptions } from "@/lib/regression/scan";
import { runPlaywright, type RawTestEvent, type RunOutcome } from "@/lib/runner/runner";
import { runsDir, saveRunArtifact } from "./persistence";
import { emit, secretsFor, type Run } from "./run-store";
import {
  FAILURE_CATEGORIES,
  type AgentId,
  type ContentSource,
  type FailureCategory,
  type HealingProposal,
  type LogLevel,
  type SuiteSummary,
  type TestCase,
  type TestResult,
  type TraceEntry,
} from "./types";

export interface Phase3Deps {
  llm?: LlmClient;
  /** Test seams */
  runImpl?: typeof runPlaywright;
  scanImpl?: (o: ScanOptions) => ReturnType<typeof scanRegression>;
}

const log = (run: Run, agent: AgentId, level: LogLevel, message: string) => emit(run, { type: "log", agent, level, message });

// ================================================================ scripting

export async function runScripting(run: Run, approved: TestCase[], deps: Phase3Deps = {}): Promise<void> {
  run.busy = true;
  try {
    const x = run.exploration;
    if (!x) throw new Error("No exploration baseline — scripts can only be generated from observed UI.");
    emit(run, { type: "stage", stage: "scripting", agent: "engineer", message: `Approved ${approved.length} case(s) — sprinting to the Playwright desk!` });
    log(run, "engineer", "info", `Human approval received for ${approved.length} test case(s). Only these are automated.`);

    // ---- action plans
    let plans: TestPlan[] = [];
    let source: ContentSource = "fallback";
    let generatedBy: string | null = null;
    const llm =
      deps.llm ??
      createLlmClient({
        onRetry: (attempt, reason, waitMs) => log(run, "engineer", "warn", waitMs > 0 ? `AI call attempt ${attempt} failed — retrying in ${Math.ceil(waitMs / 1000)}s. ${reason}` : reason),
      });
    if (llm.available) {
      log(run, "engineer", "info", `Asking ${llm.config.provider ? PROVIDER_LABEL[llm.config.provider] : "AI"} (${llm.config.model}) for automation plans (structured actions validated against the observed UI)…`);
      try {
        plans = await planWithLlm(llm, approved, x);
        source = "ai";
        const u = llm.lastUsed;
        generatedBy = u ? `${PROVIDER_LABEL[u.provider as keyof typeof PROVIDER_LABEL] ?? u.provider} · ${u.model}${u.viaFallback ? " (fallback model)" : ""}` : null;
      } catch (e) {
        const msg = e instanceof LlmError ? e.message : (e as Error)?.message ?? String(e);
        log(run, "engineer", "error", `AI planning failed: ${msg}`);
      }
    } else {
      log(run, "engineer", "warn", `AI unavailable — ${llm.config.problem ?? "no provider configured"}.`);
    }
    if (source === "fallback") {
      log(run, "engineer", "warn", "DEMO FALLBACK: rule-based automation planner (not AI).");
      plans = approved.map((c) => planWithHeuristics(c, x));
    }
    for (const p of plans) {
      if (!p.automatable) log(run, "engineer", "warn", `${p.testCaseId} → test.fixme: ${p.reason}`);
      else if (p.reason) log(run, "engineer", "warn", `${p.testCaseId}: ${p.reason}`);
    }

    // ---- render + write
    const scoringSource = await loadScoringSource();
    const project = render({
      baseUrl: originOf(x.startUrl),
      requirements: run.requirements,
      cases: approved,
      plans,
      exploration: x,
      scoringSource,
      generatedBy: generatedBy ?? "rule-based fallback (not AI)",
    });
    const dir = path.join(runsDir(), run.id, "generated");
    await writeProject(dir, project.files);
    for (const f of project.files.filter((f) => f.path.startsWith("pages/") || f.path.startsWith("tests/") || f.path === "locators/registry.json")) {
      log(run, "engineer", "info", `Wrote ${f.path}`);
    }
    const info = { files: project.files, trace: project.trace, source, generatedBy, generatedAt: new Date().toISOString() };
    run.scripts = { dir, info, manifest: manifestOf(project.files) };
    run.proposals = [];
    run.lastResults = null;
    run.regression = null;
    await saveRunArtifact(run.id, "automation-plans.json", { source, generatedBy, plans });
    emit(run, { type: "artifacts", info });
    const automated = project.trace.filter((t) => t.automated).length;
    log(
      run,
      "engineer",
      "success",
      `Generated ${project.files.length} files: ${project.model.pages.length} page object(s), ${new Set(project.trace.map((t) => t.specFile)).size} spec file(s), ${Object.keys(project.model.registry.elements).length} registry locator(s). ${automated}/${project.trace.length} case(s) automated${automated < project.trace.length ? `, ${project.trace.length - automated} marked test.fixme` : ""} — plans ${generatedBy ? `AI-generated by ${generatedBy}` : "from the DEMO FALLBACK, not AI"}.`,
    );
    emit(run, { type: "stage", stage: "ready", agent: "engineer", message: "Scripts are ready! Hit ▶ Run Suite or try Regression mode." });
    emit(run, { type: "done", summary: "Scripts generated. Run the suite from the Generated Code tab." });
  } catch (e) {
    const message = `Script generation failed: ${(e as Error)?.message ?? String(e)}`;
    emit(run, { type: "error", message });
    emit(run, { type: "stage", stage: "error", agent: "engineer", message });
  } finally {
    run.busy = false;
  }
}

function originOf(u: string) {
  try {
    return new URL(u).origin;
  } catch {
    return u;
  }
}

// ================================================================ execution helpers

const TC_TAG = /^@(TC-[\w-]+)$/i;

export function toResult(ev: RawTestEvent, trace: TraceEntry[]): TestResult {
  const id = ev.tags.map((t) => t.match(TC_TAG)?.[1]).find(Boolean) ?? ev.title.split(" ")[0];
  const t = trace.find((x) => x.testCaseId === id);
  const failed = ev.status !== "skipped" && ev.status !== ev.expected;
  const diag = ev.diagnosis?.category;
  const category: FailureCategory | null = failed
    ? (FAILURE_CATEGORIES as readonly string[]).includes(diag ?? "")
      ? (diag as FailureCategory)
      : ev.status === "timedOut"
        ? "environment"
        : "unknown"
    : null;
  return {
    testCaseId: id,
    reqId: t?.reqId ?? "",
    title: t?.title ?? ev.title,
    specFile: t?.specFile ?? ev.file,
    status: ev.status,
    durationMs: ev.durationMs,
    error: failed ? (ev.error ?? "Failed without an error message.") : null,
    category,
    healed: ev.healed ?? [],
    skipReason: ev.status === "skipped" ? (ev.skipReason ?? (ev.fixme ? "test.fixme" : null)) : null,
  };
}

interface HealEventLike {
  key: string;
  url: string;
  old: string;
  proposed: string | null;
  proposedSpec: HealingProposal["newSpec"];
  via: HealingProposal["via"];
  confidence: number;
  margin: number;
  decision: HealingProposal["decision"];
  reason: string;
}

/** Runtime heal events (fixture attachment) → proposals awaiting human approval. */
export function proposalsFromRuntime(ev: RawTestEvent, testCaseId: string): Omit<HealingProposal, "id">[] {
  const list = Array.isArray(ev.healing) ? (ev.healing as HealEventLike[]) : [];
  return list
    .filter((h) => h && typeof h.key === "string")
    .map((h) => ({
      key: h.key,
      page: (() => {
        try {
          return new URL(h.url).pathname;
        } catch {
          return "";
        }
      })(),
      testCaseIds: [testCaseId],
      oldLocator: h.old,
      newLocator: h.proposed,
      newSpec: h.proposedSpec ?? null,
      confidence: h.confidence,
      margin: h.margin,
      decision: h.decision,
      via: h.via,
      reason: h.reason,
      source: "runtime" as const,
      status: h.proposedSpec && h.decision !== "unhealed" ? ("pending" as const) : ("n/a" as const),
    }));
}

/**
 * Merge new proposals into the run's list: one open proposal per registry key.
 * A runtime heal of a key that already has an open proposal adds its evidence to it.
 */
export function mergeProposals(run: Run, incoming: Omit<HealingProposal, "id">[]): void {
  for (const p of incoming) {
    const open = run.proposals.find((q) => q.key === p.key && (q.status === "pending" || q.status === "n/a"));
    if (open) {
      open.testCaseIds = [...new Set([...open.testCaseIds, ...p.testCaseIds])];
      if (!open.newSpec && p.newSpec) {
        Object.assign(open, { newSpec: p.newSpec, newLocator: p.newLocator, confidence: p.confidence, margin: p.margin, decision: p.decision, via: p.via, reason: p.reason, status: "pending" as const });
      } else if (p.source === "runtime" && p.decision === "healed" && open.decision !== "healed") {
        open.decision = "healed";
        open.reason = `${open.reason}; at runtime the test continued via ${p.newLocator} (${Math.round(p.confidence * 100)}%)`;
      }
      continue;
    }
    run.proposals.push({ ...p, id: `P-${run.proposals.length + 1}` });
  }
}

export function summarize(kind: SuiteSummary["kind"], items: TestResult[], outcomes: RunOutcome[], startedAt: string, reports: SuiteSummary["reports"]): SuiteSummary {
  const failed = items.filter((r) => r.category !== null).length;
  const byCategory: SuiteSummary["byCategory"] = {};
  for (const r of items) if (r.category) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
  const skipped = items.filter((r) => r.status === "skipped").length;
  const statuses = outcomes.map((o) => o.status);
  const status: SuiteSummary["status"] = statuses.includes("error")
    ? "error"
    : statuses.includes("timedout")
      ? "timedout"
      : statuses.includes("interrupted")
        ? "interrupted"
        : failed
          ? "failed"
          : "passed";
  return {
    kind,
    status,
    total: items.length,
    passed: items.filter((r) => r.status === "passed").length,
    failed,
    skipped,
    healed: items.filter((r) => r.healed.length > 0).length,
    byCategory,
    durationMs: outcomes.reduce((n, o) => n + o.durationMs, 0),
    startedAt,
    reports,
    message: outcomes.map((o) => o.message).filter(Boolean).join(" ") || null,
  };
}

const CATEGORY_TEXT: Record<FailureCategory, string> = {
  "broken-locator": "broken locator",
  "application-bug": "application bug",
  auth: "auth/session",
  environment: "network/environment",
  "test-data": "test data",
  "test-script": "test script",
  unknown: "unclassified",
};

/** "1 test data, 2 application bug" — every failure appears in exactly one category. */
export function failureBreakdown(summary: SuiteSummary): string {
  return Object.entries(summary.byCategory)
    .map(([k, n]) => `${n} ${CATEGORY_TEXT[k as FailureCategory]}`)
    .join(", ");
}

async function guardScripts(run: Run): Promise<string | null> {
  if (!run.scripts) return "Generate scripts before running the suite.";
  const bad = await verifyManifest(run.scripts.dir, run.scripts.manifest);
  if (bad.length) return `Refusing to execute: generated files were modified outside AutoQA Office (${bad.slice(0, 3).join(", ")}${bad.length > 3 ? "…" : ""}). Regenerate the scripts.`;
  return null;
}

const tcGrep = (ids: string[]) => `(${ids.map((id) => `@${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).join("|")})(?![\\w-])`;

async function execute(run: Run, deps: Phase3Deps, label: string, kind: SuiteSummary["kind"], filter: { grep?: string; grepInvert?: string }) {
  const s = run.scripts!;
  const secrets = secretsFor(run);
  const reportDir = path.join(runsDir(), run.id, "reports", label);
  const items: TestResult[] = [];
  const outcome = await (deps.runImpl ?? runPlaywright)({
    projectDir: s.dir,
    reportDir,
    ...filter,
    credentials: secrets.credentials,
    storageState: secrets.storageState,
    signal: run.abort.signal,
    onTest: (ev) => {
      const r = toResult(ev, s.info.trace);
      items.push(r);
      emit(run, { type: "test-result", item: r });
      const healed = r.healed.length ? ` (healed: ${r.healed.join("; ")})` : "";
      if (r.status === "passed") log(run, kind === "suite" ? "engineer" : "healer", "success", `✓ ${r.testCaseId} ${r.title} — ${(r.durationMs / 1000).toFixed(1)}s${healed}`);
      else if (r.status === "skipped") log(run, "engineer", "info", `○ ${r.testCaseId} skipped${r.skipReason ? ` — ${r.skipReason}` : ""}`);
      else log(run, kind === "suite" ? "engineer" : "healer", "error", `✗ ${r.testCaseId} ${r.title} — ${r.category}: ${(r.error ?? "").split("\n")[0].slice(0, 220)}`);
      mergeProposals(run, proposalsFromRuntime(ev, r.testCaseId));
    },
  });
  if (outcome.message) log(run, "engineer", outcome.status === "error" || outcome.status === "timedout" ? "error" : "warn", outcome.message);
  if (outcome.status === "error" && outcome.outputTail.trim()) log(run, "engineer", "error", outcome.outputTail.trim().split("\n").slice(-6).join(" | ").slice(0, 600));
  const hasReport = await readFile(path.join(reportDir, "index.html")).then(() => true, () => false);
  return { items, outcome, report: hasReport ? { label, url: `/api/runs/${run.id}/report/${label}/index.html` } : null };
}

// ================================================================ run suite

export async function runSuite(run: Run, deps: Phase3Deps = {}): Promise<void> {
  run.busy = true;
  const startedAt = new Date().toISOString();
  try {
    const blocked = await guardScripts(run);
    if (blocked) throw new Error(blocked);
    const s = run.scripts!;
    const automated = s.info.trace.filter((t) => t.automated).length;
    emit(run, { type: "stage", stage: "executing", agent: "engineer", message: `Running ${s.info.trace.length} test(s) in headless Chromium…` });
    emit(run, { type: "suite-start", kind: "suite", total: s.info.trace.length, phase: "all" });
    log(run, "engineer", "info", `Executing the generated suite (${automated} automated, ${s.info.trace.length - automated} fixme) in an isolated Playwright process.`);
    if (needsCreds(s.info.trace, s.info.files) && !secretsFor(run).credentials && !secretsFor(run).storageState) {
      log(run, "engineer", "warn", "Tests need a login but no credentials are held for this run — they will fail as test-data problems. Start a new run with credentials.");
    }
    const r = await execute(run, deps, "suite", "suite", {});
    const summary = summarize("suite", r.items, [r.outcome], startedAt, r.report ? [r.report] : []);
    finishResults(run, r.items, summary);
    await saveRunArtifact(run.id, "results/suite.json", { summary, items: r.items });
    const msg =
      summary.status === "error" || summary.status === "timedout"
        ? summary.message ?? "The suite could not complete."
        : summary.failed
          ? `${summary.passed}/${summary.total} passed, ${summary.failed} failed (${failureBreakdown(summary)})${summary.skipped ? `, ${summary.skipped} skipped` : ""} — check the failures.`
          : `All ${summary.passed} executed test(s) passed${summary.skipped ? ` (${summary.skipped} skipped)` : ""}! 🎉`;
    emit(run, { type: "stage", stage: "complete", agent: "engineer", message: msg });
    emit(run, { type: "done", summary: "Suite finished." });
  } catch (e) {
    const message = (e as Error)?.message ?? String(e);
    emit(run, { type: "error", message });
    emit(run, { type: "stage", stage: "ready", agent: "engineer", message });
  } finally {
    run.busy = false;
  }
}

function needsCreds(trace: TraceEntry[], files: { path: string; content: string }[]): boolean {
  return trace.some((t) => t.automated) && files.some((f) => f.path.startsWith("tests/") && f.content.includes("credentials."));
}

function finishResults(run: Run, items: TestResult[], summary: SuiteSummary) {
  run.lastResults = { items, summary };
  emit(run, { type: "results", items, summary });
  if (run.proposals.length) emit(run, { type: "healing", items: run.proposals });
}

// ================================================================ regression

export async function runRegression(run: Run, note: string, deps: Phase3Deps = {}): Promise<void> {
  run.busy = true;
  const startedAt = new Date().toISOString();
  try {
    const blocked = await guardScripts(run);
    if (blocked) throw new Error(blocked);
    const s = run.scripts!;
    const x = run.exploration!;
    emit(run, { type: "stage", stage: "regression", agent: "healer", message: "Comparing the live site with the saved baseline…" });
    if (note.trim()) log(run, "healer", "info", `Change note: "${note.trim().slice(0, 200)}"`);
    const registry = JSON.parse(await readFile(path.join(s.dir, "locators", "registry.json"), "utf8")) as LocatorRegistry;
    const secrets = secretsFor(run);
    const scan = await (deps.scanImpl ?? scanRegression)({
      registry,
      exploration: x,
      trace: s.info.trace,
      note,
      credentials: secrets.credentials,
      storageState: secrets.storageState,
      baselineAt: s.info.generatedAt,
      signal: run.abort.signal,
      onProgress: (m) => log(run, "healer", "info", m),
    });
    run.regression = scan.report;
    mergeProposals(run, scan.proposals);
    emit(run, { type: "regression", report: scan.report });
    for (const e of scan.report.pageErrors) log(run, "healer", "error", e);
    log(
      run,
      "healer",
      scan.report.changes.length ? "warn" : "success",
      `${scan.report.pagesScanned} page(s) scanned: ${scan.report.changes.length} semantic change(s), ${scan.report.brokenLocators.length} broken locator(s), ${scan.report.impacted.length} impacted test(s).`,
    );
    if (scan.report.brokenLocators.length) {
      emit(run, { type: "stage", stage: "healing", agent: "healer", message: "Red alert! Broken locators detected — grabbing the wrench 🔧" });
      for (const p of run.proposals.filter((q) => q.source === "regression-scan")) {
        log(run, "healer", p.newLocator ? "warn" : "error", p.newLocator ? `Proposed ${p.key}: ${p.oldLocator} → ${p.newLocator} (${Math.round(p.confidence * 100)}%) — awaiting approval` : `${p.key}: no safe replacement — ${p.reason}`);
      }
      emit(run, { type: "healing", items: run.proposals });
    }

    // impacted tests first, then the rest
    const impactedIds = scan.report.impacted.map((i) => i.testCaseId);
    const all: TestResult[] = [];
    const outcomes: RunOutcome[] = [];
    const reports: SuiteSummary["reports"] = [];
    const total = s.info.trace.length;
    if (impactedIds.length) {
      emit(run, { type: "suite-start", kind: "regression", total, phase: "impacted" });
      log(run, "healer", "info", `Running ${impactedIds.length} impacted test(s) first: ${impactedIds.join(", ")}`);
      const r = await execute(run, deps, "regression-impacted", "regression", { grep: tcGrep(impactedIds) });
      all.push(...r.items);
      outcomes.push(r.outcome);
      if (r.report) reports.push({ ...r.report, label: "Impacted tests" });
    }
    if (!run.abort.signal.aborted && impactedIds.length < total) {
      emit(run, { type: "suite-start", kind: "regression", total, phase: "remaining" });
      log(run, "healer", "info", impactedIds.length ? "Running the remaining regression tests…" : "No impacted tests identified — running the full regression suite.");
      const r = await execute(run, deps, "regression-rest", "regression", impactedIds.length ? { grepInvert: tcGrep(impactedIds) } : {});
      all.push(...r.items);
      outcomes.push(r.outcome);
      if (r.report) reports.push({ ...r.report, label: impactedIds.length ? "Remaining tests" : "Regression suite" });
    }
    const summary = summarize("regression", all, outcomes, startedAt, reports);
    finishResults(run, all, summary);
    await saveRunArtifact(run.id, "results/regression.json", { report: scan.report, summary, items: all, proposals: run.proposals });
    const pending = run.proposals.filter((p) => p.status === "pending").length;
    emit(run, {
      type: "stage",
      stage: "complete",
      agent: "healer",
      message:
        summary.status === "error"
          ? summary.message ?? "Regression could not complete."
          : `${summary.passed}/${summary.total} passed${summary.skipped ? ` · ${summary.skipped} skipped` : ""} · ${summary.healed} healed at runtime · ${summary.failed} failed${summary.failed ? ` (${failureBreakdown(summary)})` : ""} · ${pending} locator patch(es) awaiting your approval.`,
    });
    emit(run, { type: "done", summary: "Regression finished." });
  } catch (e) {
    const message = (e as Error)?.message ?? String(e);
    emit(run, { type: "error", message });
    emit(run, { type: "stage", stage: "ready", agent: "healer", message });
  } finally {
    run.busy = false;
  }
}

// ================================================================ patch approval

export async function decideProposal(run: Run, id: string, approve: boolean): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const p = run.proposals.find((q) => q.id === id);
  if (!p) return { ok: false, status: 404, error: "Proposal not found." };
  if (p.status !== "pending") return { ok: false, status: 409, error: `Proposal is already ${p.status}.` };
  if (!run.scripts) return { ok: false, status: 409, error: "No generated scripts." };
  if (!approve) {
    p.status = "rejected";
  } else {
    if (!p.newSpec) return { ok: false, status: 400, error: "This proposal has no replacement locator." };
    const blocked = await verifyManifest(run.scripts.dir, run.scripts.manifest);
    if (blocked.length) return { ok: false, status: 409, error: "Generated files were modified outside AutoQA Office — regenerate the scripts first." };
    const file = path.join(run.scripts.dir, "locators", "registry.json");
    const registry = JSON.parse(await readFile(file, "utf8")) as LocatorRegistry;
    const entry = registry.elements[p.key];
    if (!entry) return { ok: false, status: 404, error: `Registry key ${p.key} no longer exists.` };
    const spec = sanitizeSpec(p.newSpec);
    if (!spec) return { ok: false, status: 400, error: "Invalid replacement locator." };
    entry.fallbacks = [entry.primary, ...entry.fallbacks].filter((f) => f.expr !== spec.expr).slice(0, 6);
    entry.history.push({ at: new Date().toISOString(), from: entry.primary.expr, to: spec.expr, reason: `approved ${p.id}: ${p.reason}`.slice(0, 300) });
    entry.primary = spec;
    const content = JSON.stringify(registry, null, 2) + "\n";
    await writeFile(file, content, "utf8");
    run.scripts.manifest["locators/registry.json"] = sha256(content);
    const f = run.scripts.info.files.find((x) => x.path === "locators/registry.json");
    if (f) f.content = content;
    p.status = "approved";
    // the same element may have other pending proposals — they are superseded
    for (const q of run.proposals) if (q !== p && q.key === p.key && q.status === "pending") q.status = "rejected";
    emit(run, { type: "artifacts", info: run.scripts.info });
  }
  log(run, "healer", approve ? "success" : "info", `${approve ? "Approved" : "Rejected"} ${p.id} (${p.key}${approve ? ` → ${p.newLocator}` : ""}) by human review.`);
  emit(run, { type: "healing", items: run.proposals });
  await saveRunArtifact(run.id, "healing/patches.json", run.proposals);
  return { ok: true };
}

/** Only well-formed, non-XPath specs from our own scorer are accepted. */
function sanitizeSpec(spec: NonNullable<HealingProposal["newSpec"]>): NonNullable<HealingProposal["newSpec"]> | null {
  const okStrategy = ["testId", "role", "label", "placeholder", "text", "css"].includes(spec.strategy);
  if (!okStrategy || typeof spec.value !== "string" || !spec.value || spec.value.length > 300) return null;
  if (/^\s*(\/\/|xpath=|\.\.)/i.test(spec.value)) return null;
  return spec;
}
