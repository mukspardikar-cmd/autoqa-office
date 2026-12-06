/**
 * Phase 2 orchestrator: intake → FRD parsing → Analyst (LLM) → Explorer
 * (Playwright) → UI mapping → QA Lead (LLM) → human review.
 * Every progress event reflects work that actually happened.
 */
import { analyzeWithFallback, analyzeWithLlm } from "@/lib/agents/analyst";
import { mapWithKeywords, mapWithLlm } from "@/lib/agents/mapper";
import { generateWithLlm, generateWithTemplates } from "@/lib/agents/qa-lead";
import { ExplorerError, explore } from "@/lib/explorer/explorer";
import { createLlmClient, LlmError, type LlmClient } from "@/lib/llm/client";
import { PROVIDER_LABEL } from "@/lib/llm/providers";
import { FrdParseError, parseFrd } from "@/lib/parsers/frd-parser";
import { saveRunArtifact } from "./persistence";
import { emit, type Run } from "./run-store";
import type { AgentId, AiStatus, ContentSource, ExplorationResult, ExplorationSummary, LogLevel, Requirement, TestCase } from "./types";

export interface OrchestratorDeps {
  llm?: LlmClient;
  exploreImpl?: typeof explore;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

export function summarizeExploration(x: ExplorationResult): ExplorationSummary {
  return {
    startUrl: x.startUrl,
    finalUrl: x.finalUrl,
    durationMs: x.durationMs,
    login: x.login,
    pages: x.pages.map(({ ref, url, title, depth, reachedVia, elementCount }) => ({ ref, url, title, depth, reachedVia, elementCount })),
    elements: x.elements.map(({ ref, pageRef, role, name, testId, locator }) => ({ ref, pageRef, role, name, testId, locator })),
    navigation: x.navigation,
    warnings: x.warnings,
  };
}

export async function runDiscovery(run: Run, deps: OrchestratorDeps = {}): Promise<void> {
  run.busy = true;
  const host = hostOf(run.input.targetUrl);
  const log = (agent: AgentId, level: LogLevel, message: string) => emit(run, { type: "log", agent, level, message });
  // Which agent is currently calling the LLM — retries are reported in its name (keys are already redacted).
  let llmAgent: AgentId = "analyst";
  const llm =
    deps.llm ??
    createLlmClient({
      onRetry: (attempt, reason, waitMs) =>
        log(llmAgent, "warn", waitMs > 0 ? `AI call attempt ${attempt} failed — retrying in ${Math.ceil(waitMs / 1000)}s. ${reason}` : reason),
    });

  // AI status is announced up-front so nobody mistakes fallback output for AI output.
  const ai: AiStatus = llm.available
    ? { mode: "ai", provider: llm.config.provider ?? "none", model: llm.config.model, reason: null }
    : { mode: "fallback", provider: llm.config.provider ?? "none", model: llm.config.model, reason: llm.config.problem };
  const setAi = (next: AiStatus) => {
    run.aiStatus = next;
    emit(run, { type: "ai-status", status: next });
  };
  setAi(ai);
  const aiLabel = llm.config.provider ? `${PROVIDER_LABEL[llm.config.provider]} (${llm.config.model})` : "no provider";
  /** Label of the provider/model that produced the latest AI output; also refreshes the header badge. */
  const usedBy = (): string => {
    const u = llm.lastUsed;
    if (!u) return aiLabel;
    const label = `${PROVIDER_LABEL[u.provider as keyof typeof PROVIDER_LABEL] ?? u.provider} · ${u.model}${u.viaFallback ? " (fallback model)" : ""}`;
    if (run.aiStatus?.mode === "ai" && (run.aiStatus.model !== u.model || Boolean(run.aiStatus.viaFallbackModel) !== u.viaFallback)) {
      setAi({ ...run.aiStatus, model: u.model, viaFallbackModel: u.viaFallback });
    }
    return label;
  };
  /** Once an AI call fails, later agents also use the fallback (and say so). */
  const fallbackBecause = (agentTask: string, e: unknown): void => {
    const msg = e instanceof LlmError ? e.message : (e as Error)?.message ?? String(e);
    if (run.aiStatus?.mode === "ai") setAi({ ...ai, mode: "fallback", reason: `${agentTask} failed: ${msg}` });
  };

  try {
    // ------------------------------------------------------------ intake
    emit(run, { type: "stage", stage: "intake", agent: "reception", message: `Received ${run.input.frdName} — welcome aboard!` });
    log("reception", "info", `FRD "${run.input.frdName}" (${Math.max(1, Math.ceil(run.input.frdSize / 1024))} KB, ${run.input.frdFormat.toUpperCase()}) checked in for ${host}.`);
    if (run.input.hasCredentials) log("reception", "info", "Login credentials received — kept server-side, never logged.");
    if (run.input.hasStorageState) log("reception", "info", "storageState.json received — the browser session will be restored from it.");
    log(
      "reception",
      ai.mode === "ai" ? "info" : "warn",
      ai.mode === "ai" ? `AI agents: ${aiLabel}.` : `AI unavailable — ${ai.reason} Using the clearly-labelled DEMO FALLBACK (rule-based, not AI).`,
    );

    // ------------------------------------------------------------ parsing
    emit(run, { type: "stage", stage: "analyzing", agent: "analyst", message: "Grabbing the FRD folder and heading to my desk…" });
    if (!run.frd) throw new Error("FRD payload missing.");
    log("analyst", "info", `Parsing ${run.input.frdFormat.toUpperCase()} document…`);
    const parsed = await parseFrd(run.frd, (message, fraction) => {
      emit(run, { type: "progress", value: Math.round(fraction * 30) });
      log("analyst", "info", message);
    });
    run.frd = null; // free the upload
    log("analyst", "success", `Parsed ${parsed.chars.toLocaleString()} characters${parsed.pages ? ` from ${parsed.pages} page(s)` : ""}.`);
    for (const w of parsed.warnings) log("analyst", "warn", w);
    emit(run, { type: "progress", value: 35 });

    // ------------------------------------------------------------ analyst
    let reqSource: ContentSource = "fallback";
    let reqBy: string | null = null;
    let requirements: Requirement[] = [];
    if (run.aiStatus?.mode === "ai") {
      log("analyst", "info", `Asking ${aiLabel} to extract requirements, flows, rules, edge cases and acceptance criteria…`);
      try {
        llmAgent = "analyst";
        requirements = await analyzeWithLlm(llm, parsed.text);
        reqSource = "ai";
        reqBy = usedBy();
      } catch (e) {
        fallbackBecause("Requirement extraction", e);
        log("analyst", "error", `AI extraction failed: ${run.aiStatus?.reason}`);
      }
    }
    if (reqSource === "fallback") {
      log("analyst", "warn", "DEMO FALLBACK: rule-based extraction from REQ headings and bullet points (not AI).");
      requirements = analyzeWithFallback(parsed.text);
    }
    if (requirements.length === 0) throw new FrdParseError("empty", "No functional requirements could be identified in the FRD.");
    run.requirements = requirements;
    for (const r of requirements.slice(0, 6)) log("analyst", "info", `Tagged ${r.id}: ${r.title}`);
    if (requirements.length > 6) log("analyst", "info", `…and ${requirements.length - 6} more.`);
    emit(run, { type: "requirements", items: requirements, source: reqSource, generatedBy: reqBy });
    emit(run, { type: "progress", value: 100 });
    log("analyst", "success", `Extracted ${requirements.length} requirements — ${reqBy ? `AI-generated by ${reqBy}` : "DEMO FALLBACK, not AI"}.`);
    await saveRunArtifact(run.id, "requirements.json", { source: reqSource, generatedBy: reqBy, requirements });

    // ------------------------------------------------------------ explorer
    emit(run, { type: "stage", stage: "exploring", agent: "explorer", message: `Launching a real headless browser → ${host}` });
    const exploreImpl = deps.exploreImpl ?? explore;
    const exploration = await exploreImpl({
      url: run.input.targetUrl,
      credentials: run.secrets.credentials,
      storageState: run.secrets.storageState,
      maxPages: Number(process.env.AUTOQA_EXPLORER_MAX_PAGES) || 8,
      maxDepth: Number(process.env.AUTOQA_EXPLORER_MAX_DEPTH) || 3,
      navTimeoutMs: Number(process.env.AUTOQA_EXPLORER_NAV_TIMEOUT_MS) || 30_000,
      budgetMs: Number(process.env.AUTOQA_EXPLORER_BUDGET_MS) || 180_000,
      signal: run.abort.signal,
      onProgress: ({ message, fraction, url, title }) => {
        emit(run, { type: "progress", value: Math.round(fraction * 80) });
        if (url) emit(run, { type: "browser", url, title: title ?? "" });
        log("explorer", "info", message);
      },
    });
    // Secrets stay in server memory only (never persisted, emitted or logged) so the generated
    // suite can log in at run time; they expire with the run (see secretsFor()).
    run.exploration = exploration;
    for (const w of exploration.warnings) log("explorer", "warn", w);
    log("explorer", "success", `Observed ${exploration.pages.length} page(s), ${exploration.elements.length} elements, ${exploration.forms.length} form(s) in ${(exploration.durationMs / 1000).toFixed(1)}s.`);
    emit(run, { type: "exploration", summary: summarizeExploration(exploration) });
    await saveRunArtifact(run.id, "snapshots/baseline.json", {
      capturedAt: new Date().toISOString(),
      startUrl: exploration.startUrl,
      pages: exploration.pages.map((p) => ({ ref: p.ref, url: p.url, title: p.title, ariaSnapshot: p.ariaSnapshot })),
    });
    await saveRunArtifact(run.id, "exploration.json", exploration);

    // ------------------------------------------------------------ mapping
    log("explorer", "info", "Mapping observed UI to requirements…");
    emit(run, { type: "progress", value: 85 });
    let mapSource: ContentSource = "fallback";
    let mapBy: string | null = null;
    if (run.aiStatus?.mode === "ai") {
      try {
        llmAgent = "explorer";
        const { items, dropped } = await mapWithLlm(llm, requirements, exploration);
        run.mapping = items;
        mapSource = "ai";
        mapBy = usedBy();
        if (dropped) log("explorer", "warn", `Discarded ${dropped} element reference(s) the AI returned that were not observed.`);
      } catch (e) {
        fallbackBecause("UI mapping", e);
        log("explorer", "error", `AI mapping failed: ${run.aiStatus?.reason}`);
      }
    }
    if (mapSource === "fallback") {
      log("explorer", "warn", "DEMO FALLBACK: keyword-overlap mapping (not AI).");
      run.mapping = mapWithKeywords(requirements, exploration);
    }
    emit(run, { type: "mapping", result: { items: run.mapping, source: mapSource, generatedBy: mapBy } });
    if (mapBy) log("explorer", "info", `UI mapping AI-generated by ${mapBy}.`);
    const gaps = run.mapping.filter((m) => m.status === "unmapped");
    const partial = run.mapping.filter((m) => m.status === "partial");
    emit(run, { type: "progress", value: 100 });
    log("explorer", gaps.length ? "warn" : "success", `Mapping: ${run.mapping.length - gaps.length - partial.length} mapped, ${partial.length} partial, ${gaps.length} not found on the site.`);
    for (const g of gaps) log("explorer", "warn", `Gap: ${g.reqId} — ${g.rationale}`);

    // ------------------------------------------------------------ QA lead
    emit(run, { type: "stage", stage: "generating", agent: "qaLead", message: "Drafting positive, negative, boundary, validation, navigation & workflow cases…" });
    let caseSource: ContentSource = "fallback";
    let caseBy: string | null = null;
    let cases: TestCase[] = [];
    if (run.aiStatus?.mode === "ai") {
      log("qaLead", "info", `Asking ${aiLabel} for traceable test cases…`);
      try {
        llmAgent = "qaLead";
        const res = await generateWithLlm(llm, requirements, run.mapping, exploration);
        cases = res.cases;
        caseSource = "ai";
        caseBy = usedBy();
        if (res.rejected.length) {
          log("qaLead", "warn", `Rejected ${res.rejected.length} AI case(s) not traceable to observed UI or a mapped requirement.`);
          for (const r of res.rejected.slice(0, 5)) log("qaLead", "warn", `Rejected ${r}`);
        }
      } catch (e) {
        fallbackBecause("Test case generation", e);
        log("qaLead", "error", `AI generation failed: ${run.aiStatus?.reason}`);
      }
    }
    if (caseSource === "fallback") {
      log("qaLead", "warn", "DEMO FALLBACK: template test cases from FRD text + observed elements (not AI).");
      cases = generateWithTemplates(requirements, run.mapping, exploration);
    }
    const byType = cases.reduce<Record<string, number>>((a, c) => ((a[c.type] = (a[c.type] ?? 0) + 1), a), {});
    log(
      "qaLead",
      cases.length ? "success" : "warn",
      `${cases.length} test cases (${Object.entries(byType).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}) — ${caseBy ? `AI-generated by ${caseBy}` : "DEMO FALLBACK, not AI"}.`,
    );
    emit(run, { type: "testcases", items: cases, source: caseSource, generatedBy: caseBy });
    await saveRunArtifact(run.id, "testcases.draft.json", { source: caseSource, generatedBy: caseBy, cases });

    // ------------------------------------------------------------ human review
    emit(run, {
      type: "stage",
      stage: "review",
      agent: "qaLead",
      message: cases.length ? "Your Test Case Sheet is at the front glass ☕ — review, edit & approve when ready." : "No traceable test cases — add cases manually or adjust the FRD/URL.",
    });
    emit(run, { type: "awaiting-approval" });
  } catch (err) {
    const message =
      err instanceof FrdParseError || err instanceof ExplorerError || err instanceof LlmError
        ? err.message
        : `Unexpected error: ${(err as Error)?.message ?? String(err)}`;
    run.secrets = { credentials: null, storageState: null };
    emit(run, { type: "error", message });
    emit(run, { type: "stage", stage: "error", agent: errorAgent(err), message });
  } finally {
    run.busy = false;
  }
}

function errorAgent(err: unknown) {
  if (err instanceof FrdParseError) return "analyst" as const;
  if (err instanceof ExplorerError) return "explorer" as const;
  return "reception" as const;
}
