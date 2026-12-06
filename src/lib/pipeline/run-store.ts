import { randomUUID } from "node:crypto";
import type {
  AiStatus,
  ExplorationResult,
  FrdFormat,
  PipelineEvent,
  Requirement,
  RequirementMapping,
  RunInput,
  SequencedEvent,
  Stage,
  ArtifactsInfo,
  HealingProposal,
  RegressionReport,
  SuiteSummary,
  TestCase,
  TestResult,
} from "./types";

type Listener = (e: SequencedEvent) => void;

/** Server-only material. Never emitted, never logged, cleared after use. */
export interface RunSecrets {
  credentials: { username: string; password: string } | null;
  storageState: { cookies: unknown[]; origins: unknown[] } | null;
}

export type FrdPayload = { kind: "file"; name: string; format: FrdFormat; data: Uint8Array } | { kind: "pasted"; text: string };

export interface Run {
  id: string;
  createdAt: number;
  input: RunInput;
  stage: Stage;
  events: SequencedEvent[];
  listeners: Set<Listener>;
  requirements: Requirement[];
  exploration: ExplorationResult | null;
  mapping: RequirementMapping[];
  testCases: TestCase[];
  aiStatus: AiStatus | null;
  busy: boolean;
  frd: FrdPayload | null;
  secrets: RunSecrets;
  abort: AbortController;
  /** Phase 3 state (null until scripts are generated). */
  scripts: ScriptState | null;
  proposals: HealingProposal[];
  lastResults: { items: TestResult[]; summary: SuiteSummary } | null;
  regression: RegressionReport | null;
}

export interface ScriptState {
  dir: string; // absolute path of runs/<id>/generated
  info: ArtifactsInfo;
  /** sha256 of every generated file — the runner refuses to execute modified files. */
  manifest: Record<string, string>;
}

const MAX_RUNS = 25;
const MAX_EVENTS = 5000;

/**
 * In-memory run registry. Stored on globalThis so it survives Next.js
 * dev-server hot reloads. Run artefacts are also written to runs/<id>/.
 */
const g = globalThis as unknown as { __autoqaRuns?: Map<string, Run> };
const runs: Map<string, Run> = g.__autoqaRuns ?? new Map();
g.__autoqaRuns = runs;

export function createRun(input: RunInput, frd: FrdPayload, secrets: RunSecrets): Run {
  const run: Run = {
    id: randomUUID(),
    createdAt: Date.now(),
    input,
    stage: "intake",
    events: [],
    listeners: new Set(),
    requirements: [],
    exploration: null,
    mapping: [],
    testCases: [],
    aiStatus: null,
    busy: false,
    frd,
    secrets,
    abort: new AbortController(),
    scripts: null,
    proposals: [],
    lastResults: null,
    regression: null,
  };
  runs.set(run.id, run);
  if (runs.size > MAX_RUNS) {
    const oldest = [...runs.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) {
      oldest.abort.abort();
      oldest.secrets = { credentials: null, storageState: null };
      runs.delete(oldest.id);
    }
  }
  return run;
}

export function getRun(id: string): Run | undefined {
  return runs.get(id);
}

export function emit(run: Run, event: PipelineEvent): void {
  const seq = (run.events.at(-1)?.seq ?? 0) + 1;
  const sequenced: SequencedEvent = { seq, at: Date.now(), event };
  if (event.type === "stage") run.stage = event.stage;
  if (event.type === "testcases") run.testCases = event.items;
  run.events.push(sequenced);
  if (run.events.length > MAX_EVENTS) run.events.splice(0, run.events.length - MAX_EVENTS);
  for (const l of run.listeners) {
    try {
      l(sequenced);
    } catch {
      /* a broken listener must never break the pipeline */
    }
  }
}

export function subscribe(run: Run, listener: Listener): () => void {
  run.listeners.add(listener);
  return () => run.listeners.delete(listener);
}

const SECRET_TTL_MS = Number(process.env.AUTOQA_SECRET_TTL_MS) || 4 * 60 * 60 * 1000;

/** Secrets of a run, or nothing once they expired (they are then wiped from memory). */
export function secretsFor(run: Run): RunSecrets {
  if (Date.now() - run.createdAt > SECRET_TTL_MS) run.secrets = { credentials: null, storageState: null };
  return run.secrets;
}
