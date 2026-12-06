/**
 * PHASE 3 PREVIEW (mock)
 * ----------------------
 * Script generation, suite execution and regression/self-healing are Phase 3.
 * Until then these steps emit clearly-labelled preview events over the same SSE
 * contract. Discovery (intake → review) is real — see orchestrator.ts.
 */
import { emit, type Run } from "./run-store";
import type { GeneratedFile, HealingDiff, TestCase, TestResult } from "./types";

/** Global speed knob – tests set AUTOQA_MOCK_SPEED=10 to run 10x faster. */
const SPEED = Math.max(0.1, Number(process.env.AUTOQA_MOCK_SPEED ?? "1") || 1);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms / SPEED));

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "page";
}

function pascal(s: string): string {
  return slug(s)
    .split("-")
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join("");
}

// ---------------------------------------------------------------- stage 5
export async function runScripting(run: Run, approved: TestCase[]): Promise<void> {
  run.busy = true;
  try {
    emit(run, { type: "stage", stage: "scripting", agent: "engineer", message: `Approved ${approved.length} cases — sprinting to the Playwright desk! (Phase 3 preview)` });
    await sleep(1600);
    const files = buildArtifacts(run.input.targetUrl, approved);
    for (const f of files) {
      emit(run, { type: "log", agent: "engineer", level: "info", message: `Writing ${f.path}` });
      await sleep(700);
    }
    emit(run, { type: "artifacts", files });
    emit(run, { type: "log", agent: "engineer", level: "success", message: `Generated ${files.length} files (POM, specs, locator registry).` });
    emit(run, { type: "stage", stage: "ready", agent: "engineer", message: "Scripts are ready! Hit ▶ Run Suite or try Regression mode." });
    emit(run, { type: "done", summary: "Scripts generated. Run the suite from the Generated Code tab." });
  } finally {
    run.busy = false;
  }
}

// ---------------------------------------------------------------- stage 6a
export async function runSuite(run: Run): Promise<void> {
  run.busy = true;
  try {
    emit(run, { type: "stage", stage: "executing", agent: "engineer", message: "Simulated suite run (Phase 3 preview — no tests are executed yet)…" });
    const results: TestResult[] = [];
    for (const [i, tc] of run.testCases.entries()) {
      await sleep(350);
      const status: TestResult["status"] = tc.type === "boundary" && i % 5 === 2 ? "failed" : "passed";
      results.push({ testCaseId: tc.id, title: tc.title, status, durationMs: 600 + ((i * 337) % 1900) });
      emit(run, { type: "log", agent: "engineer", level: status === "passed" ? "success" : "error", message: `${status === "passed" ? "✓" : "✗"} ${tc.id} ${tc.title}` });
    }
    emit(run, { type: "results", items: results });
    const failed = results.filter((r) => r.status === "failed").length;
    emit(run, { type: "stage", stage: "complete", agent: "engineer", message: failed ? `${results.length - failed}/${results.length} passed — check the failures.` : `All ${results.length} tests passed! 🎉` });
    emit(run, { type: "done", summary: "Suite finished." });
  } finally {
    run.busy = false;
  }
}

// ---------------------------------------------------------------- stage 6b
export async function runRegression(run: Run, note: string): Promise<void> {
  run.busy = true;
  try {
    emit(run, { type: "stage", stage: "regression", agent: "healer", message: "Simulated regression scan (Phase 3 preview)…" });
    if (note.trim()) emit(run, { type: "log", agent: "healer", level: "info", message: `Change note: "${note.trim().slice(0, 140)}"` });
    await sleep(1800);
    emit(run, { type: "log", agent: "healer", level: "warn", message: "3 nodes changed since baseline — running impacted tests first." });
    await sleep(1400);
    emit(run, { type: "stage", stage: "healing", agent: "healer", message: "Red alert! Broken locators detected — grabbing the wrench 🔧" });
    const diffs = buildHealingDiffs(run.testCases);
    for (const d of diffs) {
      await sleep(1300);
      emit(run, {
        type: "log",
        agent: "healer",
        level: d.verdict === "healed" ? "success" : "error",
        message: d.verdict === "healed" ? `Healed ${d.element}: ${d.newLocator} (${Math.round(d.confidence * 100)}%)` : `Genuine bug: ${d.reason}`,
      });
    }
    emit(run, { type: "healing", items: diffs });
    emit(run, { type: "stage", stage: "complete", agent: "healer", message: `${diffs.filter((d) => d.verdict === "healed").length} locators healed, ${diffs.filter((d) => d.verdict === "bug").length} real bug reported.` });
    emit(run, { type: "done", summary: "Regression finished." });
  } finally {
    run.busy = false;
  }
}

// ---------------------------------------------------------------- builders
const MOCK_BANNER = "// AutoQA Office — Phase 3 PREVIEW (mock). Real code generation lands in Phase 3.\n";

function buildArtifacts(targetUrl: string, cases: TestCase[]): GeneratedFile[] {
  const host = hostOf(targetUrl);
  const pageName = pascal(host.replace(/^www\./, "").split(".")[0] || "App");
  const pageFile = `pages/${slug(pageName)}.page.ts`;
  const byReq = new Map<string, TestCase[]>();
  for (const c of cases) byReq.set(c.reqId, [...(byReq.get(c.reqId) ?? []), c]);

  const pom = `${MOCK_BANNER}import { type Page, type Locator, expect } from "@playwright/test";

export class ${pageName}Page {
  readonly page: Page;
  readonly heading: Locator;
  readonly primaryAction: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByRole("heading", { level: 1 });
    this.primaryAction = page.getByRole("button").first();
  }

  async goto() {
    await this.page.goto(${JSON.stringify(targetUrl)});
  }

  async expectLoaded() {
    await expect(this.page).toHaveURL(/${host.replace(/\./g, "\\.")}/);
  }
}
`;

  const specs: GeneratedFile[] = [...byReq.entries()].map(([reqId, list]) => ({
    path: `tests/${reqId.toLowerCase()}.spec.ts`,
    language: "typescript" as const,
    content: `${MOCK_BANNER}import { test, expect } from "@playwright/test";
import { ${pageName}Page } from "../${pageFile.replace(/\.ts$/, "")}";

test.describe("${reqId}", { tag: ["@${reqId}", "@regression"] }, () => {
${list
  .map(
    (c) => `  test(${JSON.stringify(`${c.id} ${c.title}`)}, async ({ page }) => {
    const app = new ${pageName}Page(page);
    await app.goto();
    await app.expectLoaded();
    // ${c.expected.replace(/\n/g, " ")}
    await expect(page).toHaveTitle(/.+/);
  });`,
  )
  .join("\n\n")}
});
`,
  }));

  const registry = {
    _note: "Phase 3 preview (mock) — the real registry is produced in Phase 3.",
    [`${pageName}Page.heading`]: {
      primary: "getByRole('heading', { level: 1 })",
      fallbacks: ["getByText(/welcome/i)", "css=main h1"],
      fingerprint: { role: "heading", name: "", tag: "h1", landmark: "main", text: "" },
    },
    [`${pageName}Page.primaryAction`]: {
      primary: "getByRole('button').first()",
      fallbacks: ["getByTestId('submit')", "css=form [type=submit]"],
      fingerprint: { role: "button", name: "", tag: "button", landmark: "form", text: "" },
    },
  };

  return [
    { path: pageFile, language: "typescript", content: pom },
    ...specs,
    { path: "locators/registry.json", language: "json", content: JSON.stringify(registry, null, 2) + "\n" },
  ];
}

function buildHealingDiffs(cases: TestCase[]): HealingDiff[] {
  const tc = (i: number) => cases[i % Math.max(cases.length, 1)]?.id ?? "TC-001";
  return [
    {
      id: "H-1", testCaseId: tc(0), element: "Login button",
      oldLocator: "page.locator('.btn_action.css-1a2b3c')",
      newLocator: "page.getByRole('button', { name: 'Login' })",
      confidence: 0.96, verdict: "healed",
      reason: "Class name regenerated by build; same role + accessible name.",
    },
    {
      id: "H-2", testCaseId: tc(3), element: "Username field",
      oldLocator: "page.getByPlaceholder('User name')",
      newLocator: "page.getByPlaceholder('Username')",
      confidence: 0.91, verdict: "healed",
      reason: "Placeholder text changed; label, role and position unchanged.",
    },
    {
      id: "H-3", testCaseId: tc(5), element: "Checkout button",
      oldLocator: "page.getByTestId('checkout')",
      newLocator: "—",
      confidence: 0.18, verdict: "bug",
      reason: "No semantic match in the live tree — element removed from the cart page.",
    },
  ];
}
