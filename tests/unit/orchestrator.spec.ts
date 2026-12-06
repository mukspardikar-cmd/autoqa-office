import { readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ExplorerError } from "@/lib/explorer/explorer";
import { createLlmClient } from "@/lib/llm/client";
import { runDiscovery } from "@/lib/pipeline/orchestrator";
import { createRun, type Run } from "@/lib/pipeline/run-store";
import type { PipelineEvent } from "@/lib/pipeline/types";
import { sourceLabel } from "@/components/workspace/TestCasesTab";
import { initialPipelineState, pipelineReducer } from "@/hooks/usePipeline";
import { EXPLORATION } from "../fixtures/exploration";

process.env.AUTOQA_RUNS_DIR = path.join(os.tmpdir(), "autoqa-test-runs");
const FRD = readFileSync(path.join(__dirname, "..", "..", "demo", "sample_saucedemo_frd.md"), "utf8");
const PASSWORD = "Sup3r-Secret-Pw";
const KEY = "AQ.test-key-should-never-leak-123456";

function newRun(): Run {
  return createRun(
    { targetUrl: "https://shop.test/", frdName: "frd.md", frdSize: FRD.length, frdFormat: "md", hasCredentials: true, hasStorageState: false },
    { kind: "file", name: "frd.md", format: "md", data: new TextEncoder().encode(FRD) },
    { credentials: { username: "standard_user", password: PASSWORD }, storageState: null },
  );
}
const events = (run: Run): PipelineEvent[] => run.events.map((e) => e.event);
const stages = (run: Run) => events(run).flatMap((e) => (e.type === "stage" ? [e.stage] : []));

test("no API key: labelled fallback end-to-end, real stage order, secrets never streamed", async () => {
  const run = newRun();
  let receivedCreds: unknown = null;
  const llm = createLlmClient({ config: { provider: "gemini", model: "gemini-3.8-flash", apiKey: null, timeoutMs: 5000, problem: "GEMINI_API_KEY is missing in the server environment (.env.local)." } });
  await runDiscovery(run, {
    llm,
    exploreImpl: async (opts) => {
      receivedCreds = opts.credentials;
      opts.onProgress?.({ message: "Navigating", fraction: 0.5, url: "https://shop.test/", title: "Shop" });
      return EXPLORATION;
    },
  });

  expect(stages(run)).toEqual(["intake", "analyzing", "exploring", "generating", "review"]);
  const ev = events(run);
  const ai = ev.find((e) => e.type === "ai-status");
  expect(ai).toMatchObject({ status: { mode: "fallback", provider: "gemini" } });
  expect(ev.find((e) => e.type === "requirements")).toMatchObject({ source: "fallback" });
  expect(ev.find((e) => e.type === "mapping")).toMatchObject({ result: { source: "fallback" } });
  const tcs = ev.find((e) => e.type === "testcases");
  expect(tcs).toMatchObject({ source: "fallback" });
  expect(ev.some((e) => e.type === "browser")).toBe(true);
  expect(ev.some((e) => e.type === "exploration")).toBe(true);
  expect(ev.at(-1)).toEqual({ type: "awaiting-approval" });
  expect(ev.some((e) => e.type === "log" && e.message.includes("DEMO FALLBACK"))).toBe(true);

  expect(receivedCreds).toEqual({ username: "standard_user", password: PASSWORD });
  const wire = JSON.stringify(run.events);
  expect(wire).not.toContain(PASSWORD);
  // Phase 3: kept in server memory only (to run the generated suite), never streamed or persisted.
  expect(run.secrets.credentials).toEqual({ username: "standard_user", password: PASSWORD });
  expect(JSON.stringify(readdirSync(path.join(process.env.AUTOQA_RUNS_DIR!, run.id), { recursive: true }).map((f) => { const p = path.join(process.env.AUTOQA_RUNS_DIR!, run.id, String(f)); try { return readFileSync(p, "utf8"); } catch { return ""; } }))).not.toContain(PASSWORD);
});

test("AI path: requirements, mapping and cases are labelled ai; the key never appears in events", async () => {
  const run = newRun();
  const replies: Record<string, unknown> = {
    frd_requirements: {
      requirements: [
        { sourceId: "REQ-01", title: "Login with valid credentials", description: "Users log in.", userFlows: [], businessRules: [], edgeCases: ["Empty username shows Epic sadface: Username is required"], acceptanceCriteria: ["Valid login opens Products"], priority: "P1" },
        { sourceId: "REQ-02", title: "Order confirmation", description: "Thank you page.", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: ["Shows Thank you for your order!"], priority: "P2" },
      ],
    },
    requirement_ui_mapping: {
      mappings: [
        { reqId: "REQ-01", status: "mapped", elementRefs: ["P1-E1", "P1-E2", "P1-E3"], pageRefs: ["P1"], rationale: "Login form observed." },
        { reqId: "REQ-02", status: "unmapped", elementRefs: [], pageRefs: [], rationale: "Checkout completion not observed." },
      ],
    },
    test_cases: {
      testCases: [
        { reqId: "REQ-01", title: "Valid login", type: "positive", priority: "P1", preconditions: "", steps: ["Enter Username", "Click Login"], expected: "Products page opens", elementRefs: ["P1-E1", "P1-E3"] },
        { reqId: "REQ-02", title: "Imaginary checkout", type: "positive", priority: "P2", preconditions: "", steps: ["x"], expected: "y", elementRefs: ["P1-E1"] },
        { reqId: "REQ-01", title: "Half-written", type: "negative", priority: "P2", preconditions: "", steps: [""], expected: "", elementRefs: ["P1-E1"] },
      ],
    },
  };
  const llm = createLlmClient({
    config: { provider: "openai", model: "gpt-test", apiKey: KEY, timeoutMs: 5000, problem: null },
    fetchImpl: async (_u, init) => {
      const name = JSON.parse(String(init.body)).response_format.json_schema.name as string;
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(replies[name]) } }] }));
    },
  });
  await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });
  const ev = events(run);
  expect(ev.find((e) => e.type === "ai-status")).toMatchObject({ status: { mode: "ai", provider: "openai", model: "gpt-test" } });
  expect(ev.find((e) => e.type === "requirements")).toMatchObject({ source: "ai" });
  const tcs = ev.find((e) => e.type === "testcases") as Extract<PipelineEvent, { type: "testcases" }>;
  expect(tcs.source).toBe("ai");
  expect(tcs.items.map((c) => c.title)).toEqual(["Valid login"]); // the case for the unmapped REQ-02 was rejected
  expect(ev.some((e) => e.type === "log" && /Rejected/.test(e.message))).toBe(true);
  expect(JSON.stringify(run.events)).not.toContain(KEY);
});

test("AI failure mid-run switches to the labelled fallback and says why", async () => {
  const run = newRun();
  const llm = createLlmClient({
    config: { provider: "gemini", model: "m", apiKey: KEY, timeoutMs: 5000, problem: null },
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: "bad key " + KEY } }), { status: 403 }),
    sleep: async () => {},
  });
  await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });
  const statuses = events(run).filter((e) => e.type === "ai-status") as Extract<PipelineEvent, { type: "ai-status" }>[];
  expect(statuses.at(-1)!.status.mode).toBe("fallback");
  expect(statuses.at(-1)!.status.reason).toContain("Authentication failed");
  expect(events(run).find((e) => e.type === "requirements")).toMatchObject({ source: "fallback" });
  expect(stages(run).at(-1)).toBe("review");
  expect(JSON.stringify(run.events)).not.toContain(KEY);
});

test("explorer failure ends in the error stage with a clear message", async () => {
  const run = newRun();
  const llm = createLlmClient({ config: { provider: null, model: "", apiKey: null, timeoutMs: 5000, problem: "LLM_PROVIDER is not set" } });
  await runDiscovery(run, {
    llm,
    exploreImpl: async () => {
      throw new ExplorerError("navigation", "Could not open https://shop.test/: net::ERR_NAME_NOT_RESOLVED");
    },
  });
  expect(stages(run).at(-1)).toBe("error");
  expect(events(run).find((e) => e.type === "error")).toMatchObject({ message: expect.stringContaining("ERR_NAME_NOT_RESOLVED") });
  expect(run.busy).toBe(false);
  expect(run.secrets.credentials).toBeNull();
});

test("corrupted FRD ends in the error stage", async () => {
  const run = createRun(
    { targetUrl: "https://shop.test/", frdName: "x.pdf", frdSize: 10, frdFormat: "pdf", hasCredentials: false, hasStorageState: false },
    { kind: "file", name: "x.pdf", format: "pdf", data: new TextEncoder().encode("not a pdf at all") },
    { credentials: null, storageState: null },
  );
  await runDiscovery(run, { llm: createLlmClient({ config: { provider: null, model: "", apiKey: null, timeoutMs: 5000, problem: "none" } }), exploreImpl: async () => EXPLORATION });
  expect(stages(run)).toEqual(["intake", "analyzing", "error"]);
  expect(events(run).find((e) => e.type === "error")).toMatchObject({ message: expect.stringContaining("not a valid PDF") });
});

test("persistent Gemini 503 → labelled fallback with the reason; nothing is marked as AI output", async () => {
  const run = newRun();
  let calls = 0;
  const llm = createLlmClient({
    config: { provider: "gemini", model: "gemini-3.8-flash", apiKey: KEY, timeoutMs: 5000, maxAttempts: 3, problem: null },
    fetchImpl: async () => {
      calls++;
      return new Response(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }), { status: 503 });
    },
    sleep: async () => {},
  });
  await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });
  const ev = events(run);
  const last = (ev.filter((e) => e.type === "ai-status") as Extract<PipelineEvent, { type: "ai-status" }>[]).at(-1)!;
  expect(last.status).toMatchObject({ mode: "fallback" });
  expect(last.status.reason).toContain("high demand");
  expect(calls).toBe(3); // retried, then gave up — later agents don't keep hammering the API
  for (const type of ["requirements", "testcases"] as const) expect(ev.find((e) => e.type === type)).toMatchObject({ source: "fallback" });
  expect(ev.find((e) => e.type === "mapping")).toMatchObject({ result: { source: "fallback" } });
  expect(stages(run).at(-1)).toBe("review");
  expect(JSON.stringify(run.events)).not.toContain(KEY);
});

test("primary model overloaded → fallback model output is labelled AI with the exact provider/model", async () => {
  const run = newRun();
  const replies: Record<string, unknown> = {
    frd_requirements: { requirements: [{ sourceId: "REQ-01", title: "Login with valid credentials", description: "d", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: ["Valid login opens Products"], priority: "P1" }] },
    requirement_ui_mapping: { mappings: [{ reqId: "REQ-01", status: "mapped", elementRefs: ["P1-E1", "P1-E3"], pageRefs: ["P1"], rationale: "Login form." }] },
    test_cases: { testCases: [{ reqId: "REQ-01", title: "Valid login", type: "positive", priority: "P1", preconditions: "", steps: ["Enter Username", "Click Login"], expected: "Products page opens", elementRefs: ["P1-E1", "P1-E3"] }] },
  };
  const llm = createLlmClient({
    config: { provider: "gemini", model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite", apiKey: KEY, timeoutMs: 5000, maxAttempts: 3, problem: null },
    fetchImpl: async (url, init) => {
      if (url.includes("gemini-3.8-flash")) return new Response(JSON.stringify({ error: { code: 503, message: "high demand" } }), { status: 503 });
      const body = JSON.parse(String(init.body));
      const props = Object.keys(body.generationConfig.responseFormat.text.schema.properties);
      const name = props.includes("requirements") ? "frd_requirements" : props.includes("mappings") ? "requirement_ui_mapping" : "test_cases";
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(replies[name]) }] } }] }));
    },
    sleep: async () => {},
  });
  await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });
  const ev = events(run);
  const label = "Gemini · gemini-3.5-flash-lite (fallback model)";
  expect(ev.find((e) => e.type === "requirements")).toMatchObject({ source: "ai", generatedBy: label });
  expect(ev.find((e) => e.type === "mapping")).toMatchObject({ result: { source: "ai", generatedBy: label } });
  expect(ev.find((e) => e.type === "testcases")).toMatchObject({ source: "ai", generatedBy: label });
  const statuses = ev.filter((e) => e.type === "ai-status") as Extract<PipelineEvent, { type: "ai-status" }>[];
  expect(statuses.at(-1)!.status).toMatchObject({ mode: "ai", model: "gemini-3.5-flash-lite", viaFallbackModel: true });
  expect(ev.some((e) => e.type === "log" && e.message.includes(`AI-generated by ${label}`))).toBe(true);
  expect(JSON.stringify(run.events)).not.toContain(KEY);
});

test("demo fallback output is never labelled as AI-generated", async () => {
  const run = newRun();
  await runDiscovery(run, { llm: createLlmClient({ config: { provider: "gemini", model: "m", apiKey: null, timeoutMs: 5000, problem: "GEMINI_API_KEY is missing" } }), exploreImpl: async () => EXPLORATION });
  for (const e of events(run)) {
    if (e.type === "requirements" || e.type === "testcases") expect(e).toMatchObject({ source: "fallback", generatedBy: null });
    if (e.type === "mapping") expect(e.result).toMatchObject({ source: "fallback", generatedBy: null });
    if (e.type === "log") expect(e.message).not.toMatch(/AI-generated by/);
  }
});

test.describe("exact observed failure: primary 503 → primary timeout → fallback", () => {
  const PRIMARY = "gemini-3.8-flash";
  const BACKUP = "gemini-3.5-flash-lite";
  const replies: Record<string, unknown> = {
    requirements: { requirements: [{ sourceId: "REQ-01", title: "Login with valid credentials", description: "d", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: ["Valid login opens Products"], priority: "P1" }] },
    mappings: { mappings: [{ reqId: "REQ-01", status: "mapped", elementRefs: ["P1-E1", "P1-E3"], pageRefs: ["P1"], rationale: "Login form." }] },
    testCases: { testCases: [{ reqId: "REQ-01", title: "Valid login", type: "positive", priority: "P1", preconditions: "", steps: ["Enter Username", "Click Login"], expected: "Products page opens", elementRefs: ["P1-E1", "P1-E3"] }] },
  };
  const replyFor = (init: RequestInit) => {
    const props = Object.keys(JSON.parse(String(init.body)).generationConfig.responseFormat.text.schema.properties);
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(replies[props[0]]) }] } }] }));
  };

  test("fallback output is labelled with the real model in events, logs and UI state; primary not retried per step", async () => {
    const run = newRun();
    const calls: string[] = [];
    const llm = createLlmClient({
      config: { provider: "gemini", model: PRIMARY, fallbackModel: BACKUP, apiKey: KEY, timeoutMs: 100, maxAttempts: 5, totalBudgetMs: 10_000, problem: null },
      fetchImpl: (url, init) => {
        const m = url.includes(BACKUP) ? "backup" : "primary";
        calls.push(m);
        if (m === "backup") return Promise.resolve(replyFor(init));
        if (calls.filter((c) => c === "primary").length === 1) {
          return Promise.resolve(new Response(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand." } }), { status: 503 }));
        }
        // second primary call hangs until the client's real AbortSignal timeout fires
        return new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
      },
      sleep: async () => {},
    });
    await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });

    expect(calls).toEqual(["primary", "primary", "backup", "backup", "backup"]); // cooldown: steps 2–3 go straight to the fallback
    const label = `Gemini · ${BACKUP} (fallback model)`;
    const ev = events(run);
    expect(ev.find((e) => e.type === "requirements")).toMatchObject({ source: "ai", generatedBy: label });
    expect(ev.find((e) => e.type === "mapping")).toMatchObject({ result: { source: "ai", generatedBy: label } });
    expect(ev.find((e) => e.type === "testcases")).toMatchObject({ source: "ai", generatedBy: label });
    expect(ev.some((e) => e.type === "log" && e.message.includes(`AI-generated by ${label}`))).toBe(true);

    // What the browser shows: replay the same events through the dashboard reducer.
    const ui = run.events.reduce((s, e) => pipelineReducer(s, { type: "event", e }), initialPipelineState);
    expect(ui.aiStatus).toMatchObject({ mode: "ai", provider: "gemini", model: BACKUP, viaFallbackModel: true });
    expect([ui.requirementsBy, ui.mappingBy, ui.testCasesBy]).toEqual([label, label, label]);
    expect(sourceLabel(ui.testCasesSource, ui.testCasesBy).text).toBe(`AI · ${label}`);
    expect(JSON.stringify(run.events)).not.toContain(KEY);
  });

  test("when the fallback model fails too, output is the labelled demo fallback — never AI", async () => {
    const run = newRun();
    const llm = createLlmClient({
      config: { provider: "gemini", model: PRIMARY, fallbackModel: BACKUP, apiKey: KEY, timeoutMs: 100, maxAttempts: 3, totalBudgetMs: 10_000, problem: null },
      fetchImpl: async () => new Response(JSON.stringify({ error: { code: 503, message: "high demand" } }), { status: 503 }),
      sleep: async () => {},
    });
    await runDiscovery(run, { llm, exploreImpl: async () => EXPLORATION });
    const ui = run.events.reduce((s, e) => pipelineReducer(s, { type: "event", e }), initialPipelineState);
    expect(ui.aiStatus?.mode).toBe("fallback");
    expect(ui.aiStatus?.reason).toContain(BACKUP);
    expect([ui.requirementsSource, ui.mappingSource, ui.testCasesSource]).toEqual(["fallback", "fallback", "fallback"]);
    expect([ui.requirementsBy, ui.mappingBy, ui.testCasesBy]).toEqual([null, null, null]);
    expect(sourceLabel(ui.testCasesSource, ui.testCasesBy).text).toBe("Demo fallback · not AI");
    expect(ui.logs.some((l) => /AI-generated by/.test(l.message))).toBe(false);
    expect(ui.logs.some((l) => l.message.includes("DEMO FALLBACK"))).toBe(true);
  });
});
