import { expect, test } from "@playwright/test";
import { backoffMs, createLlmClient, LlmError } from "@/lib/llm/client";
import { getLlmConfig, publicLlmStatus, redactSecrets, type LlmConfig } from "@/lib/llm/config";
import { parseRetryAfter, type FetchLike } from "@/lib/llm/providers";
import { s, toProviderSchema, validate } from "@/lib/llm/schema";

/** Loose JSON view of captured request bodies (test-only introspection). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

const KEY = "AQ.TEST_KEY_1234567890abcdefghijklmnop";
const schema = s.obj({ items: s.arr(s.obj({ name: s.str(undefined, { minLength: 2 }), level: s.enm(["P1", "P2"]) }), undefined, { minItems: 1 }) });
const good = { items: [{ name: "Login", level: "P1" }] };

const cfg = (provider: LlmConfig["provider"], over: Partial<LlmConfig> = {}): LlmConfig => ({
  provider,
  model: "test-model",
  apiKey: KEY,
  timeoutMs: 5_000,
  problem: null,
  ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const geminiReply = (data: unknown) => json({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(data) }] } }] });
const noSleep = async () => {};

test.describe("schema", () => {
  test("toProviderSchema is strict-mode friendly and drops local-only keywords", () => {
    const out = toProviderSchema(schema) as Loose;
    expect(out.required).toEqual(["items"]);
    expect(out.additionalProperties).toBe(false);
    expect(out.properties.items.minItems).toBeUndefined();
    expect(out.properties.items.items.required).toEqual(["name", "level"]);
    expect(out.properties.items.items.properties.name.minLength).toBeUndefined();
  });

  test("validate reports type, enum, required and length problems", () => {
    expect(validate(schema, good)).toEqual([]);
    const issues = validate(schema, { items: [{ name: "x", level: "P9" }, { level: "P1" }] });
    const text = issues.map((i) => `${i.path} ${i.message}`).join("\n");
    expect(text).toContain("$.items[0].name shorter than 2");
    expect(text).toContain("$.items[0].level must be one of P1, P2");
    expect(text).toContain("$.items[1].name is required");
    expect(validate(schema, { items: [] })[0].message).toContain("at least 1");
  });
});

test.describe("config", () => {
  test("missing key → problem, and public status never contains the key", () => {
    const c = getLlmConfig({ LLM_PROVIDER: "gemini" });
    expect(c.problem).toContain("GEMINI_API_KEY");
    const ok = getLlmConfig({ LLM_PROVIDER: "Gemini", GEMINI_API_KEY: KEY });
    expect(ok.problem).toBeNull();
    expect(ok.model).toBe("gemini-3.5-flash-lite"); // project default
    expect(JSON.stringify(publicLlmStatus(ok))).not.toContain(KEY);
    expect(getLlmConfig({}).problem).toContain("LLM_PROVIDER");
    expect(getLlmConfig({ LLM_PROVIDER: "cohere" }).problem).toContain("Unsupported");
    expect(getLlmConfig({ LLM_PROVIDER: "openai", OPENAI_API_KEY: "k", OPENAI_MODEL: "custom" }).model).toBe("custom");
  });

  test("redactSecrets removes keys and key-looking tokens", () => {
    const out = redactSecrets(`failed for ${KEY} and ?key=abc123 and Bearer abcdefghijklmnopqrstu and sk-abcdefghijklmnop1234`, KEY);
    expect(out).not.toContain(KEY);
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("abcdefghijklmnopqrstu");
    expect(out).not.toContain("sk-abcdefghijklmnop1234");
  });
});

test.describe("providers", () => {
  test("Gemini: key only in header, current responseFormat body, parsed + validated", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init });
      return geminiReply(good);
    };
    const llm = createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep });
    const res = await llm.generate<typeof good>({ task: "t", system: "sys", prompt: "p", schemaName: "x", schema });
    expect(res.data).toEqual(good);
    expect(calls[0].url).toContain("models/test-model:generateContent");
    expect(calls[0].url).not.toContain(KEY);
    expect((calls[0].init.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.generationConfig.responseFormat.text.mimeType).toBe("APPLICATION_JSON");
    expect(body.generationConfig.responseFormat.text.schema.required).toEqual(["items"]);
  });

  test("Gemini: falls back to legacy responseJsonSchema when the new field is rejected", async () => {
    const bodies: Loose[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.generationConfig.responseFormat) return json({ error: { message: 'Invalid JSON payload received. Unknown name "responseFormat"' } }, 400);
      return geminiReply(good);
    };
    const res = await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep }).generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema });
    expect(res.data).toEqual(good);
    expect(bodies[1].generationConfig.responseMimeType).toBe("application/json");
    expect(bodies[1].generationConfig.responseJsonSchema).toBeTruthy();
  });

  test("OpenAI: json_schema strict response_format; refusal is not retried", async () => {
    let body: Loose;
    const ok: FetchLike = async (_u, init) => {
      body = JSON.parse(String(init.body));
      expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
      return json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(good) } }] });
    };
    await createLlmClient({ config: cfg("openai"), fetchImpl: ok, sleep: noSleep }).generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema });
    expect(body.response_format.type).toBe("json_schema");
    expect(body.response_format.json_schema.strict).toBe(true);

    let n = 0;
    const refuse: FetchLike = async () => {
      n++;
      return json({ choices: [{ finish_reason: "stop", message: { content: null, refusal: "I can't help" } }] });
    };
    await expect(createLlmClient({ config: cfg("openai"), fetchImpl: refuse, sleep: noSleep }).generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema })).rejects.toMatchObject({ code: "refusal" });
    expect(n).toBe(1);
  });

  test("Anthropic: output_config.format json_schema; text block parsed", async () => {
    let body: Loose;
    const fetchImpl: FetchLike = async (_u, init) => {
      body = JSON.parse(String(init.body));
      expect((init.headers as Record<string, string>)["x-api-key"]).toBe(KEY);
      return json({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(good) }] });
    };
    const res = await createLlmClient({ config: cfg("anthropic"), fetchImpl, sleep: noSleep }).generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema });
    expect(res.data).toEqual(good);
    expect(body.output_config.format.type).toBe("json_schema");
  });
});

test.describe("client resilience", () => {
  test("malformed JSON then schema mismatch are retried with feedback, then succeed", async () => {
    const prompts: string[] = [];
    const replies = ["not json {", JSON.stringify({ items: [{ name: "x", level: "P7" }] }), JSON.stringify(good)];
    const fetchImpl: FetchLike = async (_u, init) => {
      prompts.push(JSON.parse(String(init.body)).contents[0].parts[0].text);
      return json({ candidates: [{ content: { parts: [{ text: replies[prompts.length - 1] }] } }] });
    };
    const retries: string[] = [];
    const res = await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep, onRetry: (_a, r) => retries.push(r) }).generate({ task: "t", system: "s", prompt: "BASE", schemaName: "x", schema });
    expect(res.attempts).toBe(3);
    expect(retries[0]).toContain("not valid JSON");
    expect(prompts[2]).toContain("previous reply was rejected");
  });

  test("401 is not retried and the key never appears in the error", async () => {
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n++;
      return json({ error: { message: `API key not valid: ${KEY}` } }, 401);
    };
    const err = await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep })
      .generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema })
      .catch((e: LlmError) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("auth");
    expect((err as LlmError).message).not.toContain(KEY);
    expect(n).toBe(1);
  });

  test("429 and network errors are retried up to maxAttempts", async () => {
    let n = 0;
    const fetchImpl: FetchLike = async () => {
      n++;
      if (n === 1) return json({ error: { message: "quota" } }, 429);
      if (n === 2) throw new TypeError("fetch failed");
      return geminiReply(good);
    };
    const res = await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep }).generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema });
    expect(res.attempts).toBe(3);
  });

  test("unconfigured client refuses to call the network", async () => {
    let called = false;
    const llm = createLlmClient({ config: cfg("gemini", { apiKey: null, problem: "GEMINI_API_KEY is missing" }), fetchImpl: async () => ((called = true), geminiReply(good)) });
    expect(llm.available).toBe(false);
    await expect(llm.generate({ task: "t", system: "s", prompt: "p", schemaName: "x", schema })).rejects.toThrow("GEMINI_API_KEY");
    expect(called).toBe(false);
  });
});

test.describe("reliability: timeouts, 503 and backoff", () => {
  const req = { task: "t", system: "s", prompt: "p", schemaName: "x", schema };
  const overloaded = (headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand. Please try again later.", status: "UNAVAILABLE" } }), { status: 503, headers });

  test("a request that exceeds timeoutMs is aborted, reported as a timeout and retried", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = (_u, init) => {
      calls++;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("aborted", "TimeoutError")));
      });
    };
    const waits: number[] = [];
    const err = await createLlmClient({ config: cfg("gemini", { timeoutMs: 50, maxAttempts: 3 }), fetchImpl, sleep: async (ms) => void waits.push(ms), random: () => 0 })
      .generate(req)
      .catch((e: LlmError) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).code).toBe("timeout");
    expect((err as LlmError).message).toContain("timed out");
    expect(calls).toBe(3);
    expect(waits).toHaveLength(2);
  });

  test("HTTP 503 'high demand' is retried with exponential backoff, then succeeds", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => (++calls <= 3 ? overloaded() : geminiReply(good));
    const waits: number[] = [];
    const reasons: string[] = [];
    const res = await createLlmClient({
      config: cfg("gemini"),
      fetchImpl,
      sleep: async (ms) => void waits.push(ms),
      random: () => 1, // upper end of the jitter window → deterministic
      onRetry: (_a, r) => reasons.push(r),
    }).generate<typeof good>(req);
    expect(res.data).toEqual(good);
    expect(res.attempts).toBe(4);
    expect(waits).toEqual([4_000, 8_000, 16_000]); // capacity base 4s, doubling
    expect(reasons[0]).toContain("temporarily unavailable");
    expect(reasons[0]).toContain("high demand");
  });

  test("jitter keeps waits between half and the full exponential step", () => {
    const e = new LlmError("unavailable", "x", 503);
    expect(backoffMs(1, e, () => 0)).toBe(2_000);
    expect(backoffMs(1, e, () => 1)).toBe(4_000);
    expect(backoffMs(3, e, () => 1)).toBe(16_000);
    expect(backoffMs(10, e, () => 1)).toBe(60_000); // capped
    expect(backoffMs(1, new LlmError("network", "x"), () => 1)).toBe(1_500);
  });

  test("Retry-After header and google.rpc.RetryInfo override the computed backoff", async () => {
    expect(parseRetryAfter(new Headers({ "retry-after": "7" }), null)).toBe(7_000);
    expect(parseRetryAfter(undefined, { error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "3.5s" }] } })).toBe(3_500);
    let calls = 0;
    const waits: number[] = [];
    const fetchImpl: FetchLike = async () => (++calls === 1 ? overloaded({ "retry-after": "7" }) : geminiReply(good));
    await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: async (ms) => void waits.push(ms), random: () => 1 }).generate(req);
    expect(waits).toEqual([7_000]);
  });

  test("persistent 503 fails with an error — never a fabricated success", async () => {
    let calls = 0;
    const fetchImpl: FetchLike = async () => (calls++, overloaded());
    const err = await createLlmClient({ config: cfg("gemini", { maxAttempts: 4 }), fetchImpl, sleep: noSleep, random: () => 0 })
      .generate(req)
      .catch((e: LlmError) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect(err).toMatchObject({ code: "unavailable", status: 503 });
    expect((err as LlmError).message).toContain("high demand");
    expect(calls).toBe(4);
  });

  test("only transient statuses are retried (408, 429, 500, 502, 503, 504)", async () => {
    for (const status of [408, 429, 500, 502, 503, 504]) {
      let calls = 0;
      const fetchImpl: FetchLike = async () => (++calls === 1 ? json({ error: { message: "x" } }, status) : geminiReply(good));
      const res = await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep }).generate(req);
      expect(res.attempts, `status ${status}`).toBe(2);
    }
    for (const status of [400, 401, 403, 404, 501]) {
      let calls = 0;
      const fetchImpl: FetchLike = async () => (calls++, json({ error: { message: "x" } }, status));
      await createLlmClient({ config: cfg("gemini"), fetchImpl, sleep: noSleep }).generate(req).catch(() => {});
      expect(calls, `status ${status}`).toBe(1);
    }
  });

  test("the total retry budget stops retries early", async () => {
    let t = 0;
    let calls = 0;
    const fetchImpl: FetchLike = async () => (calls++, overloaded());
    const err = await createLlmClient({
      config: cfg("gemini", { timeoutMs: 10_000, totalBudgetMs: 30_000, maxAttempts: 10 }),
      fetchImpl,
      now: () => t,
      sleep: async (ms) => void (t += ms),
      random: () => 1,
    })
      .generate(req)
      .catch((e: LlmError) => e);
    expect((err as LlmError).message).toContain("retry budget");
    expect(calls).toBeLessThan(10);
  });

  test("optional fallback model is used after the primary stays overloaded, and is reported", async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => (urls.push(url), url.includes("primary-model") ? overloaded() : geminiReply(good));
    const reasons: string[] = [];
    const res = await createLlmClient({
      config: cfg("gemini", { model: "primary-model", fallbackModel: "backup-lite", maxAttempts: 2 }),
      fetchImpl,
      sleep: noSleep,
      onRetry: (_a, r) => reasons.push(r),
    }).generate(req);
    expect(res.model).toBe("backup-lite");
    expect(urls.filter((u) => u.includes("primary-model"))).toHaveLength(2);
    expect(reasons.some((r) => r.includes("switching to fallback model backup-lite"))).toBe(true);
  });

  test("no fallback model is tried for auth errors", async () => {
    const urls: string[] = [];
    const fetchImpl: FetchLike = async (url) => (urls.push(url), json({ error: { message: "bad key" } }, 403));
    await createLlmClient({ config: cfg("gemini", { fallbackModel: "backup-lite" }), fetchImpl, sleep: noSleep }).generate(req).catch(() => {});
    expect(urls).toHaveLength(1);
  });

  test("Gemini 3 requests set thinkingLevel (default low) and drop it if the model rejects it", async () => {
    const bodies: Loose[] = [];
    const fetchImpl: FetchLike = async (_u, init) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.generationConfig.thinkingConfig) return json({ error: { message: "thinking_level is not supported for this model" } }, 400);
      return geminiReply(good);
    };
    await createLlmClient({ config: cfg("gemini", { model: "gemini-3.8-flash", geminiThinkingLevel: "low" }), fetchImpl, sleep: noSleep }).generate(req);
    expect(bodies[0].generationConfig.thinkingConfig).toEqual({ thinkingLevel: "low" });
    expect(bodies[1].generationConfig.thinkingConfig).toBeUndefined();
    expect(bodies[1].generationConfig.responseFormat).toBeTruthy();
    expect(getLlmConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k-123456" })).toMatchObject({ geminiThinkingLevel: "low", timeoutMs: 120_000, maxAttempts: 5 });
    expect(getLlmConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k-123456", GEMINI_THINKING_LEVEL: "default" }).geminiThinkingLevel).toBeNull();
  });
});

test.describe("fallback model (LLM_FALLBACK_MODEL)", () => {
  const req = { task: "t", system: "s", prompt: "p", schemaName: "x", schema };
  const PRIMARY = "gemini-3.8-flash";
  const BACKUP = "gemini-3.5-flash-lite";
  const overloaded = () => json({ error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } }, 503);
  const fbCfg = (over: Partial<LlmConfig> = {}) => cfg("gemini", { model: PRIMARY, fallbackModel: BACKUP, timeoutMs: 120_000, totalBudgetMs: 300_000, ...over });
  const modelOf = (url: string) => (url.includes(BACKUP) ? "backup" : "primary");

  test("primary 503 twice → switches early → fallback succeeds and is reported", async () => {
    const seen: string[] = [];
    const reasons: string[] = [];
    const llm = createLlmClient({
      config: fbCfg(),
      fetchImpl: async (url) => (seen.push(modelOf(url)), modelOf(url) === "primary" ? overloaded() : geminiReply(good)),
      sleep: noSleep,
      onRetry: (_a, r) => reasons.push(r),
    });
    const res = await llm.generate<typeof good>(req);
    expect(res).toMatchObject({ data: good, model: BACKUP, viaFallback: true, attempts: 3 });
    expect(seen).toEqual(["primary", "primary", "backup"]); // did not burn all 5 primary attempts
    expect(llm.lastUsed).toEqual({ provider: "gemini", model: BACKUP, viaFallback: true });
    expect(reasons.at(-1)).toContain(`switching to fallback model ${BACKUP}`);
  });

  test("primary 503 then a 120s timeout (the observed failure) → fallback succeeds within the budget", async () => {
    let t = 0;
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      seen.push(modelOf(url));
      if (modelOf(url) === "backup") return geminiReply(good);
      if (seen.length === 1) return overloaded();
      t += 120_000; // simulated full timeout
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    };
    const res = await createLlmClient({ config: fbCfg(), fetchImpl, now: () => t, sleep: async (ms) => void (t += ms), random: () => 1 }).generate(req);
    expect(res.model).toBe(BACKUP);
    expect(seen).toEqual(["primary", "primary", "backup"]);
    expect(t).toBeLessThan(300_000);
  });

  test("budget is reserved for the fallback even when the primary keeps retrying", async () => {
    let t = 0;
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      seen.push(modelOf(url));
      if (modelOf(url) === "backup") return geminiReply(good);
      t += 60_000; // slow 503s
      return overloaded();
    };
    const res = await createLlmClient({
      config: fbCfg({ fallbackAfter: 10, maxAttempts: 10 }), // early switch disabled → reservation must kick in
      fetchImpl,
      now: () => t,
      sleep: async (ms) => void (t += ms),
      random: () => 1,
    }).generate(req);
    expect(res.model).toBe(BACKUP);
    expect(seen.at(-1)).toBe("backup");
    expect(seen.filter((m) => m === "primary").length).toBeLessThan(10);
  });

  for (const [status, label] of [
    [429, "quota / rate limit"],
    [401, "auth"],
    [403, "permission"],
    [404, "unknown model"],
    [400, "bad request"],
    [501, "not implemented"],
  ] as const) {
    test(`no fallback for ${status} (${label}) — the error surfaces`, async () => {
      const seen: string[] = [];
      const err = await createLlmClient({
        config: fbCfg({ maxAttempts: 2 }),
        fetchImpl: async (url) => (seen.push(modelOf(url)), json({ error: { message: "nope" } }, status)),
        sleep: noSleep,
      })
        .generate(req)
        .catch((e: LlmError) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect(seen).not.toContain("backup");
    });
  }

  test("no fallback for malformed / schema-invalid replies", async () => {
    const seen: string[] = [];
    await createLlmClient({
      config: fbCfg({ maxAttempts: 2 }),
      fetchImpl: async (url) => (seen.push(modelOf(url)), json({ candidates: [{ content: { parts: [{ text: "not json" }] } }] })),
      sleep: noSleep,
    })
      .generate(req)
      .catch(() => {});
    expect(seen).toEqual(["primary", "primary"]);
  });

  test("if the fallback model also fails, the error is thrown and nothing is marked as used", async () => {
    const llm = createLlmClient({ config: fbCfg({ maxAttempts: 2 }), fetchImpl: async () => overloaded(), sleep: noSleep });
    const err = await llm.generate(req).catch((e: LlmError) => e);
    expect(err).toMatchObject({ code: "unavailable" });
    expect((err as LlmError).message).toContain(BACKUP);
    expect(llm.lastUsed).toBeNull();
  });

  test("LLM_FALLBACK_MODEL / LLM_FALLBACK_AFTER are read from the environment; same-as-primary is ignored", () => {
    const env = { LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k-123456", GEMINI_MODEL: PRIMARY };
    expect(getLlmConfig({ ...env, LLM_FALLBACK_MODEL: BACKUP })).toMatchObject({ model: PRIMARY, fallbackModel: BACKUP, fallbackAfter: 2 });
    expect(getLlmConfig({ ...env, LLM_FALLBACK_MODEL: BACKUP, LLM_FALLBACK_AFTER: "3" }).fallbackAfter).toBe(3);
    expect(getLlmConfig({ ...env, LLM_FALLBACK_MODEL: PRIMARY }).fallbackModel).toBeNull();
    expect(getLlmConfig(env).fallbackModel).toBeNull();
    // Project default primary is Flash-Lite; a fallback equal to it is ignored (no self-fallback).
    const flashLite = getLlmConfig({ LLM_PROVIDER: "gemini", GEMINI_API_KEY: "k-123456", LLM_FALLBACK_MODEL: BACKUP });
    expect(flashLite).toMatchObject({ model: BACKUP, fallbackModel: null });
  });
});

test.describe("request-flow defects fixed in round 3", () => {
  const req = { task: "t", system: "s", prompt: "p", schemaName: "x", schema };
  /** 200 OK whose body never finishes — errors when the request is aborted (timeout mid-download). */
  const stalledBody = (init: RequestInit) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('{"candidates":['));
          init.signal?.addEventListener("abort", () => c.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")));
        },
      }),
      { status: 200 },
    );

  test("a timeout while the body is downloading is a timeout (capacity), not a malformed reply", async () => {
    const err = await createLlmClient({ config: cfg("gemini", { timeoutMs: 50, maxAttempts: 1 }), fetchImpl: async (_u, init) => stalledBody(init), sleep: noSleep })
      .generate(req)
      .catch((e: LlmError) => e);
    expect(err).toMatchObject({ code: "timeout" });
    expect((err as LlmError).message).toContain("while reading the response");
    expect((err as LlmError).capacity).toBe(true);
  });

  test("…and therefore triggers the fallback model", async () => {
    const seen: string[] = [];
    const res = await createLlmClient({
      config: cfg("gemini", { model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite", timeoutMs: 50, maxAttempts: 3 }),
      fetchImpl: async (url, init) => (seen.push(url.includes("lite") ? "backup" : "primary"), url.includes("lite") ? geminiReply(good) : stalledBody(init)),
      sleep: noSleep,
    }).generate(req);
    expect(res).toMatchObject({ model: "gemini-3.5-flash-lite", viaFallback: true });
    expect(seen).toEqual(["primary", "primary", "backup"]);
  });

  test("Gemini 3+ requests use the default temperature (1.0); older models keep 0.2", async () => {
    const temps: unknown[] = [];
    const fetchImpl: FetchLike = async (_u, init) => (temps.push(JSON.parse(String(init.body)).generationConfig.temperature), geminiReply(good));
    for (const model of ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"]) {
      await createLlmClient({ config: cfg("gemini", { model, geminiThinkingLevel: "low" }), fetchImpl, sleep: noSleep }).generate(req);
    }
    expect(temps).toEqual([undefined, undefined, 0.2]);
  });

  test("after a capacity switch, the next calls start on the fallback model until the cooldown ends", async () => {
    let t = 0;
    const seen: string[] = [];
    const llm = createLlmClient({
      config: cfg("gemini", { model: "gemini-3.8-flash", fallbackModel: "gemini-3.5-flash-lite", maxAttempts: 3 }),
      fetchImpl: async (url) => {
        const m = url.includes("lite") ? "backup" : "primary";
        seen.push(m);
        return m === "primary" ? json({ error: { message: "high demand" } }, 503) : geminiReply(good);
      },
      sleep: noSleep,
      now: () => t,
    });
    await llm.generate(req); // primary, primary, backup
    await llm.generate(req); // straight to backup (cooldown)
    expect(seen).toEqual(["primary", "primary", "backup", "backup"]);
    expect(llm.lastUsed).toEqual({ provider: "gemini", model: "gemini-3.5-flash-lite", viaFallback: true });
    t += 6 * 60_000; // cooldown over → primary is tried first again
    seen.length = 0;
    await llm.generate(req);
    expect(seen[0]).toBe("primary");
  });
});
