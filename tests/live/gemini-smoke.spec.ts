import { expect, test } from "@playwright/test";
import { createLlmClient } from "@/lib/llm/client";
import { getLlmConfig } from "@/lib/llm/config";
import { s } from "@/lib/llm/schema";
import { loadProjectEnv } from "./env";

/**
 * Cheapest possible LIVE check (2 tiny requests, ~100 output tokens each):
 * verifies the API key, both model IDs, the structured-output request format,
 * thinkingLevel handling and response parsing — separately for the primary and
 * the fallback model, with no automatic switching so each result is unambiguous.
 *   npx playwright test --project=live tests/live/gemini-smoke.spec.ts
 */
const ENV_REPORT = loadProjectEnv();
const base = getLlmConfig();
const schema = s.obj({ ok: s.bool(), word: s.str("A single English word.", { maxLength: 40 }) });

for (const role of ["primary", "fallback"] as const) {
  test(`${role} model answers a tiny structured-output request`, async () => {
    const model = role === "primary" ? base.model : base.fallbackModel;
    test.skip(base.problem !== null, `AI not configured: ${base.problem}`);
    test.skip(base.provider !== "gemini", "smoke test targets LLM_PROVIDER=gemini");
    test.skip(!model, "LLM_FALLBACK_MODEL is not set");
    test.setTimeout(base.timeoutMs * 2 + 30_000);
    console.log(`[env] ${ENV_REPORT}`);
    const llm = createLlmClient({
      config: { ...base, model: model!, fallbackModel: null, maxAttempts: 2 },
      onRetry: (a, r, w) => console.log(`[llm] attempt ${a}: ${r}${w ? ` — waiting ${Math.ceil(w / 1000)}s` : ""}`),
    });
    const started = Date.now();
    const res = await llm.generate<{ ok: boolean; word: string }>({
      task: "smoke",
      system: "Reply with JSON only.",
      prompt: 'Return {"ok": true, "word": "hello"}.',
      schemaName: "smoke",
      schema,
      maxOutputTokens: 2048,
    });
    console.log(`[llm] ${role} ${res.model}: ok=${res.data.ok} in ${Date.now() - started} ms after ${res.attempts} attempt(s)`);
    expect(res.model).toBe(model);
    expect(res.data.ok).toBe(true);
  });
}
