/**
 * Minimal JSON-Schema subset used for LLM structured output.
 * One definition serves two purposes:
 *   1. `toProviderSchema()` → sent to Gemini / OpenAI / Anthropic (strict-mode friendly:
 *      every property required, additionalProperties:false, no unsupported keywords).
 *   2. `validate()` → checks the model's reply, including the local-only
 *      constraints (minItems, maxItems, minLength, maxLength, pattern).
 */

export type Schema =
  | { type: "string"; description?: string; enum?: readonly string[]; minLength?: number; maxLength?: number; pattern?: string }
  | { type: "integer" | "number"; description?: string; minimum?: number; maximum?: number }
  | { type: "boolean"; description?: string }
  | { type: "array"; description?: string; items: Schema; minItems?: number; maxItems?: number }
  | { type: "object"; description?: string; properties: Record<string, Schema> };

export const s = {
  str: (description?: string, extra: Partial<Extract<Schema, { type: "string" }>> = {}): Schema => ({ type: "string", description, ...extra }),
  enm: (values: readonly string[], description?: string): Schema => ({ type: "string", enum: values, description }),
  int: (description?: string, extra: { minimum?: number; maximum?: number } = {}): Schema => ({ type: "integer", description, ...extra }),
  bool: (description?: string): Schema => ({ type: "boolean", description }),
  arr: (items: Schema, description?: string, extra: { minItems?: number; maxItems?: number } = {}): Schema => ({ type: "array", items, description, ...extra }),
  obj: (properties: Record<string, Schema>, description?: string): Schema => ({ type: "object", properties, description }),
};

const LOCAL_ONLY = new Set(["minItems", "maxItems", "minLength", "maxLength", "pattern", "minimum", "maximum"]);

/** Strict-mode-compatible JSON Schema for the provider APIs. */
export function toProviderSchema(schema: Schema): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (v === undefined || LOCAL_ONLY.has(k)) continue;
    if (k === "items") out.items = toProviderSchema(v as Schema);
    else if (k === "properties") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, Schema>)) props[pk] = toProviderSchema(pv);
      out.properties = props;
    } else out[k] = v;
  }
  if (schema.type === "object") {
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  return out;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export function validate(schema: Schema, value: unknown, path = "$"): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const fail = (message: string) => issues.push({ path, message });
  switch (schema.type) {
    case "string":
      if (typeof value !== "string") return [{ path, message: `expected string, got ${kind(value)}` }];
      if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(", ")}`);
      if (schema.minLength !== undefined && value.trim().length < schema.minLength) fail(`shorter than ${schema.minLength}`);
      if (schema.maxLength !== undefined && value.length > schema.maxLength) fail(`longer than ${schema.maxLength}`);
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail(`does not match ${schema.pattern}`);
      break;
    case "integer":
    case "number":
      if (typeof value !== "number" || Number.isNaN(value)) return [{ path, message: `expected number, got ${kind(value)}` }];
      if (schema.type === "integer" && !Number.isInteger(value)) fail("expected integer");
      if (schema.minimum !== undefined && value < schema.minimum) fail(`below ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) fail(`above ${schema.maximum}`);
      break;
    case "boolean":
      if (typeof value !== "boolean") fail(`expected boolean, got ${kind(value)}`);
      break;
    case "array":
      if (!Array.isArray(value)) return [{ path, message: `expected array, got ${kind(value)}` }];
      if (schema.minItems !== undefined && value.length < schema.minItems) fail(`needs at least ${schema.minItems} items`);
      if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`allows at most ${schema.maxItems} items`);
      value.forEach((v, i) => issues.push(...validate(schema.items, v, `${path}[${i}]`)));
      break;
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return [{ path, message: `expected object, got ${kind(value)}` }];
      const obj = value as Record<string, unknown>;
      for (const [k, sub] of Object.entries(schema.properties)) {
        if (!(k in obj)) issues.push({ path: `${path}.${k}`, message: "is required" });
        else issues.push(...validate(sub, obj[k], `${path}.${k}`));
      }
      break;
    }
  }
  return issues;
}

function kind(v: unknown): string {
  return v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
}

export function formatIssues(issues: ValidationIssue[], max = 5): string {
  const shown = issues.slice(0, max).map((i) => `${i.path} ${i.message}`);
  return shown.join("; ") + (issues.length > max ? `; …${issues.length - max} more` : "");
}
