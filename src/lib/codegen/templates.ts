/**
 * Static files of every generated Playwright project. Values that come from the
 * run are inserted with JSON.stringify only — never as raw code.
 */

export const FIXTURE_TS = `/* AutoQA Office — self-healing fixture (generated).
 *
 * ui.fill / ui.click / … act through locators/registry.json.
 *   1. Try the primary locator (short timeout).
 *   2. If the element EXISTS but is not actionable → application/state problem, no healing.
 *   3. If it is MISSING → try registry fallbacks, then rank live elements against the stored
 *      fingerprint (healing-scoring.ts). Retry only when the match is confident, unique and
 *      not destructive. Every proposal is logged for HUMAN APPROVAL — the registry is never
 *      changed here.
 *   4. Failures are classified: broken-locator | application-bug | auth | environment | test-data.
 */
import { test as base, expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { candidateSelector, collectCandidates, decide, locatorCandidates, rankCandidates, scoreCandidate, HEAL_THRESHOLD, type Fingerprint, type LocatorSpec } from "./healing-scoring";

interface Entry {
  key: string;
  page: string;
  primary: LocatorSpec;
  fallbacks: LocatorSpec[];
  fingerprint: Fingerprint;
}
interface Registry {
  testIdAttribute: string;
  loginPath: string | null;
  elements: Record<string, Entry>;
}

export type FailureCategory = "broken-locator" | "application-bug" | "auth" | "environment" | "test-data" | "test-script" | "unknown";

export interface HealEvent {
  key: string;
  action: string;
  url: string;
  old: string;
  proposed: string | null;
  proposedSpec: LocatorSpec | null;
  via: "fallback" | "semantic" | "none";
  confidence: number;
  margin: number;
  decision: "healed" | "proposed" | "unhealed";
  reason: string;
}

const registry: Registry = JSON.parse(readFileSync(path.join(__dirname, "..", "locators", "registry.json"), "utf8"));
const PRIMARY_TIMEOUT = Number(process.env.AUTOQA_PRIMARY_TIMEOUT_MS ?? 5000);

export class AutoQaError extends Error {
  constructor(readonly category: FailureCategory, message: string) {
    super(\`[AUTOQA:\${category}] \${message}\`);
  }
}

function toLocator(page: Page, spec: LocatorSpec): Locator {
  switch (spec.strategy) {
    case "testId":
      return page.getByTestId(spec.value);
    case "role":
      return page.getByRole(spec.role as Parameters<Page["getByRole"]>[0], { name: spec.value, exact: true });
    case "label":
      return page.getByLabel(spec.value, { exact: true });
    case "placeholder":
      return page.getByPlaceholder(spec.value, { exact: true });
    case "text":
      return page.getByText(spec.value, { exact: true });
    default:
      return page.locator(spec.value);
  }
}

const isTimeout = (e: unknown) => e instanceof Error && (e.name === "TimeoutError" || /Timeout \\d+ms exceeded/.test(e.message));

export class HealingUi {
  readonly events: HealEvent[] = [];
  readonly categories: FailureCategory[] = [];
  constructor(readonly page: Page, private readonly info: TestInfo) {}

  private entry(key: string): Entry {
    const e = registry.elements[key];
    if (!e) throw new AutoQaError("test-script", \`Unknown locator key "\${key}" (not in locators/registry.json).\`);
    return e;
  }

  locator(key: string): Locator {
    return toLocator(this.page, this.entry(key).primary);
  }

  /** Core: run an action against the registry element, healing only when it is safe. */
  private async act(key: string, action: string, run: (loc: Locator, timeout?: number) => Promise<unknown>): Promise<void> {
    const entry = this.entry(key);
    const primary = toLocator(this.page, entry.primary);
    try {
      await run(primary, PRIMARY_TIMEOUT);
      return;
    } catch (e) {
      if (!isTimeout(e)) throw e;
    }
    const count = await primary.count().catch(() => 0);
    if (count > 0) {
      const first = primary.first();
      const visible = await first.isVisible().catch(() => false);
      const enabled = await first.isEnabled().catch(() => true);
      if (!visible || !enabled || count > 1) {
        if (count > 1) this.fail("broken-locator", \`"\${key}" (\${entry.primary.expr}) now matches \${count} elements — the locator is no longer unique; not healed automatically.\`);
        this.fail("application-bug", \`"\${key}" exists but \${!visible ? "is not visible" : "is disabled"} — the page state differs from the baseline; not healed.\`);
      }
      // The element is there, visible and enabled, yet the action did not complete: a slow page,
      // or a problem with the step itself (wrong option, wrong value). Retry once — never heal.
      try {
        await run(first);
      } catch (e) {
        if (e instanceof AutoQaError) throw e;
        const msg = e instanceof Error ? e.message.split("\\n")[0] : String(e);
        this.fail("test-script", \`"\${key}" was found and actionable, but \${action} did not complete — check the step/test data (not a locator problem). \${msg}\`);
      }
      return;
    }
    await this.checkAuth(entry);

    // 1) stored fallbacks — must still match the fingerprint
    for (const fb of entry.fallbacks) {
      const loc = toLocator(this.page, fb);
      if ((await loc.count().catch(() => 0)) !== 1) continue;
      const cands = await this.page.evaluate(collectCandidates, registry.testIdAttribute);
      const ranked = rankCandidates(entry.fingerprint, cands);
      const handle = await loc.elementHandle();
      const idx = handle ? await handle.evaluate((el, sel) => Array.from(document.querySelectorAll(sel)).indexOf(el), candidateSelector(registry.testIdAttribute)) : -1;
      const match = ranked.find((r) => r.candidate.index === idx);
      const confidence = match ? scoreCandidate(entry.fingerprint, match.candidate).score : 0;
      if (confidence >= HEAL_THRESHOLD * 0.9) {
        this.record({ key, action, old: entry.primary.expr, proposed: fb.expr, proposedSpec: fb, via: "fallback", confidence, margin: 1, decision: "healed", reason: "primary locator missing; registry fallback still matches the fingerprint" });
        await run(loc);
        return;
      }
    }

    // 2) semantic search over the live page
    const cands = await this.page.evaluate(collectCandidates, registry.testIdAttribute);
    const ranked = rankCandidates(entry.fingerprint, cands);
    const d = decide(entry.fingerprint, ranked, action);
    let spec: LocatorSpec | null = null;
    if (d.best && d.decision !== "none") {
      for (const c of locatorCandidates(d.best.candidate, registry.testIdAttribute)) {
        if ((await toLocator(this.page, c).count().catch(() => 0)) === 1) {
          spec = c;
          break;
        }
      }
    }
    if (d.decision === "heal" && spec) {
      this.record({ key, action, old: entry.primary.expr, proposed: spec.expr, proposedSpec: spec, via: "semantic", confidence: d.confidence, margin: d.margin, decision: "healed", reason: d.reason });
      await run(toLocator(this.page, spec));
      return;
    }
    this.record({ key, action, old: entry.primary.expr, proposed: spec?.expr ?? null, proposedSpec: spec, via: spec ? "semantic" : "none", confidence: d.confidence, margin: d.margin, decision: spec ? "proposed" : "unhealed", reason: spec || d.decision === "none" ? d.reason : "no unique stable locator for the best match" });
    const where = new URL(this.page.url()).pathname;
    if (d.decision === "none") {
      // Nothing on the page resembles the element: the UI changed or broke — not a locator problem.
      this.fail("application-bug", \`"\${key}" (\${entry.primary.expr}) is missing on \${where} and no semantically similar element exists — \${d.reason}.\`);
    }
    this.fail("broken-locator", \`"\${key}" (\${entry.primary.expr}) not found on \${where}. \${d.reason}.\${spec ? \` Proposed: \${spec.expr} (\${Math.round(d.confidence * 100)}%) — awaiting human approval.\` : " No unique stable locator for the best match."}\`);
  }

  private record(e: Omit<HealEvent, "url">) {
    const ev = { ...e, url: this.page.url() };
    this.events.push(ev);
    if (e.decision === "healed") this.info.annotations.push({ type: "autoqa-healed", description: \`\${e.key}: \${e.old} → \${e.proposed} (\${Math.round(e.confidence * 100)}%)\` });
  }

  private fail(category: FailureCategory, message: string): never {
    this.categories.push(category);
    throw new AutoQaError(category, message);
  }

  /** A protected page that bounced to the login form is a session problem, not a locator problem. */
  private async checkAuth(entry: Entry) {
    if (!registry.loginPath || entry.page === registry.loginPath) return;
    const onLogin = new URL(this.page.url()).pathname === registry.loginPath;
    const passwordVisible = await this.page.locator('input[type="password"]').first().isVisible().catch(() => false);
    if (onLogin && passwordVisible) this.fail("auth", \`Expected \${entry.page} but the browser is on the login page — session missing or expired.\`);
  }

  // ------------------------------------------------------------------ actions
  fill(key: string, value: string) {
    return this.act(key, "fill", (l, timeout) => l.fill(value, { timeout }));
  }
  /** Fill without the value appearing in reports / step titles (passwords). */
  fillSecret(key: string, value: string) {
    return this.act(key, "fill", (l, timeout) =>
      l.evaluate(
        (el, v) => {
          const input = el as HTMLInputElement;
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          input.focus();
          if (setter) setter.call(input, v);
          else input.value = v;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        },
        value,
        { timeout },
      ),
    );
  }
  click(key: string) {
    return this.act(key, "click", (l, timeout) => l.click({ timeout }));
  }
  selectOption(key: string, option: string) {
    return this.act(key, "select", async (l, timeout) => {
      // Resolve the option ourselves (by value OR visible label, exact first, then case-insensitive),
      // so "az" and "Name (A to Z)" both work and a missing option is reported as test data.
      const options = await l.evaluate(
        (el) => Array.from((el as HTMLSelectElement).options ?? []).map((o) => ({ value: o.value, label: (o.label || o.textContent || "").trim() })),
        undefined,
        { timeout },
      );
      const want = option.trim().toLowerCase();
      const hit =
        options.find((o) => o.value === option) ??
        options.find((o) => o.label === option) ??
        options.find((o) => o.value.toLowerCase() === want || o.label.toLowerCase() === want);
      if (!hit) {
        this.fail("test-data", \`Option "\${option}" does not exist in "\${key}". Available: \${options.map((o) => \`"\${o.label}" (value "\${o.value}")\`).join(", ") || "none"}.\`);
      }
      await l.selectOption({ value: hit.value }, { timeout });
    });
  }
  check(key: string) {
    return this.act(key, "check", (l, timeout) => l.check({ timeout }));
  }
  uncheck(key: string) {
    return this.act(key, "uncheck", (l, timeout) => l.uncheck({ timeout }));
  }
  press(key: string, keyName: string) {
    return this.act(key, "press", (l, timeout) => l.press(keyName, { timeout }));
  }
  expectVisible(key: string) {
    return this.act(key, "expectVisible", (l, timeout) => expect(l.first()).toBeVisible({ timeout }));
  }
  async expectHidden(key: string) {
    await expect(this.locator(key)).toBeHidden();
  }
  expectValue(key: string, value: string) {
    return this.act(key, "expectValue", (l, timeout) => l.first().waitFor({ state: "visible", timeout })).then(() => expect(this.locator(key).first()).toHaveValue(value));
  }
}

function classify(message: string, ui: HealingUi): FailureCategory {
  const tagged = message.match(/\\[AUTOQA:([a-z-]+)\\]/);
  if (tagged) return tagged[1] as FailureCategory;
  if (/net::ERR_|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|getaddrinfo|socket hang up|ERR_INTERNET|browserType\\.launch|Executable doesn't exist/i.test(message)) return "environment";
  if (/page\\.goto: (Timeout|net::)/i.test(message)) return "environment";
  if (/expect\\(|toHave|toBe|toContain|toMatch/.test(message)) return ui.categories.includes("auth") ? "auth" : "application-bug";
  if (/locator\\.[a-z]+: Timeout/i.test(message)) return "broken-locator";
  return "unknown";
}

export const test = base.extend<{ ui: HealingUi }>({
  ui: async ({ page }, use, testInfo) => {
    const ui = new HealingUi(page, testInfo);
    await use(ui);
    let category: FailureCategory | null = null;
    if (testInfo.status !== testInfo.expectedStatus && testInfo.status !== "skipped") {
      category = classify(testInfo.error?.message ?? "", ui);
      if ((category === "application-bug" || category === "unknown") && registry.loginPath) {
        const onLogin = (() => { try { return new URL(page.url()).pathname === registry.loginPath; } catch { return false; } })();
        const passwordVisible = await page.locator('input[type="password"]').first().isVisible().catch(() => false);
        if (onLogin && passwordVisible && !testInfo.title.toLowerCase().includes("login")) category = "auth";
      }
    }
    if (ui.events.length) await testInfo.attach("autoqa-healing", { body: JSON.stringify(ui.events), contentType: "application/json" });
    if (category) await testInfo.attach("autoqa-diagnosis", { body: JSON.stringify({ category }), contentType: "application/json" });
  },
});

export { expect };
`;

export const REPORTER_TS = `/* AutoQA Office — streams results to the dashboard as JSON lines (generated). */
import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";

const strip = (s: string) => s.replace(/\\u001b\\[[0-9;]*m/g, "");

export default class AutoQaReporter implements Reporter {
  onBegin(_config: unknown, suite: { allTests(): TestCase[] }) {
    console.log("AUTOQA_EVENT " + JSON.stringify({ type: "begin", total: suite.allTests().length }));
  }
  onTestEnd(test: TestCase, result: TestResult) {
    const json = (name: string) => {
      const a = result.attachments.find((x) => x.name === name && x.body);
      try { return a?.body ? JSON.parse(a.body.toString("utf8")) : null; } catch { return null; }
    };
    const ann = test.annotations;
    console.log("AUTOQA_EVENT " + JSON.stringify({
      type: "test",
      title: test.title,
      file: test.location.file.split(/[\\\\/]/).slice(-2).join("/"),
      tags: test.tags,
      status: result.status,
      expected: test.expectedStatus,
      durationMs: result.duration,
      retry: result.retry,
      error: result.error ? strip(result.error.message ?? String(result.error.value ?? "")).slice(0, 2000) : null,
      skipReason: ann.find((a) => a.type === "autoqa-reason")?.description ?? ann.find((a) => a.type === "skip" || a.type === "fixme")?.description ?? null,
      fixme: ann.some((a) => a.type === "fixme"),
      healed: [...new Set([...ann, ...result.annotations].filter((a) => a.type === "autoqa-healed").map((a) => a.description ?? ""))],
      healing: json("autoqa-healing"),
      diagnosis: json("autoqa-diagnosis"),
    }));
  }
  onEnd(result: FullResult) {
    console.log("AUTOQA_EVENT " + JSON.stringify({ type: "end", status: result.status, durationMs: result.duration }));
  }
}
`;

export function configTs(baseUrl: string, testIdAttribute: string): string {
  return `/* AutoQA Office — Playwright config (generated). */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: "results/artifacts",
  reporter: [
    ["list"],
    ["json", { outputFile: "results/results.json" }],
    ["html", { outputFolder: process.env.AUTOQA_REPORT_DIR || "playwright-report", open: "never" }],
    ["./reporters/autoqa-reporter.ts"],
  ],
  use: {
    baseURL: process.env.AUTOQA_BASE_URL || ${JSON.stringify(baseUrl)},
    testIdAttribute: ${JSON.stringify(testIdAttribute)},
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    // Traces record typed values, so they stay off; screenshots of failures are kept.
    trace: "off",
    screenshot: "only-on-failure",
    storageState: process.env.AUTOQA_STORAGE_STATE || undefined,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
`;
}

export const PACKAGE_JSON = JSON.stringify(
  {
    name: "autoqa-generated-tests",
    private: true,
    description: "Playwright suite generated by AutoQA Office",
    scripts: { test: "playwright test", "test:regression": "playwright test --grep @regression", report: "playwright show-report" },
    devDependencies: { "@playwright/test": "^1.65.2", "@types/node": "^22.0.0", typescript: "^5.9.0" },
  },
  null,
  2,
) + "\n";

export const TSCONFIG_JSON = JSON.stringify(
  { compilerOptions: { target: "ES2022", module: "commonjs", moduleResolution: "node", strict: true, esModuleInterop: true, skipLibCheck: true, resolveJsonModule: true, types: ["node"] }, include: ["**/*.ts"] },
  null,
  2,
) + "\n";

export function readmeMd(baseUrl: string, needsCredentials: boolean): string {
  return `# Generated Playwright suite (AutoQA Office)

Target: ${baseUrl}

\`\`\`bash
npm install
npx playwright install chromium
${needsCredentials ? "# credentials are read from the environment — never stored in these files\nexport AUTOQA_USERNAME=…  AUTOQA_PASSWORD=…\n" : ""}npx playwright test            # all tests
npx playwright test --grep @REQ-01   # one requirement
npx playwright show-report
\`\`\`

- \`pages/\` Page Object Model classes (locators come from \`locators/registry.json\`)
- \`tests/\` specs tagged \`@REQ-xx\` and \`@regression\`
- \`locators/registry.json\` primary + fallback locators and semantic fingerprints
- \`fixtures/self-healing.ts\` heals broken locators only when the match is confident and logs every
  proposal (attachment \`autoqa-healing\`) for human approval; it never edits the registry itself.
`;
}
