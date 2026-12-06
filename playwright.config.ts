import { defineConfig, devices } from "@playwright/test";

/**
 * Unit + integration tests (no Next.js server needed).
 *   npm test                  → unit + integration (integration launches real Chromium against a local fixture site)
 *   npm run test:live         → real exploration of https://www.saucedemo.com (needs internet)
 *   npm run test:e2e          → dashboard E2E (playwright.e2e.config.ts, starts `next dev`)
 * One-time: npx playwright install chromium
 */
export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  reporter: [["list"]],
  projects: [
    { name: "unit", testMatch: /unit\/.*\.spec\.ts/ },
    { name: "integration", testMatch: /integration\/.*\.spec\.ts/, timeout: 120_000, use: { ...devices["Desktop Chrome"] } },
    { name: "live", testMatch: /live\/.*\.spec\.ts/, timeout: 240_000, use: { ...devices["Desktop Chrome"] } },
  ],
});
