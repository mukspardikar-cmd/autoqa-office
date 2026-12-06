/**
 * REST adapters for Gemini, OpenAI and Anthropic structured (JSON-schema) output.
 * Plain fetch — no SDK dependencies. API keys travel only in request headers.
 */
import type { LlmConfig, ProviderId } from "./config";
import { redactSecrets } from "./config";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type LlmErrorCode =
  | "auth"
  | "rate_limit" // 429
  | "unavailable" // 503 — model overloaded / "high demand"
  | "model"
  | "bad_request"
  | "server" // other 5xx
  | "network"
  | "timeout" // client-side timeout or HTTP 408
  | "refusal"
  | "truncated"
  | "bad_response";

/** Transient HTTP statuses worth retrying (per Gemini troubleshooting guidance: 408, 429, 5xx except 501/505). */
export const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    readonly status?: number,
    /** Server-suggested wait (Retry-After header or google.rpc.RetryInfo). */
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
  get retryable(): boolean {
    if (this.status !== undefined && this.code !== "bad_response" && this.code !== "truncated") return RETRYABLE_STATUS.has(this.status);
    return ["rate_limit", "unavailable", "server", "network", "timeout", "bad_response", "truncated"].includes(this.code);
  }
  /**
   * Capacity-type failures where switching to a fallback model can help:
   * 503 overload, timeouts (client-side or 408) and 500/502/504.
   * NOT 429 quota, auth, unknown model, bad request, refusal or malformed replies —
   * those must surface as errors instead of being masked by another model.
   */
  get capacity(): boolean {
    if (this.code === "unavailable" || this.code === "timeout") return true;
    return this.code === "server" && this.status !== undefined && [500, 502, 504].includes(this.status);
  }
}

export interface ProviderRequest {
  system: string;
  prompt: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  maxOutputTokens: number;
}

type Adapter = (cfg: LlmConfig, req: ProviderRequest, fetchImpl: FetchLike, signal: AbortSignal) => Promise<string>;

// ------------------------------------------------------------------ helpers

async function post(url: string, headers: Record<string, string>, body: unknown, fetchImpl: FetchLike, signal: AbortSignal, cfg: LlmConfig): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    const err = e as Error;
    if (err.name === "TimeoutError" || err.name === "AbortError") throw new LlmError("timeout", `Request timed out after ${Math.round(cfg.timeoutMs / 1000)}s.`);
    throw new LlmError("network", redactSecrets(`Network error contacting ${new URL(url).host}: ${err.message}`, cfg.apiKey));
  }
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    // The timeout can also fire while the body is still downloading: report it as a timeout,
    // not as a malformed reply (which would skip the fallback model and mislead the retry prompt).
    if (signal.aborted || (e as Error).name === "TimeoutError" || (e as Error).name === "AbortError") {
      throw new LlmError("timeout", `Request timed out after ${Math.round(cfg.timeoutMs / 1000)}s (while reading the response).`);
    }
    throw new LlmError("network", redactSecrets(`Connection dropped while reading the response from ${new URL(url).host}: ${(e as Error).message}`, cfg.apiKey));
  }
  if (!res.ok) throw httpError(res.status, text, cfg, res.headers);
  try {
    return JSON.parse(text);
  } catch {
    throw new LlmError("bad_response", "Provider returned a non-JSON HTTP body.");
  }
}

/** Parse "Retry-After: 7" / HTTP-date, or google.rpc.RetryInfo { retryDelay: "3.5s" }. */
export function parseRetryAfter(headers: Headers | undefined, body: unknown, now = Date.now()): number | undefined {
  const h = headers?.get("retry-after");
  if (h) {
    const secs = Number(h);
    if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
    const at = Date.parse(h);
    if (!Number.isNaN(at)) return Math.max(0, at - now);
  }
  const details = (body as { error?: { details?: { "@type"?: string; retryDelay?: string }[] } })?.error?.details;
  const info = Array.isArray(details) ? details.find((d) => d?.["@type"]?.endsWith("google.rpc.RetryInfo")) : undefined;
  const m = info?.retryDelay?.match(/^(\d+(?:\.\d+)?)s$/);
  return m ? Math.round(parseFloat(m[1]) * 1000) : undefined;
}

function httpError(status: number, body: string, cfg: LlmConfig, headers?: Headers): LlmError {
  let detail = "";
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(body);
    const j = parsed as { error?: { message?: string } | string; message?: string };
    detail = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message ?? "");
  } catch {
    detail = body.slice(0, 200);
  }
  const retryAfterMs = parseRetryAfter(headers, parsed);
  detail = redactSecrets(detail, cfg.apiKey).slice(0, 300);
  const msg = `HTTP ${status}${detail ? `: ${detail}` : ""}`;
  if (status === 401 || status === 403) return new LlmError("auth", `Authentication failed — check the API key. (${msg})`, status);
  if (status === 404) return new LlmError("model", `Model "${cfg.model}" not found or not available to this key. (${msg})`, status);
  if (status === 408) return new LlmError("timeout", `Provider request timeout. (${msg})`, status, retryAfterMs);
  if (status === 429) return new LlmError("rate_limit", `Rate limit / quota exceeded. (${msg})`, status, retryAfterMs);
  if (status === 503) return new LlmError("unavailable", `Model "${cfg.model}" is temporarily unavailable / overloaded. (${msg})`, status, retryAfterMs);
  if (status >= 500) return new LlmError("server", `Provider server error. (${msg})`, status, retryAfterMs);
  return new LlmError("bad_request", `Request rejected. (${msg})`, status);
}

// ------------------------------------------------------------------ Gemini

const gemini: Adapter = async (cfg, req, fetchImpl, signal) => {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
  const headers = { "x-goog-api-key": cfg.apiKey ?? "" };
  const base = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: [{ role: "user", parts: [{ text: req.prompt }] }],
  };
  // Gemini 3+ thinks at "high" by default, which can push large structured extractions past the
  // timeout. Extraction/mapping needs little reasoning, so a lower thinkingLevel cuts latency.
  const thinking = cfg.geminiThinkingLevel && /^gemini-[3-9]/.test(cfg.model) ? { thinkingConfig: { thinkingLevel: cfg.geminiThinkingLevel } } : {};
  // Current REST shape (generationConfig.responseFormat.text); older deployments use responseMimeType + responseJsonSchema.
  const format = { responseFormat: { text: { mimeType: "APPLICATION_JSON", schema: req.jsonSchema } } };
  const legacyFormat = { responseMimeType: "application/json", responseJsonSchema: req.jsonSchema };
  // Google: "For all Gemini 3 models, we strongly recommend keeping the temperature parameter at its
  // default value of 1.0" — lower values may cause looping (long, timeout-prone generations).
  const gemini3Plus = /^gemini-[3-9]/.test(cfg.model);
  const temperature = gemini3Plus ? {} : { temperature: 0.2 };
  const body = (fmt: object, think: object) => ({ ...base, generationConfig: { ...temperature, maxOutputTokens: req.maxOutputTokens, ...fmt, ...think } });

  let data: unknown;
  let fmt: object = format;
  let think: object = thinking;
  for (let i = 0; ; i++) {
    try {
      data = await post(url, headers, body(fmt, think), fetchImpl, signal, cfg);
      break;
    } catch (e) {
      if (!(e instanceof LlmError) || e.code !== "bad_request" || i >= 2) throw e;
      if ("thinkingConfig" in think && /thinking/i.test(e.message)) think = {}; // model doesn't accept thinkingLevel
      else if (fmt === format && /responseFormat|unknown name|invalid json payload/i.test(e.message)) fmt = legacyFormat;
      else throw e;
    }
  }
  const d = data as {
    promptFeedback?: { blockReason?: string };
    candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  };
  if (d.promptFeedback?.blockReason) throw new LlmError("refusal", `Gemini blocked the prompt (${d.promptFeedback.blockReason}).`);
  const cand = d.candidates?.[0];
  if (!cand) throw new LlmError("bad_response", "Gemini returned no candidates.");
  if (cand.finishReason === "MAX_TOKENS") throw new LlmError("truncated", "Gemini output was truncated (MAX_TOKENS).");
  if (cand.finishReason && ["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"].includes(cand.finishReason)) {
    throw new LlmError("refusal", `Gemini stopped generation (${cand.finishReason}).`);
  }
  const text = (cand.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  if (!text.trim()) throw new LlmError("bad_response", "Gemini returned an empty response.");
  return text;
};

// ------------------------------------------------------------------ OpenAI

const openai: Adapter = async (cfg, req, fetchImpl, signal) => {
  const data = (await post(
    "https://api.openai.com/v1/chat/completions",
    { authorization: `Bearer ${cfg.apiKey ?? ""}` },
    {
      model: cfg.model,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.prompt },
      ],
      max_completion_tokens: req.maxOutputTokens,
      response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: req.jsonSchema } },
    },
    fetchImpl,
    signal,
    cfg,
  )) as { choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] };
  const choice = data.choices?.[0];
  if (!choice) throw new LlmError("bad_response", "OpenAI returned no choices.");
  if (choice.message?.refusal) throw new LlmError("refusal", `OpenAI refused: ${choice.message.refusal.slice(0, 200)}`);
  if (choice.finish_reason === "length") throw new LlmError("truncated", "OpenAI output was truncated (length).");
  const text = choice.message?.content ?? "";
  if (!text.trim()) throw new LlmError("bad_response", "OpenAI returned an empty response.");
  return text;
};

// ------------------------------------------------------------------ Anthropic

const anthropic: Adapter = async (cfg, req, fetchImpl, signal) => {
  const data = (await post(
    "https://api.anthropic.com/v1/messages",
    { "x-api-key": cfg.apiKey ?? "", "anthropic-version": "2023-06-01" },
    {
      model: cfg.model,
      max_tokens: req.maxOutputTokens,
      system: req.system,
      messages: [{ role: "user", content: req.prompt }],
      output_config: { format: { type: "json_schema", schema: req.jsonSchema } },
    },
    fetchImpl,
    signal,
    cfg,
  )) as { stop_reason?: string; content?: { type: string; text?: string }[] };
  if (data.stop_reason === "refusal") throw new LlmError("refusal", "Anthropic model declined the request.");
  if (data.stop_reason === "max_tokens") throw new LlmError("truncated", "Anthropic output was truncated (max_tokens).");
  const text = (data.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  if (!text.trim()) throw new LlmError("bad_response", "Anthropic returned an empty response.");
  return text;
};

export const ADAPTERS: Record<ProviderId, Adapter> = { gemini, openai, anthropic };

export const PROVIDER_LABEL: Record<ProviderId, string> = { gemini: "Gemini", openai: "OpenAI", anthropic: "Anthropic" };
