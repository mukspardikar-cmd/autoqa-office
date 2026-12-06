import { defineConfig, devices } from "@playwright/test";

/**
 * Dashboard E2E. Starts `next dev` with the LLM disabled (labelled fallback) and
 * explores a local fixture website, so it runs offline and deterministically.
 *   npx playwright install chromium   (once)
 *   npm run test:e2e
 */
const PORT = Number(process.env.PORT ?? 3100);

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: `npx next dev -p ${PORT}`,
        url: `http://localhost:${PORT}`,
        reuseExistingServer: true,
        timeout: 180_000,
        // Force the labelled fallback so the test never calls a paid API.
        env: { AUTOQA_MOCK_SPEED: "8", LLM_PROVIDER: "", GEMINI_API_KEY: "" },
      },
});
