/**
 * Provider-independent structured generation with schema validation and retries.
 * Server-only module.
 */
import { getLlmConfig, redactSecrets, type LlmConfig } from "./config";
import { ADAPTERS, LlmError, PROVIDER_LABEL, type FetchLike } from "./providers";
import { formatIssues, toProviderSchema, validate, type Schema } from "./schema";

export { LlmError };

export interface StructuredRequest {
  /** Short task label for logs, e.g. "requirement extraction". */
  task: string;
  system: string;
  prompt: string;
  schemaName: string;
  schema: Schema;
  maxOutputTokens?: number;
  /** Extra semantic checks after schema validation; return problems (empty = OK). */
  check?: (data: unknown) => string[];
}

export interface StructuredResult<T> {
  data: T;
  provider: string;
  model: string;
  attempts: number;
  /** True when the configured fallback model produced the result. */
  viaFallback: boolean;
}

/** Which provider/model produced the most recent successful result (for labelling output). */
export interface LastUsed {
  provider: string;
  model: string;
  viaFallback: boolean;
}

export interface LlmClientOptions {
  config?: LlmConfig;
  fetchImpl?: FetchLike;
  /** Overrides config.maxAttempts (attempts per model). */
  maxAttempts?: number;
  /** Called before each wait/switch with a safe (redacted) reason and the wait in ms. */
  onRetry?: (attempt: number, reason: string, waitMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Test seam for jitter (0..1). */
  random?: () => number;
  /** Test seam for the clock. */
  now?: () => number;
}

export const BACKOFF = {
  /** First wait for overload / rate-limit errors (doubles each retry). */
  capacityBaseMs: 4_000,
  /** First wait for other transient errors. */
  baseMs: 1_500,
  capMs: 60_000,
  /** How long to prefer the fallback model after the primary was overloaded / timed out. */
  primaryCooldownMs: 5 * 60_000,
};

/** Exponential backoff with equal jitter; a server-suggested Retry-After wins (capped). */
export function backoffMs(attempt: number, err: LlmError, random: () => number = Math.random): number {
  if (err.retryAfterMs !== undefined) return Math.min(BACKOFF.capMs, Math.max(500, err.retryAfterMs));
  const base = err.code === "unavailable" || err.code === "rate_limit" ? BACKOFF.capacityBaseMs : BACKOFF.baseMs;
  const exp = Math.min(BACKOFF.capMs, base * 2 ** (attempt - 1));
  return Math.round(exp / 2 + (exp / 2) * random());
}

export function parseJsonText(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    throw new LlmError("bad_response", "Model reply was not valid JSON.");
  }
}

export function createLlmClient(opts: LlmClientOptions = {}) {
  const cfg = opts.config ?? getLlmConfig();
  const fetchImpl: FetchLike = opts.fetchImpl ?? ((input, init) => fetch(input, init));
  const maxAttempts = Math.max(1, opts.maxAttempts ?? cfg.maxAttempts ?? 5);
  const budgetMs = cfg.totalBudgetMs ?? 300_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now;

  const fallbackAfter = Math.max(1, cfg.fallbackAfter ?? 2);
  /** After the primary needed a capacity switch, later calls start on the fallback for this long. */
  const cooldownMs = BACKOFF.primaryCooldownMs;
  let primaryCooldownUntil = 0;
  const client = {
    config: cfg,
    /** Set after every successful generate(); null until then. */
    lastUsed: null as LastUsed | null,
    available: cfg.problem === null && cfg.provider !== null,
    label: cfg.provider ? `${PROVIDER_LABEL[cfg.provider]} · ${cfg.model}` : "none",

    /**
     * Never returns fabricated data: either a schema-valid reply from the provider,
     * or an LlmError after retries are exhausted.
     */
    async generate<T>(req: StructuredRequest): Promise<StructuredResult<T>> {
      if (!cfg.provider || cfg.problem) throw new LlmError("auth", cfg.problem ?? "No LLM provider configured.");
      const adapter = ADAPTERS[cfg.provider];
      const jsonSchema = toProviderSchema(req.schema);
      const started = now();
      const fb = cfg.fallbackModel ?? null;
      const preferFallback = fb !== null && started < primaryCooldownUntil;
      const models = fb ? (preferFallback ? [fb, cfg.model] : [cfg.model, fb]) : [cfg.model];
      if (preferFallback) opts.onRetry?.(0, `${cfg.model} was overloaded in the last ${Math.round(cooldownMs / 60_000)} min — starting with fallback model ${fb}`, 0);
      let lastError: LlmError | null = null;
      let total = 0;

      for (const [mi, model] of models.entries()) {
        const mcfg: LlmConfig = { ...cfg, model };
        const hasNext = mi + 1 < models.length;
        // Keep enough budget for at least one full attempt on the fallback model.
        const reserveMs = hasNext ? cfg.timeoutMs : 0;
        let capacityStreak = 0;
        let prompt = req.prompt;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          total++;
          try {
            const text = await adapter(
              mcfg,
              { system: req.system, prompt, schemaName: req.schemaName, jsonSchema, maxOutputTokens: req.maxOutputTokens ?? 16_000 },
              fetchImpl,
              AbortSignal.timeout(cfg.timeoutMs),
            );
            const data = parseJsonText(text);
            const issues = validate(req.schema, data);
            if (issues.length) throw new LlmError("bad_response", `Reply did not match the schema: ${formatIssues(issues)}`);
            const problems = req.check?.(data) ?? [];
            if (problems.length) throw new LlmError("bad_response", `Reply failed checks: ${problems.slice(0, 5).join("; ")}`);
            const viaFallback = model === fb;
            client.lastUsed = { provider: cfg.provider, model, viaFallback };
            return { data: data as T, provider: cfg.provider, model, attempts: total, viaFallback };
          } catch (e) {
            const err = e instanceof LlmError ? e : new LlmError("network", e instanceof Error ? e.message : String(e));
            lastError = new LlmError(err.code, redactSecrets(err.message, cfg.apiKey), err.status, err.retryAfterMs);
            capacityStreak = lastError.capacity ? capacityStreak + 1 : 0;
            if (!lastError.retryable || attempt === maxAttempts) break;
            if (hasNext && capacityStreak >= fallbackAfter) break; // switch models early instead of burning the budget
            const wait = backoffMs(attempt, lastError, random);
            if (now() - started + wait + cfg.timeoutMs + reserveMs > budgetMs) {
              if (hasNext && lastError.capacity) break; // leave the remaining budget to the fallback model
              lastError = new LlmError(lastError.code, `${lastError.message} (gave up after ${attempt} attempt(s): retry budget of ${Math.round(budgetMs / 1000)}s exhausted)`, lastError.status, lastError.retryAfterMs);
              break;
            }
            opts.onRetry?.(total, `${model}: ${lastError.message}`, wait);
            if (lastError.code === "bad_response") {
              prompt = `${req.prompt}\n\nYour previous reply was rejected: ${lastError.message.slice(0, 400)}\nReturn ONLY JSON that matches the schema exactly.`;
            }
            await sleep(wait);
          }
        }
        const next = models[mi + 1];
        if (!next || !lastError?.capacity) break; // fallback only for capacity failures
        if (now() - started + cfg.timeoutMs > budgetMs) {
          lastError = new LlmError(lastError.code, `${lastError.message} (fallback model ${next} not tried: retry budget exhausted)`, lastError.status, lastError.retryAfterMs);
          break;
        }
        if (model === cfg.model) primaryCooldownUntil = now() + cooldownMs;
        opts.onRetry?.(total, `${model} unavailable (${lastError.message.slice(0, 160)}) — switching to ${next === fb ? "fallback model" : "primary model"} ${next}`, 0);
      }
      throw lastError ?? new LlmError("bad_response", `${req.task} failed.`);
    },
  };
  return client;
}

export type LlmClient = ReturnType<typeof createLlmClient>;
