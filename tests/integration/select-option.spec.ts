import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { analyzeWithFallback } from "@/lib/agents/analyst";
import { writeProject } from "@/lib/codegen/generate";
import type { PlanStep, TestPlan } from "@/lib/codegen/model";
import { renderProject } from "@/lib/codegen/render";
import { explore } from "@/lib/explorer/explorer";
import { toResult } from "@/lib/pipeline/phase3";
import type { ExplorationResult, TestCase } from "@/lib/pipeline/types";
import { runPlaywright } from "@/lib/runner/runner";
import { SHOP_FRD, SHOP_PASSWORD, SHOP_USER, startShopSite } from "../fixtures/shop-site";

/**
 * Regression test for the SauceDemo live-run bug: selectOption("az") timed out on a resolved
 * <select> ("did not find some options") and was misclassified as a broken locator.
 * Options must match by value OR label; a missing option is test data — never healed.
 */
test.describe.configure({ timeout: 240_000 });

let site: Awaited<ReturnType<typeof startShopSite>>;
let x: ExplorationResult;
test.beforeAll(async () => {
  site = await startShopSite();
  x = await explore({ url: `${site.url}/`, credentials: { username: SHOP_USER, password: SHOP_PASSWORD }, maxPages: 3 });
});
test.afterAll(async () => site?.close());

test("selectOption accepts value or label; a missing option fails as test-data without healing", async () => {
  const inventory = x.pages.find((p) => p.url.endsWith("/inventory.html"))!;
  const sort = x.elements.find((e) => e.pageRef === inventory.ref && e.role === "combobox")!;
  const step = (kind: PlanStep["kind"], value = "", element = sort.ref, page = ""): PlanStep => ({ kind, element, page, value, valueSource: kind === "navigate" ? "none" : "literal", note: `${kind} ${value}` });
  const nav = step("navigate", "", "", inventory.ref);
  const cases: TestCase[] = ["by value", "by label", "missing option"].map((t, i) => ({
    id: `TC-00${i + 1}`, reqId: "REQ-02", title: `Sort ${t}`, type: "positive", priority: "P2", preconditions: "", steps: ["x"], expected: "y",
    actualResult: "", status: "Not Run", elementRefs: [sort.ref], source: "manual",
  }));
  const plans: TestPlan[] = [
    { testCaseId: "TC-001", automatable: true, reason: "", needsLogin: true, steps: [nav, step("select", "az"), step("expectValue", "az")] },
    { testCaseId: "TC-002", automatable: true, reason: "", needsLogin: true, steps: [nav, step("select", "Price (low to high)"), step("expectValue", "lohi")] },
    { testCaseId: "TC-003", automatable: true, reason: "", needsLogin: true, steps: [nav, step("select", "zz"), step("expectValue", "zz")] },
  ];
  const project = renderProject({ baseUrl: site.url, requirements: analyzeWithFallback(SHOP_FRD), cases, plans, exploration: x, scoringSource: readFileSync(path.join(process.cwd(), "src/lib/healing/scoring.ts"), "utf8"), generatedBy: "test" });
  const dir = path.join(os.tmpdir(), `autoqa-select-${process.pid}`);
  await writeProject(dir, project.files);
  const out = await runPlaywright({ projectDir: dir, reportDir: path.join(dir, "report"), credentials: { username: SHOP_USER, password: SHOP_PASSWORD } });
  const results = out.tests.map((t) => ({ r: toResult(t, project.trace), raw: t }));
  const by = (id: string) => results.find((x) => x.r.testCaseId === id)!;

  expect(by("TC-001").r.status, by("TC-001").r.error ?? "").toBe("passed");
  expect(by("TC-002").r.status, by("TC-002").r.error ?? "").toBe("passed");
  const missing = by("TC-003");
  expect(missing.r.status).toBe("failed");
  expect(missing.r.category).toBe("test-data");
  expect(missing.r.error).toContain('Option "zz" does not exist');
  expect(missing.r.error).toContain('"Name (A to Z)" (value "az")');
  expect(missing.raw.healing).toBeNull(); // no healing attempt for a resolved element
  expect(missing.r.durationMs).toBeLessThan(10_000); // fails fast, no 10 s selectOption timeout
});
