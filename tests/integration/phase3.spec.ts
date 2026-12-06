import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { analyzeWithFallback } from "@/lib/agents/analyst";
import { mapWithKeywords } from "@/lib/agents/mapper";
import { generateWithTemplates } from "@/lib/agents/qa-lead";
import { explore } from "@/lib/explorer/explorer";
import { createLlmClient } from "@/lib/llm/client";
import { decideProposal, runRegression, runScripting, runSuite } from "@/lib/pipeline/phase3";
import { createRun, type Run } from "@/lib/pipeline/run-store";
import type { PipelineEvent, TestCase } from "@/lib/pipeline/types";
import { SHOP_FRD, SHOP_PASSWORD, SHOP_USER, startShopSite } from "../fixtures/shop-site";

/**
 * Full Phase 3 flow against the local fixture shop with REAL Chromium and a REAL
 * Playwright child process: approval → scripts → suite → new release → regression
 * scan → runtime healing → genuine failure → human patch approval → re-run.
 * No LLM (the labelled rule-based planner is used), no internet.
 */
const RUNS = path.join(os.tmpdir(), `autoqa-p3-${process.pid}`);
process.env.AUTOQA_RUNS_DIR = RUNS;
const noLlm = () => createLlmClient({ config: { provider: "gemini", model: "gemini-test", apiKey: null, timeoutMs: 1000, problem: "No API key in tests." } });

let site: Awaited<ReturnType<typeof startShopSite>>;
let run: Run;
const events = () => run.events.map((e) => e.event);
const last = <T extends PipelineEvent["type"]>(type: T) => events().filter((e) => e.type === type).at(-1) as Extract<PipelineEvent, { type: T }> | undefined;

test.describe.configure({ mode: "serial", timeout: 300_000 });

test.beforeAll(async () => {
  site = await startShopSite();
  const requirements = analyzeWithFallback(SHOP_FRD);
  const exploration = await explore({ url: `${site.url}/`, credentials: { username: SHOP_USER, password: SHOP_PASSWORD }, maxPages: 10 });
  run = createRun(
    { targetUrl: `${site.url}/`, frdName: "shop.md", frdSize: SHOP_FRD.length, frdFormat: "md", hasCredentials: true, hasStorageState: false },
    { kind: "pasted", text: SHOP_FRD },
    { credentials: { username: SHOP_USER, password: SHOP_PASSWORD }, storageState: null },
  );
  run.requirements = requirements;
  run.exploration = exploration;
  run.mapping = mapWithKeywords(requirements, exploration);
  const drafted = generateWithTemplates(requirements, run.mapping, exploration);
  const checkout = exploration.pages.find((p) => p.url.endsWith("/checkout-step-one.html"))!;
  const manual: TestCase = {
    ...drafted[0],
    id: "TC-099",
    reqId: "REQ-04",
    type: "positive",
    title: "Enter checkout information",
    steps: ['Open "Shop — Checkout: Your Information" (/checkout-step-one.html)', 'Enter "Jane" in the "First Name" textbox', 'Enter "Doe" in the "Last Name" textbox', 'Enter "12345" in the "Zip/Postal Code" textbox'],
    expected: 'The "Checkout: Your Information" form is shown with the entered values.',
    elementRefs: exploration.elements.filter((e) => e.pageRef === checkout.ref && e.role === "textbox").map((e) => e.ref),
    source: "manual",
  };
  run.testCases = [...drafted, manual];
  run.stage = "review";
});

test.afterAll(async () => {
  await site?.close();
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test("approved cases only → POM project, registry, tagged specs; no secrets in code", async () => {
  const approved = run.testCases.filter((c) => c.id !== "TC-012"); // the reviewer left one case out
  await runScripting(run, approved, { llm: noLlm() });
  expect(run.scripts).not.toBeNull();
  const info = last("artifacts")!.info;
  expect(info.source).toBe("fallback");
  const paths = info.files.map((f) => f.path);
  expect(paths).toEqual(expect.arrayContaining(["pages/base.page.ts", "pages/login.page.ts", "locators/registry.json", "fixtures/self-healing.ts", "fixtures/healing-scoring.ts", "playwright.config.ts"]));
  expect(paths.some((p) => /^tests\/req-01-.*\.spec\.ts$/.test(p))).toBe(true);
  const specs = info.files.filter((f) => f.path.startsWith("tests/")).map((f) => f.content).join("\n");
  expect(specs).toContain('"@REQ-01","@regression"');
  expect(specs).toContain("TC-099");
  expect(specs).not.toContain("TC-012"); // not approved → not generated
  const registry = JSON.parse(info.files.find((f) => f.path === "locators/registry.json")!.content);
  expect(registry.testIdAttribute).toBe("data-test");
  expect(registry.elements["LoginPage.loginButton"].primary.expr).toBe('getByTestId("login-button")');
  expect(JSON.stringify(registry)).not.toMatch(/xpath|\/\/\*/i);
  const all = walk(run.scripts!.dir).map((f) => readFileSync(f, "utf8")).join("\n");
  expect(all).not.toContain(SHOP_PASSWORD);
  expect(all).not.toContain(SHOP_USER);
  expect(stagesOf()).toContain("ready");
});

const stagesOf = () => events().flatMap((e) => (e.type === "stage" ? [e.stage] : []));

test("Run Suite executes the generated tests in a real Playwright process", async () => {
  await runSuite(run);
  const { items, summary } = last("results")!;
  expect(summary.status, summary.message ?? "").toBe("passed");
  const tc1 = items.find((r) => r.testCaseId === "TC-001")!;
  expect(tc1).toMatchObject({ status: "passed", reqId: "REQ-01", category: null });
  expect(items.find((r) => r.testCaseId === "TC-099")?.status).toBe("passed");
  expect(items.filter((r) => r.status === "skipped").every((r) => (r.skipReason ?? "").length > 0)).toBe(true);
  expect(summary.passed).toBeGreaterThanOrEqual(6);
  expect(summary.reports[0]?.url).toBe(`/api/runs/${run.id}/report/suite/index.html`);
  const report = readFileSync(path.join(RUNS, run.id, "reports", "suite", "index.html"), "utf8");
  expect(report.length).toBeGreaterThan(1000);
  expect(JSON.stringify(run.events)).not.toContain(SHOP_PASSWORD);
});

test("regression after a new release: changes, impacted tests, healing proposals, genuine failure", async () => {
  site.setRelease("v2");
  site.setSpaStatus404(true); // deep links answer 404 like SauceDemo's static host — the scan must still read them
  await runRegression(run, "Checkout page redesigned");
  site.setSpaStatus404(false);
  const report = last("regression")!.report;
  // Logged in with the run's credentials and scanned every page the Explorer saw (not just the login page).
  expect(report.pageErrors).toEqual([]);
  expect(report.pagesScanned).toBe(new Set(run.exploration!.pages.map((p) => new URL(p.url).pathname)).size);
  expect(report.brokenLocators).toEqual(expect.arrayContaining(["LoginPage.loginButton", "CartPage.checkoutButton", "CheckoutStepOnePage.firstNameInput"]));
  expect(report.changes.some((c) => c.kind === "removed" && c.key === "CartPage.checkoutButton")).toBe(true);
  expect(report.impacted.map((i) => i.testCaseId)).toContain("TC-099");

  const { items, summary } = last("results")!;
  // Login button: test id changed, role+name same → healed (via registry fallback), test passes.
  const tc1 = items.find((r) => r.testCaseId === "TC-001")!;
  expect(tc1.status).toBe("passed");
  expect(tc1.healed.join(" ")).toContain("LoginPage.loginButton");
  // First name: every stored locator broke → semantic heal, test passes.
  const tc99 = items.find((r) => r.testCaseId === "TC-099")!;
  expect(tc99.status).toBe("passed");
  expect(tc99.healed.join(" ")).toContain("CheckoutStepOnePage.firstNameInput");
  // Checkout button removed → genuine failure, NOT healed.
  const tc13 = items.find((r) => r.title.includes('"Checkout"'))!;
  expect(tc13.status).toBe("failed");
  expect(tc13.category).toBe("application-bug");
  expect(summary.healed).toBeGreaterThanOrEqual(2);
  // Every failure is counted in exactly one category, also in the stage message.
  expect(Object.values(summary.byCategory).reduce((a, b) => a + (b ?? 0), 0)).toBe(summary.failed);
  expect(summary.failed).toBe(items.filter((r) => r.status !== "passed" && r.status !== "skipped").length);
  const done = events().filter((e) => e.type === "stage" && e.stage === "complete").at(-1) as { message: string };
  expect(done.message).toContain(`${summary.failed} failed (1 application bug)`);
  expect(summary.reports.map((r) => r.label)).toEqual(["Impacted tests", "Remaining tests"].slice(0, summary.reports.length));

  // Proposals are pending — the registry file is untouched until a human decides.
  const proposals = last("healing")!.items;
  const first = proposals.find((p) => p.key === "CheckoutStepOnePage.firstNameInput")!;
  expect(first.status).toBe("pending");
  expect(first.newLocator).toBe('getByTestId("first-name")');
  expect(proposals.find((p) => p.key === "CartPage.checkoutButton")).toMatchObject({ newLocator: null, status: "n/a" });
  const reg = JSON.parse(readFileSync(path.join(run.scripts!.dir, "locators", "registry.json"), "utf8"));
  expect(reg.elements["CheckoutStepOnePage.firstNameInput"].primary.expr).toBe('getByTestId("firstName")');
});

test("approving a patch updates registry.json (old locator kept as fallback); tampered files are refused", async () => {
  const p = run.proposals.find((q) => q.key === "CheckoutStepOnePage.firstNameInput")!;
  expect(await decideProposal(run, p.id, true)).toEqual({ ok: true });
  const reg = JSON.parse(readFileSync(path.join(run.scripts!.dir, "locators", "registry.json"), "utf8"));
  const entry = reg.elements["CheckoutStepOnePage.firstNameInput"];
  expect(entry.primary.expr).toBe('getByTestId("first-name")');
  expect(entry.fallbacks[0].expr).toBe('getByTestId("firstName")');
  expect(entry.history).toHaveLength(1);
  expect(await decideProposal(run, p.id, true)).toMatchObject({ ok: false, status: 409 });
  const login = run.proposals.find((q) => q.key === "LoginPage.loginButton")!;
  expect(await decideProposal(run, login.id, false)).toEqual({ ok: true });
  expect(run.proposals.find((q) => q.id === login.id)!.status).toBe("rejected");

  // Re-run: the approved locator is used directly (no healing needed for first name).
  await runSuite(run);
  const tc99 = last("results")!.items.find((r) => r.testCaseId === "TC-099")!;
  expect(tc99.status).toBe("passed");
  expect(tc99.healed.join(" ")).not.toContain("firstNameInput");

  // Arbitrary code injected into a generated file is never executed.
  const spec = path.join(run.scripts!.dir, "pages", "login.page.ts");
  writeFileSync(spec, readFileSync(spec, "utf8") + "\nrequire('child_process').execSync('echo pwned');\n");
  const before = run.events.length;
  await runSuite(run);
  const err = run.events.slice(before).find((e) => e.event.type === "error")!.event as { message: string };
  expect(err.message).toMatch(/Refusing to execute/);
});
