import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { SHOP_FRD, SHOP_PASSWORD, SHOP_USER, startShopSite } from "../tests/fixtures/shop-site";

/**
 * Dashboard E2E (Phase 1 office + Phase 2 real pipeline).
 * The web server runs with the LLM disabled, so output is the clearly-labelled
 * fallback; the Explorer drives a real browser against a local fixture shop.
 */
let site: Awaited<ReturnType<typeof startShopSite>>;
test.beforeAll(async () => {
  site = await startShopSite();
});
test.afterAll(async () => {
  await site.close();
});

test.describe("AutoQA Office dashboard", () => {
  test("renders the office with six stations, robots and the reception greeting", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "AutoQA Office" })).toBeVisible();
    const office = page.getByTestId("office-svg");
    await expect(office).toHaveAttribute("data-stage", "idle");
    for (const id of ["reception", "analysis", "browserLab", "qaReview", "devDesk", "regression"]) {
      await expect(office.locator(`[data-station="${id}"]`)).toHaveCount(1);
    }
    await expect(office.locator("[data-agent]")).toHaveCount(6);
    await expect(office.locator('[data-agent="reception"]')).toHaveAttribute("data-pose", "wave");
    await expect(page.getByTestId("speech-bubble")).toContainText("FRD");
    // Server reports AI status without exposing keys; this server runs without one.
    await expect(page.getByTestId("setup-fallback-note")).toBeVisible();
  });

  test("validates the intake form", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("start-pipeline").click();
    await expect(page.getByText("Upload an FRD file")).toBeVisible();
    await expect(page.getByText("Enter the URL of the website to test.")).toBeVisible();
    await page.getByTestId("target-url").fill("ftp://example.com");
    await page.getByTestId("start-pipeline").click();
    await expect(page.getByText("Only http:// and https:// URLs are supported.")).toBeVisible();
    await page.getByTestId("frd-file-input").setInputFiles({ name: "frd.exe", mimeType: "application/octet-stream", buffer: Buffer.from("x") });
    await expect(page.getByText(/Unsupported file type/)).toBeVisible();
  });

  test("a corrupted PDF stops the pipeline with a clear error", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("frd-file-input").setInputFiles({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("this is not a pdf") });
    await page.getByTestId("target-url").fill(site.url);
    await page.getByTestId("start-pipeline").click();
    await expect(page.getByTestId("pipeline-error")).toContainText("not a valid PDF", { timeout: 30_000 });
    await expect(page.getByTestId("office-svg")).toHaveAttribute("data-stage", "error");
  });

  test("real pipeline on the fixture shop → editable review grid → exports → approval", async ({ page }) => {
    const waitStage = (stage: string, timeout = 120_000) => page.waitForSelector(`[data-testid="office-svg"][data-stage="${stage}"]`, { timeout });

    await page.goto("/");
    await page.getByRole("tab", { name: "Paste text" }).click();
    await page.getByTestId("frd-paste").fill(SHOP_FRD);
    await page.getByTestId("target-url").fill(`${site.url}/`);
    await page.getByTestId("auth-toggle").click();
    await page.getByTestId("auth-username").fill(SHOP_USER);
    await page.getByTestId("auth-password").fill(SHOP_PASSWORD);
    await page.getByTestId("start-pipeline").click();

    // Fast stages can be batched into one render, so verify their order from the activity log.
    await waitStage("review", 180_000);
    const logText = await page.getByTestId("activity-log").innerText();
    const order = ["Parsing PASTED document", "Extracted", "Launching a real headless browser", "Mapping observed UI", "Drafting positive"].map((m) => logText.indexOf(m));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    await expect(page.getByTestId("fallback-badge")).toBeVisible();
    await expect(page.getByTestId("activity-log")).toContainText("DEMO FALLBACK");
    await expect(page.getByTestId("activity-log")).toContainText("Login succeeded");
    await expect(page.getByTestId("activity-log")).not.toContainText(SHOP_PASSWORD);
    expect(site.hits).toContain("GET /inventory.html"); // the real browser really visited the site

    // Coverage report: gift wrapping (REQ-05) does not exist on the site
    await page.getByTestId("coverage-report").locator("summary").click();
    const cov = page.getByTestId("coverage-item");
    await expect(cov.filter({ hasText: "REQ-05" })).toHaveAttribute("data-status", "unmapped");
    await expect(cov.filter({ hasText: "REQ-01" })).not.toHaveAttribute("data-status", "unmapped");

    // Grid basics
    const rows = page.getByTestId("tc-row");
    await expect(rows.first()).toBeVisible();
    const initial = await rows.count();
    expect(initial).toBeGreaterThan(0);
    await expect(page.getByTestId("tc-counts")).toContainText(`${initial} of ${initial} selected`);

    // Edit title + priority of the first case
    const first = rows.first();
    const firstId = (await first.getAttribute("data-id"))!;
    await first.getByTestId("tc-title").fill("Edited title XYZ");
    await first.getByTestId("tc-priority").selectOption("P3");
    await expect(first).toContainText("edited");

    // Filter + search
    await page.getByTestId("filter-priority").selectOption("P3");
    for (const v of await page.getByTestId("tc-priority").evaluateAll((els) => els.map((e) => (e as HTMLSelectElement).value))) expect(v).toBe("P3");
    await page.getByTestId("filter-priority").selectOption("");
    await page.getByTestId("tc-search").fill("Edited title XYZ");
    await expect(rows).toHaveCount(1);
    await page.getByTestId("tc-search").fill("");

    // Add a manual case
    await page.getByTestId("add-case").click();
    await expect(rows).toHaveCount(initial + 1);
    const added = rows.first();
    await added.getByTestId("tc-title").fill("Manual: sort by price");
    await added.getByTestId("tc-steps").fill("Open Products\nChoose Price (low to high)");
    await added.getByTestId("tc-expected").fill("Cheapest product is listed first");
    await expect(added).toContainText("manual");

    // Incomplete selected case blocks approval
    await page.getByTestId("add-case").click();
    await page.getByTestId("approve-generate").click();
    await expect(page.getByTestId("grid-error")).toContainText("incomplete");
    await rows.first().getByTestId("tc-delete").click();
    await expect(rows).toHaveCount(initial + 1);

    // Delete the last case, exclude another one
    const lastId = (await rows.last().getAttribute("data-id"))!;
    await rows.last().getByTestId("tc-delete").click();
    await expect(rows).toHaveCount(initial);
    const excludedRow = rows.nth(2); // [0]=manual case, [1]=edited case
    const excludedId = (await excludedRow.getAttribute("data-id"))!;
    await excludedRow.getByRole("checkbox").uncheck();
    await expect(page.getByTestId("tc-counts")).toContainText(`${initial - 1} of ${initial} selected`);

    // CSV export: selected + edited rows only
    const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-csv").click()]);
    expect(csv.suggestedFilename()).toMatch(/^autoqa-test-cases-.*\.csv$/);
    const text = readFileSync(await csv.path(), "utf8");
    expect(text).toContain("Test Case ID,Requirement ID,Title");
    expect(text).toContain("Edited title XYZ");
    expect(text).toContain("Manual: sort by price");
    expect(text).toContain("Not Run");
    expect(text).not.toContain(`${excludedId},`);
    expect(text).not.toContain(`${lastId},`);
    expect(text).toContain(`${firstId},`);

    // Excel export (SheetJS) — a real .xlsx (ZIP) file
    const [xlsx] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-xlsx").click()]);
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    expect(readFileSync(await xlsx.path()).subarray(0, 2).toString()).toBe("PK");

    // Approve → Phase 3 preview continues
    await page.getByTestId("approve-generate").click();
    await waitStage("scripting", 15_000);
    await expect(page.getByTestId("office-svg")).toHaveAttribute("data-stage", "ready", { timeout: 30_000 });
    await expect(page.getByTestId("tab-code")).toHaveAttribute("aria-selected", "true");
  });
});
