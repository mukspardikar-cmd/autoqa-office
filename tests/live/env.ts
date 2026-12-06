import { readFileSync } from "node:fs";
import path from "node:path";
import util from "node:util";
import { loadEnvConfig } from "@next/env";

const VARS = ["LLM_PROVIDER", "GEMINI_API_KEY", "GEMINI_MODEL", "LLM_FALLBACK_MODEL", "GEMINI_THINKING_LEVEL", "LLM_TIMEOUT_MS", "LLM_TOTAL_BUDGET_MS"] as const;
const ROOT = path.join(__dirname, "..", "..");

/**
 * Load .env* exactly like `next dev` does (development mode, so .env.local is included even
 * though test runners may set NODE_ENV=test). As in Next.js, values already present in the
 * process environment win. The report says where each setting came from by comparing the
 * effective value with the value parsed from the env files — values are never printed.
 */
export function loadProjectEnv(): string {
  const { loadedEnvFiles } = loadEnvConfig(ROOT, true, { info: () => {}, error: console.error });
  // @next/env skips parsing when a parent process already loaded the env, so parse the files here.
  const parseEnv = (util as unknown as { parseEnv?: (s: string) => Record<string, string> }).parseEnv;
  const fromFiles: Record<string, string> = {};
  if (parseEnv) {
    for (const f of [...loadedEnvFiles].reverse()) {
      try {
        Object.assign(fromFiles, parseEnv(readFileSync(path.resolve(ROOT, f.path), "utf8"))); // first file wins, like Next
      } catch {
        /* unreadable file — origin unknown */
      }
    }
  }
  const origin = VARS.filter((v) => process.env[v] !== undefined).map((v) => {
    if (!parseEnv) return `${v}=set (origin unknown on this Node version)`;
    if (!(v in fromFiles)) return `${v}=OS environment`;
    return `${v}=${process.env[v] === fromFiles[v] ? "env file" : "OS environment (differs from the .env file and takes precedence)"}`;
  });
  return `env files: ${loadedEnvFiles.map((f) => f.path).join(", ") || "none"} | ${origin.join(" | ") || "no LLM variables set"}`;
}
