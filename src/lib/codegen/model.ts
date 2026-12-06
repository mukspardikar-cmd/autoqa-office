import type { Fingerprint, LocatorSpec } from "@/lib/healing/scoring";

/** One executable step of a test case. Rendered by templates — never executed as model-written code. */
export const ACTION_KINDS = [
  "navigate",
  "fill",
  "click",
  "select",
  "check",
  "uncheck",
  "press",
  "expectVisible",
  "expectHidden",
  "expectText",
  "expectUrl",
  "expectValue",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export const VALUE_SOURCES = ["literal", "username", "password", "none"] as const;
export type ValueSource = (typeof VALUE_SOURCES)[number];

export interface PlanStep {
  kind: ActionKind;
  /** Explorer element ref (P1-E3) or "" */
  element: string;
  /** Explorer page ref (P2) for navigate / expectUrl, or "" */
  page: string;
  value: string;
  valueSource: ValueSource;
  /** Original manual step / expectation this action implements. */
  note: string;
}

export interface TestPlan {
  testCaseId: string;
  automatable: boolean;
  /** Why the case cannot be automated (rendered as test.fixme) — empty when automatable. */
  reason: string;
  steps: PlanStep[];
  /** Log in before the steps (case starts on an authenticated page). */
  needsLogin: boolean;
}

export interface RegistryEntry {
  key: string; // InventoryPage.sortSelect
  page: string; // /inventory.html
  ref: string; // P2-E4 (explorer ref, for traceability)
  primary: LocatorSpec;
  fallbacks: LocatorSpec[];
  fingerprint: Fingerprint;
  history: { at: string; from: string; to: string; reason: string }[];
}

export interface LocatorRegistry {
  version: 1;
  generatedAt: string;
  baseUrl: string;
  /** Attribute used by getByTestId (data-testid, data-test, …) — chosen from what the Explorer observed. */
  testIdAttribute: string;
  loginPath: string | null;
  elements: Record<string, RegistryEntry>;
}

export interface PageModel {
  className: string; // InventoryPage
  fileName: string; // inventory.page.ts
  path: string; // /inventory.html
  search: string; // ?id=4 (first observed)
  title: string;
  pageRefs: string[]; // explorer refs mapped to this page model
  /** element ref → member name */
  members: Map<string, string>;
}
