import { expect, test } from "@playwright/test";
import { buildModel } from "@/lib/codegen/registry";
import { explore } from "@/lib/explorer/explorer";
import type { ExplorationResult } from "@/lib/pipeline/types";
import { scanRegression } from "@/lib/regression/scan";
import { SHOP_PASSWORD, SHOP_USER, startShopSite } from "../fixtures/shop-site";

/**
 * Live-run bug (SauceDemo): links inside the closed burger menu were reported as "removed" on an
 * unchanged site. Present-but-hidden elements must not count as removed or changed — while a
 * really removed element still must.
 */
test.describe.configure({ mode: "serial", timeout: 240_000 });

let site: Awaited<ReturnType<typeof startShopSite>>;
let x: ExplorationResult;
const creds = { username: SHOP_USER, password: SHOP_PASSWORD };

test.beforeAll(async () => {
  site = await startShopSite();
  x = await explore({ url: `${site.url}/`, credentials: creds, maxPages: 10 });
  // Like on SauceDemo, the closed-menu links are part of the Explorer baseline (via their test hooks).
  const inv = x.pages.find((p) => p.url.endsWith("/inventory.html"))!;
  expect(x.elements.filter((e) => e.pageRef === inv.ref).map((e) => e.name)).toEqual(expect.arrayContaining(["All Items", "Reset App State"]));
});
test.afterAll(async () => site?.close());

const scan = () => {
  const { registry } = buildModel(x, [], site.url);
  return scanRegression({ registry, exploration: x, trace: [], note: "", credentials: creds, storageState: null, baselineAt: "" });
};

test("unchanged site: hidden menu links are present, not removed; no changes at all", async () => {
  const { report } = await scan();
  expect(report.pageErrors).toEqual([]);
  expect(report.pagesScanned).toBeGreaterThanOrEqual(5);
  const text = JSON.stringify(report.changes);
  expect(text).not.toContain("All Items");
  expect(text).not.toContain("Reset App State");
  expect(report.changes).toEqual([]);
});

test("a really removed element is still reported (the fix is not blind)", async () => {
  site.setRelease("v2");
  try {
    const { report } = await scan();
    expect(report.changes.some((c) => c.kind === "removed" && c.page === "/cart.html" && c.description.includes("Checkout"))).toBe(true);
    expect(JSON.stringify(report.changes)).not.toContain("All Items");
  } finally {
    site.setRelease("v1");
  }
});
