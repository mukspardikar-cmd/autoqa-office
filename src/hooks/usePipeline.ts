"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import type {
  AgentId,
  AiStatus,
  ContentSource,
  ExplorationSummary,
  ArtifactsInfo,
  HealingProposal,
  LogLevel,
  RegressionReport,
  Requirement,
  RequirementMapping,
  SequencedEvent,
  Stage,
  SuiteSummary,
  TestCase,
  TestResult,
} from "@/lib/pipeline/types";

export interface LogEntry {
  seq: number;
  at: number;
  agent: AgentId;
  level: LogLevel;
  message: string;
}

export interface PipelineState {
  runId: string | null;
  connection: "idle" | "connecting" | "open" | "reconnecting" | "closed";
  stage: Stage;
  activeAgent: AgentId;
  bubble: string;
  progress: number;
  logs: LogEntry[];
  requirements: Requirement[];
  requirementsSource: ContentSource | null;
  /** Provider/model label when AI-generated, e.g. "Gemini · gemini-3.5-flash-lite (fallback model)". */
  requirementsBy: string | null;
  exploration: ExplorationSummary | null;
  mapping: RequirementMapping[];
  mappingSource: ContentSource | null;
  mappingBy: string | null;
  testCases: TestCase[];
  testCasesSource: ContentSource | null;
  testCasesBy: string | null;
  aiStatus: AiStatus | null;
  /** Page the Explorer's browser is on right now. */
  browser: { url: string; title: string } | null;
  awaitingApproval: boolean;
  artifacts: ArtifactsInfo | null;
  /** Results of the latest execution (streamed live, replaced by the final list). */
  results: TestResult[];
  summary: SuiteSummary | null;
  /** Execution in progress: which kind and phase. */
  execution: { kind: SuiteSummary["kind"]; total: number; phase: string } | null;
  regression: RegressionReport | null;
  healing: HealingProposal[];
  error: string | null;
  /** last stage-level event – used for celebration timing */
  lastSummary: string | null;
  /** live pass/fail counters while the suite is running */
  runCounts: { passed: number; failed: number };
}

const IDLE_BUBBLE = "Hi! Drop your FRD and target URL at the Setup tab and I'll get the team started.";

export const initialPipelineState: PipelineState = {
  runId: null,
  connection: "idle",
  stage: "idle",
  activeAgent: "reception",
  bubble: IDLE_BUBBLE,
  progress: 0,
  logs: [],
  requirements: [],
  requirementsSource: null,
  requirementsBy: null,
  exploration: null,
  mapping: [],
  mappingSource: null,
  mappingBy: null,
  testCases: [],
  testCasesSource: null,
  testCasesBy: null,
  aiStatus: null,
  browser: null,
  awaitingApproval: false,
  artifacts: null,
  results: [],
  summary: null,
  execution: null,
  regression: null,
  healing: [],
  error: null,
  lastSummary: null,
  runCounts: { passed: 0, failed: 0 },
};

type Action =
  | { type: "start"; runId: string }
  | { type: "connection"; value: PipelineState["connection"] }
  | { type: "lost"; message: string }
  | { type: "event"; e: SequencedEvent }
  | { type: "reset" };

const MAX_LOGS = 400;

export function pipelineReducer(state: PipelineState, action: Action): PipelineState {
  switch (action.type) {
    case "reset":
      return initialPipelineState;
    case "start":
      return { ...initialPipelineState, runId: action.runId, connection: "connecting", stage: "intake", bubble: "Checking you in…" };
    case "connection":
      return { ...state, connection: action.value };
    case "lost":
      return { ...state, connection: "closed", error: action.message, logs: [...state.logs, { seq: (state.logs.at(-1)?.seq ?? 0) + 0.5, at: Date.now(), agent: "reception" as AgentId, level: "error" as LogLevel, message: action.message }].slice(-MAX_LOGS) };
    case "event": {
      const { e } = action;
      const ev = e.event;
      const pushLog = (agent: AgentId, level: LogLevel, message: string): LogEntry[] =>
        [...state.logs, { seq: e.seq, at: e.at, agent, level, message }].slice(-MAX_LOGS);
      switch (ev.type) {
        case "stage":
          return {
            ...state,
            stage: ev.stage,
            activeAgent: ev.agent,
            bubble: ev.message,
            progress: 0,
            awaitingApproval: ev.stage === "review" ? state.awaitingApproval : false,
            runCounts: ev.stage === "executing" || ev.stage === "regression" ? { passed: 0, failed: 0 } : state.runCounts,
            results: ev.stage === "executing" || ev.stage === "regression" ? [] : state.results,
            summary: ev.stage === "executing" || ev.stage === "regression" ? null : state.summary,
            regression: ev.stage === "regression" ? null : state.regression,
            execution: ev.stage === "executing" || ev.stage === "regression" || ev.stage === "healing" ? state.execution : null,
            logs: pushLog(ev.agent, ev.stage === "error" ? "error" : "info", `▶ ${ev.message}`),
          };
        case "log":
          return { ...state, activeAgent: ev.agent, bubble: ev.message, logs: pushLog(ev.agent, ev.level, ev.message) };
        case "progress":
          return { ...state, progress: ev.value };
        case "requirements":
          return { ...state, requirements: ev.items, requirementsSource: ev.source, requirementsBy: ev.source === "ai" ? (ev.generatedBy ?? null) : null };
        case "testcases":
          return { ...state, testCases: ev.items, testCasesSource: ev.source, testCasesBy: ev.source === "ai" ? (ev.generatedBy ?? null) : null };
        case "ai-status":
          return { ...state, aiStatus: ev.status };
        case "browser":
          return { ...state, browser: { url: ev.url, title: ev.title } };
        case "exploration":
          return { ...state, exploration: ev.summary };
        case "mapping":
          return { ...state, mapping: ev.result.items, mappingSource: ev.result.source, mappingBy: ev.result.source === "ai" ? (ev.result.generatedBy ?? null) : null };
        case "awaiting-approval":
          return { ...state, awaitingApproval: true };
        case "artifacts":
          return { ...state, artifacts: ev.info };
        case "suite-start":
          return { ...state, execution: { kind: ev.kind, total: ev.total, phase: ev.phase } };
        case "test-result": {
          const ok = ev.item.status === "passed";
          const bad = ev.item.category !== null;
          return {
            ...state,
            results: [...state.results.filter((r) => r.testCaseId !== ev.item.testCaseId), ev.item],
            runCounts: { passed: state.runCounts.passed + (ok ? 1 : 0), failed: state.runCounts.failed + (bad ? 1 : 0) },
          };
        }
        case "results":
          return { ...state, results: ev.items, summary: ev.summary, execution: null };
        case "regression":
          return { ...state, regression: ev.report };
        case "healing":
          return { ...state, healing: ev.items };
        case "done":
          return { ...state, lastSummary: ev.summary };
        case "error":
          return { ...state, error: ev.message, logs: pushLog("reception", "error", ev.message) };
      }
      return state;
    }
  }
}

async function postJson(url: string, body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
}

export function usePipeline() {
  const [state, dispatch] = useReducer(pipelineReducer, initialPipelineState);
  const sourceRef = useRef<EventSource | null>(null);
  const lastSeqRef = useRef(0);

  const close = useCallback(() => {
    sourceRef.current?.close();
    sourceRef.current = null;
  }, []);

  const connect = useCallback(
    (runId: string) => {
      close();
      lastSeqRef.current = 0;
      const es = new EventSource(`/api/runs/${runId}/events`);
      sourceRef.current = es;
      es.onopen = () => dispatch({ type: "connection", value: "open" });
      es.onerror = () => {
        // EventSource retries by itself (and replays via Last-Event-ID); CLOSED means it gave up (e.g. 404 after a server restart).
        if (es.readyState === EventSource.CLOSED) {
          dispatch({ type: "lost", message: "Lost the live connection to this run (the server may have restarted). Start a new run." });
          es.close();
        } else dispatch({ type: "connection", value: "reconnecting" });
      };
      es.addEventListener("pipeline", (msg) => {
        const e = JSON.parse((msg as MessageEvent<string>).data) as SequencedEvent;
        if (e.seq <= lastSeqRef.current) return; // de-dupe on reconnect replay
        lastSeqRef.current = e.seq;
        dispatch({ type: "event", e });
      });
    },
    [close],
  );

  useEffect(() => close, [close]);

  const start = useCallback(
    async (form: FormData): Promise<void> => {
      const res = await fetch("/api/runs", { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { runId?: string; error?: string };
      if (!res.ok || !data.runId) throw new Error(data.error ?? `Could not start the run (${res.status}).`);
      dispatch({ type: "start", runId: data.runId });
      connect(data.runId);
    },
    [connect],
  );

  const approve = useCallback(
    (testCases: TestCase[]) => postJson(`/api/runs/${state.runId}/approve`, { testCases }),
    [state.runId],
  );
  const runSuite = useCallback(() => postJson(`/api/runs/${state.runId}/run`), [state.runId]);
  const runRegression = useCallback(
    (note: string) => postJson(`/api/runs/${state.runId}/regression`, { note }),
    [state.runId],
  );
  const decideProposal = useCallback(
    (id: string, decision: "approve" | "reject") => postJson(`/api/runs/${state.runId}/proposals/${encodeURIComponent(id)}`, { decision }),
    [state.runId],
  );
  const exportCases = useCallback(
    async (format: "xlsx" | "csv", testCases: TestCase[], targetUrl?: string) => {
      const res = await fetch("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, testCases, targetUrl }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? `Export failed (${res.status})`);
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `autoqa-test-cases.${format}`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [],
  );

  const reset = useCallback(() => {
    close();
    dispatch({ type: "reset" });
  }, [close]);

  return { state, start, approve, runSuite, runRegression, decideProposal, reset, exportCases };
}

export type PipelineApi = ReturnType<typeof usePipeline>;
