import type { LocatorSpec } from "@/lib/healing/scoring";
/**
 * Shared contract between the pipeline backend (SSE producer) and the
 * dashboard (SSE consumer). Phase 2 drives intake → review with real agents;
 * scripting / execution / regression remain the Phase 3 preview.
 */

export const STAGES = [
  "idle",
  "intake",
  "analyzing",
  "exploring",
  "generating",
  "review",
  "scripting",
  "ready",
  "executing",
  "complete",
  "regression",
  "healing",
  "error",
] as const;

export type Stage = (typeof STAGES)[number];

export const AGENT_IDS = [
  "reception",
  "analyst",
  "explorer",
  "qaLead",
  "engineer",
  "healer",
] as const;

export type AgentId = (typeof AGENT_IDS)[number];

export type LogLevel = "info" | "success" | "warn" | "error";

export const TEST_CASE_TYPES = ["positive", "negative", "boundary", "validation", "navigation", "workflow"] as const;
export type TestCaseType = (typeof TEST_CASE_TYPES)[number];

export const PRIORITIES = ["P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const EXECUTION_STATUSES = ["Not Run", "Passed", "Failed", "Blocked"] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/** Where a piece of content came from — never present fallback output as AI output. */
export type ContentSource = "ai" | "fallback" | "manual";

export interface Requirement {
  id: string; // REQ-01
  title: string;
  description: string;
  userFlows: string[];
  businessRules: string[];
  edgeCases: string[];
  acceptanceCriteria: string[];
  priority: Priority;
}

export interface TestCase {
  id: string; // TC-001
  reqId: string; // REQ-01
  title: string;
  type: TestCaseType;
  priority: Priority;
  preconditions: string;
  steps: string[];
  expected: string;
  actualResult: string; // blank until executed
  status: ExecutionStatus; // "Not Run" until executed
  /** Explorer element refs (e.g. "P2-E5") this case exercises — traceability. */
  elementRefs: string[];
  source: ContentSource;
}

// ---------------------------------------------------------------- exploration

export interface ObservedElement {
  ref: string; // P1-E3
  pageRef: string; // P1
  role: string; // ARIA role from the accessibility snapshot ("generic" when none)
  name: string; // accessible name
  tag: string;
  testId: string | null; // value of data-testid / data-test / data-qa
  testIdAttribute: string | null; // which attribute carried it
  id: string | null;
  inputType: string | null;
  placeholder: string | null;
  label: string | null;
  href: string | null;
  landmark: string | null; // nearest banner / navigation / main / form …
  formRef: string | null; // F1 when inside a <form>
  disabled: boolean;
  /** Best locator per the project priority: testId > role > label > placeholder > text > css. */
  locator: string;
}

export interface ObservedForm {
  ref: string; // P1-F1
  pageRef: string;
  name: string;
  fieldRefs: string[];
  submitRef: string | null;
}

export interface ObservedPage {
  ref: string; // P1
  url: string;
  title: string;
  depth: number;
  reachedVia: string; // "start" | "login" | 'click link "Cart"' …
  ariaSnapshot: string; // YAML from page.ariaSnapshot() — baseline for Phase 3
  headings: string[];
  elementCount: number;
}

export interface NavigationEdge {
  fromPage: string; // P1
  toPage: string; // P2
  via: string; // element ref
  label: string;
}

export interface ExplorationResult {
  startUrl: string;
  finalUrl: string;
  pages: ObservedPage[];
  elements: ObservedElement[];
  forms: ObservedForm[];
  navigation: NavigationEdge[];
  login: { attempted: boolean; succeeded: boolean; method: "none" | "credentials" | "storageState"; note: string };
  warnings: string[];
  durationMs: number;
}

export type MappingStatus = "mapped" | "partial" | "unmapped";

export interface RequirementMapping {
  reqId: string;
  status: MappingStatus;
  elementRefs: string[];
  pageRefs: string[];
  rationale: string;
}

export interface MappingResult {
  items: RequirementMapping[];
  source: ContentSource;
  /** "Gemini · gemini-3.5-flash-lite (fallback model)" when source is "ai"; null otherwise. */
  generatedBy?: string | null;
}

/** Trimmed exploration data streamed to the browser (no aria YAML, no secrets). */
export interface ExplorationSummary {
  startUrl: string;
  finalUrl: string;
  durationMs: number;
  login: ExplorationResult["login"];
  pages: Pick<ObservedPage, "ref" | "url" | "title" | "depth" | "reachedVia" | "elementCount">[];
  elements: Pick<ObservedElement, "ref" | "pageRef" | "role" | "name" | "testId" | "locator">[];
  navigation: NavigationEdge[];
  warnings: string[];
}

export interface AiStatus {
  mode: "ai" | "fallback";
  provider: string; // gemini | openai | anthropic | none
  model: string; // model that produced the latest AI output (or the configured one before any output)
  reason: string | null; // why fallback is used
  /** True when the latest AI output came from LLM_FALLBACK_MODEL instead of the primary model. */
  viaFallbackModel?: boolean;
}

// ---------------------------------------------------------------- Phase 3: scripts, execution, healing

export interface GeneratedFile {
  path: string; // pages/login.page.ts
  language: "typescript" | "json" | "markdown";
  content: string;
}

/** Requirement → test case → spec traceability (also written to traceability.json). */
export interface TraceEntry {
  testCaseId: string;
  reqId: string;
  title: string;
  specFile: string;
  automated: boolean;
  /** Why the case is test.fixme (or which plan steps were ignored). */
  reason: string;
  /** Registry keys the test uses (regression impact analysis). */
  locatorKeys: string[];
  pages: string[];
}

export interface ArtifactsInfo {
  files: GeneratedFile[];
  trace: TraceEntry[];
  /** Who produced the automation plans. */
  source: ContentSource;
  generatedBy?: string | null;
  generatedAt: string;
}

export const FAILURE_CATEGORIES = ["broken-locator", "application-bug", "auth", "environment", "test-data", "test-script", "unknown"] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

export type ResultStatus = "passed" | "failed" | "timedOut" | "skipped" | "interrupted";

export interface TestResult {
  testCaseId: string;
  reqId: string;
  title: string;
  specFile: string;
  status: ResultStatus;
  durationMs: number;
  /** Scrubbed, ANSI-free error text. */
  error: string | null;
  category: FailureCategory | null;
  /** Locators healed at runtime ("key: old → new (93%)"). */
  healed: string[];
  skipReason: string | null;
}

export interface SuiteSummary {
  kind: "suite" | "regression";
  status: "passed" | "failed" | "timedout" | "interrupted" | "error";
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  healed: number;
  /** Every failed test is counted in exactly one category (sums to `failed`). */
  byCategory: Partial<Record<FailureCategory, number>>;
  durationMs: number;
  startedAt: string;
  /** Same-origin URLs of the Playwright HTML report(s). */
  reports: { label: string; url: string }[];
  message: string | null;
}

/** A locator change waiting for (or decided by) a human. Never applied without approval. */
export interface HealingProposal {
  id: string;
  key: string; // InventoryPage.sortSelect
  page: string;
  testCaseIds: string[];
  oldLocator: string;
  newLocator: string | null;
  newSpec: LocatorSpec | null;
  confidence: number; // 0..1
  margin: number;
  /** healed = retried automatically at runtime; proposed = needs approval before use; unhealed = no safe match. */
  decision: "healed" | "proposed" | "unhealed";
  via: "fallback" | "semantic" | "none";
  reason: string;
  source: "runtime" | "regression-scan";
  status: "pending" | "approved" | "rejected" | "n/a";
}

export interface ElementChange {
  kind: "added" | "removed" | "changed";
  page: string;
  key: string | null;
  description: string;
  before: string | null;
  after: string | null;
}

export interface ImpactedTest {
  testCaseId: string;
  reqId: string;
  title: string;
  reasons: string[];
}

export interface RegressionReport {
  note: string;
  baselineAt: string;
  scannedAt: string;
  pagesScanned: number;
  pageErrors: string[];
  changes: ElementChange[];
  impacted: ImpactedTest[];
  brokenLocators: string[];
}

export type FrdFormat = "pdf" | "docx" | "md" | "txt" | "pasted";

export interface RunInput {
  targetUrl: string;
  frdName: string;
  frdSize: number;
  frdFormat: FrdFormat;
  hasCredentials: boolean;
  hasStorageState: boolean;
}

/** Every event that travels over the SSE stream. Never put secrets in here. */
export type PipelineEvent =
  | { type: "stage"; stage: Stage; agent: AgentId; message: string }
  | { type: "log"; agent: AgentId; level: LogLevel; message: string }
  | { type: "progress"; value: number } // 0..100 within current stage
  | { type: "ai-status"; status: AiStatus }
  | { type: "browser"; url: string; title: string }
  | { type: "requirements"; items: Requirement[]; source: ContentSource; generatedBy?: string | null }
  | { type: "exploration"; summary: ExplorationSummary }
  | { type: "mapping"; result: MappingResult }
  | { type: "testcases"; items: TestCase[]; source: ContentSource; generatedBy?: string | null }
  | { type: "awaiting-approval" }
  | { type: "artifacts"; info: ArtifactsInfo }
  | { type: "suite-start"; kind: SuiteSummary["kind"]; total: number; phase: string }
  | { type: "test-result"; item: TestResult }
  | { type: "results"; items: TestResult[]; summary: SuiteSummary }
  | { type: "regression"; report: RegressionReport }
  | { type: "healing"; items: HealingProposal[] }
  | { type: "done"; summary: string }
  | { type: "error"; message: string };

export interface SequencedEvent {
  seq: number;
  at: number; // epoch ms
  event: PipelineEvent;
}
