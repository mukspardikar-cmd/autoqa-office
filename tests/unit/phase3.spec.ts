import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { manifestOf, verifyManifest, writeProject } from "@/lib/codegen/generate";
import type { TestPlan } from "@/lib/codegen/model";
import { planWithHeuristics, sanitizePlan } from "@/lib/codegen/planner";
import { buildModel, chooseTestIdAttribute, loginFormRefs } from "@/lib/codegen/registry";
import { renderProject } from "@/lib/codegen/render";
import ts from "typescript";
import { loadScoringSource } from "@/lib/codegen/generate";
import { bestLocator } from "@/lib/explorer/explorer";
import { toPlaywrightLocator } from "@/lib/healing/scoring";
import { createZip, crc32 } from "@/lib/export/zip";
import { decide, locatorCandidates, looksDynamic, rankCandidates, scoreCandidate, similarity, type Candidate, type Fingerprint } from "@/lib/healing/scoring";
import { decideProposal, failureBreakdown, mergeProposals, proposalsFromRuntime, summarize, toResult } from "@/lib/pipeline/phase3";
import { createRun, secretsFor } from "@/lib/pipeline/run-store";
import type { ExplorationResult, ObservedElement, PipelineEvent, Requirement, TestCase, TraceEntry } from "@/lib/pipeline/types";
import { scrub } from "@/lib/runner/runner";
import { initialPipelineState, pipelineReducer } from "@/hooks/usePipeline";
import type { RawTestEvent } from "@/lib/runner/runner";

const SCORING = readFileSync(path.join(__dirname, "..", "..", "src", "lib", "healing", "scoring.ts"), "utf8").replace(/\r\n/g, "\n");

// ------------------------------------------------------------------ fixtures
function el(ref: string, role: string, name: string, extra: Partial<ObservedElement> = {}): ObservedElement {
  return {
    ref, pageRef: ref.split("-")[0], role, name, tag: role === "link" ? "a" : role === "button" ? "button" : role === "combobox" ? "select" : "input",
    testId: null, testIdAttribute: null, id: null, inputType: null, placeholder: null, label: null, href: null,
    landmark: null, formRef: null, disabled: false, locator: "", ...extra,
  };
}
const T = { testIdAttribute: "data-test" };
const X: ExplorationResult = {
  startUrl: "https://shop.test/",
  finalUrl: "https://shop.test/inventory.html",
  pages: [
    { ref: "P1", url: "https://shop.test/", title: "Swag Labs", depth: 0, reachedVia: "start", ariaSnapshot: "", headings: [], elementCount: 3 },
    { ref: "P2", url: "https://shop.test/inventory.html", title: "Swag Labs", depth: 1, reachedVia: "login", ariaSnapshot: "", headings: ["Products"], elementCount: 3 },
    { ref: "P3", url: "https://shop.test/cart.html", title: "Your Cart", depth: 2, reachedVia: 'click link "cart"', ariaSnapshot: "", headings: [], elementCount: 1 },
  ],
  elements: [
    el("P1-E1", "textbox", "Username", { testId: "user-name", ...T, placeholder: "Username", formRef: "P1-F1" }),
    el("P1-E2", "textbox", "Password", { testId: "password", ...T, inputType: "password", placeholder: "Password", formRef: "P1-F1" }),
    el("P1-E3", "button", "Login", { testId: "login-button", ...T, inputType: "submit", formRef: "P1-F1" }),
    el("P2-E1", "combobox", "", { testId: "product-sort-container", ...T }),
    el("P2-E2", "generic", "", { tag: "a", testId: "shopping-cart-link", ...T }),
    el("P2-E3", "button", "Add to cart", { testId: "add-to-cart-sauce-labs-backpack", ...T }),
    el("P3-E1", "button", "Checkout", { testId: "checkout", ...T }),
  ],
  forms: [],
  navigation: [
    { fromPage: "P1", toPage: "P2", via: "", label: "Login" },
    { fromPage: "P2", toPage: "P3", via: "P2-E2", label: "cart" },
  ],
  login: { attempted: true, succeeded: true, method: "credentials", note: "" },
  warnings: [],
  durationMs: 1,
};
const REQS: Requirement[] = [
  { id: "REQ-01", title: "Login", description: "", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: [], priority: "P1" },
  { id: "REQ-02", title: "Cart", description: "", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: [], priority: "P2" },
];
const tc = (id: string, reqId: string, title: string, steps: string[], expected: string, refs: string[], type: TestCase["type"] = "positive"): TestCase => ({
  id, reqId, title, type, priority: "P1", preconditions: "", steps, expected, actualResult: "", status: "Not Run", elementRefs: refs, source: "manual",
});
const CASES = [
  tc("TC-001", "REQ-01", "Valid login opens inventory", ['Open "Swag Labs" (/)', 'Enter a valid value in the "Username" textbox', 'Enter a valid value in the "Password" textbox', 'Click the "Login" button'], "The inventory page opens at /inventory.html.", ["P1-E1", "P1-E2", "P1-E3"]),
  tc("TC-002", "REQ-01", "Invalid login shows error", ['Open "Swag Labs" (/)', "Set up the condition: invalid credentials", 'Click the "Login" button'], 'Error "Username and password do not match" is shown.', ["P1-E1", "P1-E2", "P1-E3"], "negative"),
  tc("TC-003", "REQ-02", "Cart link opens the cart", ["Open /inventory.html", 'Click the "shopping-cart-link" link'], "Your cart opens.", ["P2-E2"], "navigation"),
  tc("TC-004", "REQ-02", 'Evil "); require("child_process").execSync("x"); //', ["Open /inventory.html", 'Click the "Add to cart" button'], 'Button text "Remove */ process.exit(1) /*" is shown.', ["P2-E3"]),
];

// ------------------------------------------------------------------ scoring
const fp = (o: Partial<Fingerprint>): Fingerprint => ({ role: "button", name: "", tag: "button", landmark: null, text: "", testId: null, testIdAttribute: null, id: null, inputType: null, placeholder: null, label: null, href: null, ...o });
const cand = (index: number, o: Partial<Candidate>): Candidate => ({ ...fp(o), index, visible: true, disabled: false, ...o });

test("similarity and dynamic-id detection", () => {
  expect(similarity("First Name", "first name")).toBe(1);
  expect(similarity("firstName", "first-name")).toBeGreaterThan(0.6);
  expect(similarity("Checkout", "Continue Shopping")).toBeLessThan(0.5);
  expect(looksDynamic("css-1a2b3c4d")).toBe(true);
  expect(looksDynamic(":r12:")).toBe(true);
  expect(looksDynamic("login-button")).toBe(false);
});

test("decide(): heals only confident, unique, non-destructive matches", () => {
  const login = fp({ role: "button", name: "Login", testId: "login-button", testIdAttribute: "data-test" });
  const confident = decide(login, rankCandidates(login, [cand(0, { name: "Login", testId: "submit-login", testIdAttribute: "data-test" }), cand(1, { name: "Help" })]), "click");
  expect(confident.decision).toBe("heal");
  // two near-identical buttons → ambiguous → propose only
  const amb = decide(login, rankCandidates(login, [cand(0, { name: "Login" }), cand(1, { name: "Login" })]), "click");
  expect(amb.decision).toBe("propose");
  expect(amb.reason).toMatch(/ambiguous/);
  // removed: nothing similar
  const checkout = fp({ name: "Checkout", testId: "checkout", testIdAttribute: "data-test" });
  expect(decide(checkout, rankCandidates(checkout, [cand(0, { name: "Continue Shopping", testId: "continue-shopping" })]), "click").decision).toBe("none");
  // never auto-heal a click into a destructive control
  const save = fp({ name: "Remove item", testId: "remove-x" });
  const del = fp({ name: "Edit item", testId: "edit-x" });
  expect(decide(del, rankCandidates(del, [cand(0, { name: "Delete item", testId: "delete-x" })]), "click").decision).not.toBe("heal");
  void save;
  // password fields only heal into password fields
  const pw = fp({ role: "textbox", tag: "input", name: "Password", inputType: "password" });
  expect(scoreCandidate(pw, cand(0, { role: "textbox", tag: "input", name: "Password", inputType: "text" })).score).toBeLessThan(0.5);
});

test("locatorCandidates(): project priority, no XPath, dynamic ids skipped", () => {
  const specs = locatorCandidates(fp({ role: "textbox", tag: "input", name: "Username", testId: "user-name", testIdAttribute: "data-test", placeholder: "Username", id: "user-name" }), "data-test");
  expect(specs.map((s) => s.strategy)).toEqual(["testId", "role", "placeholder", "css"]);
  const dyn = locatorCandidates(fp({ role: "generic", tag: "div", id: "css-9f8e7d6c" }), "data-test");
  expect(dyn.every((s) => !s.value.includes("css-9f8e7d6c"))).toBe(true);
  expect(JSON.stringify([specs, dyn])).not.toMatch(/xpath|\/\//i);
});

// ------------------------------------------------------------------ registry + planner + render
test("registry: chosen test-id attribute, login form, fingerprints", () => {
  expect(chooseTestIdAttribute(X)).toBe("data-test");
  expect(loginFormRefs(X)).toEqual({ username: "P1-E1", password: "P1-E2", submit: "P1-E3" });
});

test("sanitizePlan drops invented elements and requires an assertion", () => {
  const p = sanitizePlan({ testCaseId: "TC-003", automatable: true, reason: "", steps: [{ kind: "click", element: "P9-E9", page: "", value: "", valueSource: "none", note: "" }] }, CASES[2], X);
  expect(p.steps).toEqual([]);
  expect(p.automatable).toBe(false);
  expect(p.reason).toMatch(/assertion|unknown element/);
  const ok = sanitizePlan(
    {
      testCaseId: "TC-003",
      automatable: true,
      reason: "",
      steps: [
        { kind: "click", element: "P3-E1", page: "", value: "", valueSource: "none", note: "" },
        { kind: "expectText", element: "", page: "", value: "Checkout", valueSource: "username", note: "" },
      ],
    },
    CASES[2],
    X,
  );
  expect(ok.automatable).toBe(true);
  expect(ok.steps[0]).toMatchObject({ kind: "navigate", page: "P3" }); // starts by opening the page
  expect(ok.needsLogin).toBe(true); // P3 is behind the login
  expect(ok.steps[2].valueSource).toBe("literal"); // credentials only for fill steps
});

test("heuristic planner: valid / invalid login, navigation, credentials never literal", () => {
  const [p1, p2, p3] = CASES.slice(0, 3).map((c) => planWithHeuristics(c, X));
  expect(p1.automatable).toBe(true);
  expect(p1.steps.filter((s) => s.kind === "fill").map((s) => s.valueSource)).toEqual(["username", "password"]);
  expect(p1.steps.at(-1)).toMatchObject({ kind: "expectUrl", page: "P2" });
  expect(p2.steps.filter((s) => s.kind === "fill").map((s) => s.value)).toEqual(["invalid_user", "invalid_password"]);
  expect(p2.steps.at(-1)).toMatchObject({ kind: "expectText", value: "Username and password do not match" });
  expect(p3).toMatchObject({ automatable: true, needsLogin: true });
  expect(p3.steps.map((s) => s.kind)).toEqual(["navigate", "click", "expectUrl"]); // observed navigation edge = verifiable outcome
});

function project(plans?: TestPlan[]) {
  const cases = CASES;
  return renderProject({ baseUrl: "https://shop.test", requirements: REQS, cases, plans: plans ?? cases.map((c) => planWithHeuristics(c, X)), exploration: X, scoringSource: SCORING, generatedBy: "unit" });
}

test("render: POM classes, tagged specs, registry, traceability; model text never becomes code", () => {
  const { files, trace } = project();
  const get = (p: string) => files.find((f) => f.path === p)!.content;
  const paths = files.map((f) => f.path);
  expect(paths).toEqual(expect.arrayContaining(["pages/login.page.ts", "pages/inventory.page.ts", "tests/req-01-login.spec.ts", "tests/req-02-cart.spec.ts", "locators/registry.json", "traceability.json"]));
  const login = get("pages/login.page.ts");
  expect(login).toContain("export class LoginPage extends BasePage");
  expect(login).toContain("async login(username: string, password: string)");
  const spec = get("tests/req-01-login.spec.ts");
  expect(spec).toContain('{ tag: ["@REQ-01","@regression"] }');
  expect(spec).toContain('"@TC-001"');
  expect(spec).toContain("credentials.password()");
  expect(spec).not.toMatch(/invalid_password"\)/); // literal data lives in test-data, not inline
  expect(get("test-data/test-data.ts")).toContain('"invalid_password"');
  // the malicious title/expected are JSON string literals only
  const cart = get("tests/req-02-cart.spec.ts");
  expect(cart).toContain(JSON.stringify('TC-004 Evil "); require("child_process").execSync("x"); //'));
  expect(cart).not.toMatch(/^\s*require\("child_process"\)/m);
  expect(cart).not.toMatch(/^\s*process\.exit/m);
  expect(cart).toContain("Remove * / process.exit(1)"); // comment terminators neutralised in comments
  expect(cart).toContain(JSON.stringify("Remove */ process.exit(1) /*")); // and kept verbatim as string data
  const registry = JSON.parse(get("locators/registry.json"));
  expect(registry.elements["LoginPage.loginButton"]).toMatchObject({ primary: { strategy: "testId", value: "login-button" }, fingerprint: { role: "button", name: "Login" } });
  expect(registry.loginPath).toBe("/");
  expect(get("fixtures/healing-scoring.ts")).toBe(SCORING);
  expect(trace.find((t) => t.testCaseId === "TC-001")).toMatchObject({ reqId: "REQ-01", automated: true, specFile: "tests/req-01-login.spec.ts" });
  expect(trace.find((t) => t.testCaseId === "TC-001")!.locatorKeys).toContain("LoginPage.loginButton");
});

test("render: non-automatable plans become test.fixme with the reason", () => {
  const plans = CASES.map((c) => ({ testCaseId: c.id, automatable: false, reason: "needs an order that was never observed", steps: [], needsLogin: false }));
  const { files, trace } = project(plans);
  const spec = files.find((f) => f.path === "tests/req-01-login.spec.ts")!.content;
  expect(spec).toContain('test.fixme("TC-001');
  expect(spec).toContain("needs an order that was never observed");
  expect(trace.every((t) => !t.automated)).toBe(true);
});

test("manifest: detects modified generated files", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "autoqa-manifest-"));
  const { files } = project();
  await writeProject(dir, files);
  const manifest = manifestOf(files);
  expect(await verifyManifest(dir, manifest)).toEqual([]);
  writeFileSync(path.join(dir, "pages", "login.page.ts"), "process.exit(1)");
  expect(await verifyManifest(dir, manifest)).toEqual(["pages/login.page.ts"]);
  await expect(writeProject(dir, [{ path: "../escape.ts", language: "typescript", content: "" }])).rejects.toThrow(/outside/);
});

// ------------------------------------------------------------------ results, proposals, patches
const TRACE: TraceEntry[] = [{ testCaseId: "TC-001", reqId: "REQ-01", title: "Valid login", specFile: "tests/req-01-login.spec.ts", automated: true, reason: "", locatorKeys: ["LoginPage.loginButton"], pages: ["/"] }];
const raw = (o: Partial<RawTestEvent>): RawTestEvent => ({ type: "test", title: "TC-001 Valid login", file: "tests/x.spec.ts", tags: ["@TC-001", "@positive"], status: "passed", expected: "passed", durationMs: 10, error: null, skipReason: null, fixme: false, healed: [], healing: null, diagnosis: null, ...o });

test("toResult: traceability and failure categories", () => {
  expect(toResult(raw({}), TRACE)).toMatchObject({ testCaseId: "TC-001", reqId: "REQ-01", status: "passed", category: null });
  expect(toResult(raw({ status: "failed", error: "x", diagnosis: { category: "auth" } }), TRACE).category).toBe("auth");
  expect(toResult(raw({ status: "failed", error: "x", diagnosis: { category: "made-up" } }), TRACE).category).toBe("unknown");
  expect(toResult(raw({ status: "timedOut", error: "Test timeout" }), TRACE).category).toBe("environment");
  expect(toResult(raw({ status: "skipped", expected: "skipped", skipReason: "not observed" }), TRACE)).toMatchObject({ category: null, skipReason: "not observed" });
});

test("runtime heal events become pending proposals; one open proposal per key; approval updates registry", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "autoqa-patch-"));
  const { files, trace } = project();
  await writeProject(dir, files);
  const run = createRun({ targetUrl: "https://shop.test/", frdName: "f", frdSize: 1, frdFormat: "md", hasCredentials: false, hasStorageState: false }, { kind: "pasted", text: "x" }, { credentials: null, storageState: null });
  run.scripts = { dir, info: { files, trace, source: "fallback", generatedBy: null, generatedAt: "" }, manifest: manifestOf(files) };
  const spec = { strategy: "role" as const, role: "button", value: "Sign in", expr: 'getByRole("button", { name: "Sign in", exact: true })' };
  const heal = { key: "LoginPage.loginButton", url: "https://shop.test/", old: 'getByTestId("login-button")', proposed: spec.expr, proposedSpec: spec, via: "semantic", confidence: 0.9, margin: 0.3, decision: "healed", reason: "confident" };
  mergeProposals(run, proposalsFromRuntime(raw({ healing: [heal] }), "TC-001"));
  mergeProposals(run, proposalsFromRuntime(raw({ healing: [heal] }), "TC-002"));
  expect(run.proposals).toHaveLength(1);
  expect(run.proposals[0]).toMatchObject({ status: "pending", testCaseIds: ["TC-001", "TC-002"], source: "runtime" });
  // a "none" decision never becomes approvable
  mergeProposals(run, proposalsFromRuntime(raw({ healing: [{ ...heal, key: "CartPage.checkoutButton", proposed: null, proposedSpec: null, decision: "unhealed" }] }), "TC-003"));
  expect(run.proposals[1]).toMatchObject({ status: "n/a", newLocator: null });

  expect(await decideProposal(run, "P-2", true)).toMatchObject({ ok: false, status: 409 });
  expect(await decideProposal(run, "P-1", true)).toEqual({ ok: true });
  const reg = JSON.parse(readFileSync(path.join(dir, "locators", "registry.json"), "utf8"));
  expect(reg.elements["LoginPage.loginButton"].primary.expr).toBe(spec.expr);
  expect(reg.elements["LoginPage.loginButton"].fallbacks[0].expr).toBe('getByTestId("login-button")');
  expect(await verifyManifest(dir, run.scripts.manifest)).toEqual([]); // our own patch keeps the manifest valid
  expect(run.events.some((e) => e.event.type === "artifacts")).toBe(true);
});

test("secrets: scrubbed from runner output; expire with the run", () => {
  expect(scrub("fill s3cret-Pa55 for shop_tester", ["s3cret-Pa55", "shop_tester"])).toBe("fill ••• for •••");
  const run = createRun({ targetUrl: "https://shop.test/", frdName: "f", frdSize: 1, frdFormat: "md", hasCredentials: true, hasStorageState: false }, { kind: "pasted", text: "x" }, { credentials: { username: "u", password: "p" }, storageState: null });
  expect(secretsFor(run).credentials).not.toBeNull();
  run.createdAt = Date.now() - 5 * 60 * 60 * 1000;
  expect(secretsFor(run).credentials).toBeNull();
});

test("zip: valid store-only archive readable by a standard reader", () => {
  const zip = createZip([
    { path: "autoqa-tests/pages/login.page.ts", content: "export class LoginPage {}\n" },
    { path: "autoqa-tests/locators/registry.json", content: '{"ü":1}' },
  ]);
  expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  // read it back through the central directory, as unzip tools do
  const buf = Buffer.from(zip);
  const eocd = buf.length - 22;
  expect(buf.readUInt32LE(eocd)).toBe(0x06054b50);
  expect(buf.readUInt16LE(eocd + 10)).toBe(2);
  let p = buf.readUInt32LE(eocd + 16);
  const entries: Record<string, string> = {};
  for (let i = 0; i < 2; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const local = buf.readUInt32LE(p + 42);
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const data = buf.subarray(local + 30 + buf.readUInt16LE(local + 26), local + 30 + buf.readUInt16LE(local + 26) + size);
    expect(crc32(data)).toBe(crc);
    entries[name] = data.toString("utf8");
    p += 46 + nameLen;
  }
  expect(entries["autoqa-tests/locators/registry.json"]).toBe('{"ü":1}');
  expect(entries["autoqa-tests/pages/login.page.ts"]).toContain("LoginPage");
});

test("reducer: live results, summary, regression report and proposals", () => {
  let s = pipelineReducer(initialPipelineState, { type: "start", runId: "r" });
  const ev = (event: PipelineEvent, seq: number) => ({ type: "event" as const, e: { seq, at: 0, event } });
  s = pipelineReducer(s, ev({ type: "stage", stage: "executing", agent: "engineer", message: "go" }, 1));
  s = pipelineReducer(s, ev({ type: "suite-start", kind: "suite", total: 2, phase: "all" }, 2));
  const r1 = { testCaseId: "TC-001", reqId: "REQ-01", title: "a", specFile: "x", status: "passed" as const, durationMs: 1, error: null, category: null, healed: [], skipReason: null };
  s = pipelineReducer(s, ev({ type: "test-result", item: r1 }, 3));
  s = pipelineReducer(s, ev({ type: "test-result", item: { ...r1, testCaseId: "TC-002", status: "failed", category: "application-bug", error: "boom" } }, 4));
  expect(s.runCounts).toEqual({ passed: 1, failed: 1 });
  expect(s.execution).toMatchObject({ kind: "suite", total: 2 });
  const summary = { kind: "suite" as const, status: "failed" as const, total: 2, passed: 1, failed: 1, skipped: 0, healed: 0, byCategory: { "application-bug": 1 }, durationMs: 2, startedAt: "t", reports: [], message: null };
  s = pipelineReducer(s, ev({ type: "results", items: [r1], summary }, 5));
  expect(s.summary).toEqual(summary);
  expect(s.execution).toBeNull();
  s = pipelineReducer(s, ev({ type: "regression", report: { note: "", baselineAt: "", scannedAt: "now", pagesScanned: 1, pageErrors: [], changes: [], impacted: [], brokenLocators: [] } }, 6));
  expect(s.regression?.scannedAt).toBe("now");
});

void buildModel;

test("summary: every failed test is counted in exactly one category", () => {
  const items = [
    toResult(raw({}), TRACE),
    toResult(raw({ title: "TC-002 x", tags: ["@TC-002"], status: "failed", error: "Option missing", diagnosis: { category: "test-data" } }), TRACE),
    toResult(raw({ title: "TC-003 x", tags: ["@TC-003"], status: "failed", error: "gone", diagnosis: { category: "broken-locator" } }), TRACE),
    toResult(raw({ title: "TC-004 x", tags: ["@TC-004"], status: "timedOut", error: "Test timeout" }), TRACE),
    toResult(raw({ title: "TC-005 x", tags: ["@TC-005"], status: "skipped", expected: "skipped", skipReason: "fixme" }), TRACE),
  ];
  const out = { status: "failed" as const, durationMs: 1, tests: [], outputTail: "", exitCode: 1, message: null };
  const s = summarize("regression", items, [out], "t", []);
  expect(s).toMatchObject({ total: 5, passed: 1, failed: 3, skipped: 1, byCategory: { "test-data": 1, "broken-locator": 1, environment: 1 } });
  expect(Object.values(s.byCategory).reduce((a, b) => a + (b ?? 0), 0)).toBe(s.failed);
  expect(s.passed + s.failed + s.skipped).toBe(s.total);
  expect(failureBreakdown(s)).toBe("1 test data, 1 broken locator, 1 network/environment");
});

test("every generated TypeScript file is syntactically valid", () => {
  for (const f of project().files.filter((x) => x.language === "typescript")) {
    const out = ts.transpileModule(f.content, { fileName: f.path, reportDiagnostics: true, compilerOptions: { module: ts.ModuleKind.CommonJS } });
    expect(out.diagnostics?.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")) ?? [], f.path).toEqual([]);
  }
});

test("scoring module is embedded at build time and up to date (no source reads at run time)", () => {
  expect(loadScoringSource()).toBe(SCORING);
  const gen = readFileSync(path.join(__dirname, "..", "..", "src", "lib", "codegen", "generate.ts"), "utf8");
  expect(gen).not.toMatch(/process\.cwd\(\)|readFile\([^)]*scoring/);
});

test("one locator-priority module: Explorer display locators equal registry primaries", () => {
  for (const e of X.elements) {
    expect(bestLocator(e)).toBe(locatorCandidates({ ...e, text: e.name }, e.testIdAttribute ?? "")[0].expr);
  }
  const calls: string[] = [];
  const host = new Proxy({}, { get: (_t, m: string) => (...a: unknown[]) => (calls.push(`${m}(${JSON.stringify(a)})`), m) });
  toPlaywrightLocator(host as never, { strategy: "testId", value: "login-button", expr: "" }, "data-test");
  toPlaywrightLocator(host as never, { strategy: "testId", value: "login-button", expr: "" });
  toPlaywrightLocator(host as never, { strategy: "role", role: "button", value: "Login", expr: "" });
  expect(calls).toEqual(['locator(["[data-test=\\"login-button\\"]"])', 'getByTestId(["login-button"])', 'getByRole(["button",{"name":"Login","exact":true}])']);
});
