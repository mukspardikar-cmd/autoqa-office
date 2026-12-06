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

// ---------------------------------------------------------------- Phase 3 preview types

export interface GeneratedFile {
  path: string; // pages/login.page.ts
  language: "typescript" | "json";
  content: string;
}

export interface TestResult {
  testCaseId: string;
  title: string;
  status: "passed" | "failed" | "healed";
  durationMs: number;
}

export interface HealingDiff {
  id: string;
  testCaseId: string;
  element: string;
  oldLocator: string;
  newLocator: string;
  confidence: number; // 0..1
  verdict: "healed" | "bug";
  reason: string;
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
  | { type: "artifacts"; files: GeneratedFile[] }
  | { type: "results"; items: TestResult[] }
  | { type: "healing"; items: HealingDiff[] }
  | { type: "done"; summary: string }
  | { type: "error"; message: string };

export interface SequencedEvent {
  seq: number;
  at: number; // epoch ms
  event: PipelineEvent;
}
