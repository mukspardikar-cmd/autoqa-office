/**
 * Server-only LLM configuration. API keys are read from process.env and never
 * leave the server: nothing here is imported by client components, and
 * `publicLlmStatus()` is the only shape that may be sent to the browser.
 */

export type ProviderId = "gemini" | "openai" | "anthropic";

export const DEFAULT_MODELS: Record<ProviderId, string> = {
  // Stable, low-latency Flash-Lite: in live checks it answered structured output in ~2.6 s,
  // while gemini-3.8-flash repeatedly timed out (120 s) / returned 503.
  gemini: "gemini-3.5-flash-lite",
  openai: "gpt-5.6",
  anthropic: "claude-sonnet-5-5",
};

const KEY_VARS: Record<ProviderId, string> = {
  gemini: "GEMINI_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
};

const MODEL_VARS: Record<ProviderId, string> = {
  gemini: "GEMINI_MODEL",
  openai: "OPENAI_MODEL",
  anthropic: "ANTHROPIC_MODEL",
};

export interface LlmConfig {
  provider: ProviderId | null;
  model: string;
  apiKey: string | null; // server-only
  /** Per-request timeout. */
  timeoutMs: number;
  /** Attempts per model (first try + retries). Default 5. */
  maxAttempts?: number;
  /** Upper bound for all attempts + backoff waits of one generate() call. Default 5 min. */
  totalBudgetMs?: number;
  /** Optional second model tried when the primary stays overloaded / times out (e.g. a Flash-Lite model). */
  fallbackModel?: string | null;
  /** Consecutive capacity failures on the primary before switching to fallbackModel. Default 2. */
  fallbackAfter?: number;
  /** Gemini 3+ thinking level ("minimal" | "low" | "medium" | "high"); null = provider default. */
  geminiThinkingLevel?: string | null;
  /** null when usable; otherwise a human-readable reason (never contains the key). */
  problem: string | null;
}

type Env = Record<string, string | undefined>;

export function getLlmConfig(env: Env = process.env): LlmConfig {
  const raw = (env.LLM_PROVIDER ?? "").trim().toLowerCase();
  const timeoutMs = Math.max(5_000, Number(env.LLM_TIMEOUT_MS) || 120_000);
  const maxAttempts = Math.min(10, Math.max(1, Number(env.LLM_MAX_ATTEMPTS) || 5));
  const totalBudgetMs = Math.max(timeoutMs, Number(env.LLM_TOTAL_BUDGET_MS) || 300_000);
  const fallbackModel = (env.LLM_FALLBACK_MODEL ?? "").trim() || null;
  const thinkingRaw = (env.GEMINI_THINKING_LEVEL ?? "low").trim().toLowerCase();
  const geminiThinkingLevel = ["minimal", "low", "medium", "high"].includes(thinkingRaw) ? thinkingRaw : null; // "default"/"" → omit
  if (!raw) {
    return { provider: null, model: "", apiKey: null, timeoutMs, problem: "LLM_PROVIDER is not set (expected gemini, openai or anthropic)." };
  }
  if (raw !== "gemini" && raw !== "openai" && raw !== "anthropic") {
    return { provider: null, model: "", apiKey: null, timeoutMs, problem: `Unsupported LLM_PROVIDER "${raw}" (expected gemini, openai or anthropic).` };
  }
  const provider = raw as ProviderId;
  const model = (env[MODEL_VARS[provider]] ?? "").trim() || DEFAULT_MODELS[provider];
  const apiKey = (env[KEY_VARS[provider]] ?? "").trim() || null;
  return {
    provider,
    model,
    apiKey,
    timeoutMs,
    maxAttempts,
    totalBudgetMs,
    fallbackModel: fallbackModel && fallbackModel !== model ? fallbackModel : null,
    fallbackAfter: Math.min(10, Math.max(1, Number(env.LLM_FALLBACK_AFTER) || 2)),
    geminiThinkingLevel,
    problem: apiKey ? null : `${KEY_VARS[provider]} is missing in the server environment (.env.local).`,
  };
}

export interface PublicLlmStatus {
  provider: ProviderId | "none";
  model: string;
  configured: boolean;
  problem: string | null;
}

/** Safe to send to the browser: no key material. */
export function publicLlmStatus(cfg: LlmConfig = getLlmConfig()): PublicLlmStatus {
  return { provider: cfg.provider ?? "none", model: cfg.model, configured: cfg.problem === null, problem: cfg.problem };
}

/** Remove any occurrence of the API key (and common key-looking tokens) from text. */
export function redactSecrets(text: string, ...secrets: (string | null | undefined)[]): string {
  let out = text;
  for (const sec of secrets) if (sec && sec.length >= 6) out = out.split(sec).join("[REDACTED]");
  return out
    .replace(/([?&](?:key|api_key|apikey)=)[^&\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{12,}/g, "$1[REDACTED]")
    .replace(/\b(sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|AQ\.[A-Za-z0-9_\-]{20,})\b/g, "[REDACTED]");
}
