/**
 * Controlled execution of a GENERATED Playwright project in a child process.
 *  - Only runs a project whose files match the generation manifest (no user code).
 *  - Minimal, allow-listed environment: the app's API keys never reach the test process.
 *  - Credentials are passed as env vars only to the child, and scrubbed from all output.
 *  - Hard timeout, one suite at a time per server.
 * Server-only.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

export interface RawTestEvent {
  type: "test";
  title: string;
  file: string;
  tags: string[];
  status: "passed" | "failed" | "timedOut" | "skipped" | "interrupted";
  expected: string;
  durationMs: number;
  error: string | null;
  skipReason: string | null;
  fixme: boolean;
  healed: string[];
  healing: unknown;
  diagnosis: { category?: string } | null;
}

export interface RunOutcome {
  status: "passed" | "failed" | "timedout" | "interrupted" | "error";
  durationMs: number;
  tests: RawTestEvent[];
  /** Scrubbed tail of stdout/stderr for diagnostics. */
  outputTail: string;
  exitCode: number | null;
  message: string | null;
}

export interface RunOptions {
  projectDir: string;
  reportDir: string;
  grep?: string;
  grepInvert?: string;
  credentials?: { username: string; password: string } | null;
  storageState?: unknown | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  onTest?: (t: RawTestEvent) => void;
  onLine?: (line: string) => void;
}

const ENV_ALLOW = [
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "SystemRoot",
  "SYSTEMROOT",
  "windir",
  "TEMP",
  "TMP",
  "TMPDIR",
  "APPDATA",
  "LOCALAPPDATA",
  "PROGRAMDATA",
  "ComSpec",
  "PATHEXT",
  "LANG",
  "LC_ALL",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "DISPLAY",
  "PLAYWRIGHT_BROWSERS_PATH",
  "AUTOQA_PRIMARY_TIMEOUT_MS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
];

/** Locate the Playwright Test CLI of the app installation. */
export function findPlaywrightCli(root = /* turbopackIgnore: true */ process.cwd()): string | null {
  for (const rel of ["node_modules/@playwright/test/cli.js", "node_modules/playwright/cli.js"]) {
    const p = path.join(/* turbopackIgnore: true */ root, rel);
    if (existsSync(p)) return p;
  }
  return null;
}

export function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 3) out = out.split(s).join("•••");
  return out;
}

let active = 0;
const MAX_ACTIVE = Math.max(1, Number(process.env.AUTOQA_MAX_CONCURRENT_SUITES) || 1);

export function runnerBusy(): boolean {
  return active >= MAX_ACTIVE;
}

export async function runPlaywright(opts: RunOptions): Promise<RunOutcome> {
  const started = Date.now();
  const cli = findPlaywrightCli();
  if (!cli) {
    return { status: "error", durationMs: 0, tests: [], outputTail: "", exitCode: null, message: "Playwright Test is not installed in this app (npm install, then npx playwright install chromium)." };
  }
  if (active >= MAX_ACTIVE) {
    return { status: "error", durationMs: 0, tests: [], outputTail: "", exitCode: null, message: "Another suite is already running on this server — try again when it finishes." };
  }
  active++;
  const secrets = [opts.credentials?.username ?? "", opts.credentials?.password ?? ""];
  let stateFile: string | null = null;
  try {
    const env: Record<string, string> = {};
    for (const k of ENV_ALLOW) if (process.env[k] !== undefined) env[k] = process.env[k]!;
    Object.assign(env, {
      CI: "1",
      FORCE_COLOR: "0",
      NODE_PATH: path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules"),
      PLAYWRIGHT_HTML_OPEN: "never",
      AUTOQA_REPORT_DIR: opts.reportDir,
    });
    if (opts.credentials) {
      env.AUTOQA_USERNAME = opts.credentials.username;
      env.AUTOQA_PASSWORD = opts.credentials.password;
    }
    if (opts.storageState) {
      const dir = path.join(os.tmpdir(), "autoqa-state");
      await mkdir(dir, { recursive: true });
      stateFile = path.join(dir, `${randomUUID()}.json`);
      await writeFile(stateFile, JSON.stringify(opts.storageState), { encoding: "utf8", mode: 0o600 });
      await chmod(stateFile, 0o600).catch(() => undefined);
      env.AUTOQA_STORAGE_STATE = stateFile;
    }
    await rm(opts.reportDir, { recursive: true, force: true });

    const args = [cli, "test", "--config", path.join(opts.projectDir, "playwright.config.ts")];
    if (opts.grep) args.push("--grep", opts.grep);
    if (opts.grepInvert) args.push("--grep-invert", opts.grepInvert);

    const child = spawn(process.execPath, args, { cwd: opts.projectDir, env: env as NodeJS.ProcessEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const tests: RawTestEvent[] = [];
    let tail = "";
    let buf = "";
    let timedOut = false;
    let aborted = false;
    const handleLine = (raw: string) => {
      const line = scrub(raw.replace(/\u001b\[[0-9;]*m/g, ""), secrets);
      if (line.startsWith("AUTOQA_EVENT ")) {
        try {
          const ev = JSON.parse(line.slice("AUTOQA_EVENT ".length));
          if (ev.type === "test") {
            tests.push(ev as RawTestEvent);
            opts.onTest?.(ev as RawTestEvent);
          }
        } catch {
          /* ignore malformed line */
        }
        return;
      }
      tail = (tail + line + "\n").slice(-6000);
      if (line.trim()) opts.onLine?.(line);
    };
    const onData = (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        handleLine(buf.slice(0, i).replace(/\r$/, ""));
        buf = buf.slice(i + 1);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);

    const timeoutMs = opts.timeoutMs ?? (Number(process.env.AUTOQA_SUITE_TIMEOUT_MS) || 15 * 60_000);
    const kill = () => {
      if (child.exitCode === null) child.kill(process.platform === "win32" ? undefined : "SIGTERM");
      setTimeout(() => child.exitCode === null && child.kill("SIGKILL"), 5000).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const onAbort = () => {
      aborted = true;
      kill();
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    const exitCode = await new Promise<number | null>((resolve) => {
      child.on("error", () => resolve(null));
      child.on("close", (code) => resolve(code));
    });
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
    if (buf) handleLine(buf);

    const failed = tests.some((t) => t.status !== "skipped" && t.status !== t.expected);
    let status: RunOutcome["status"] = timedOut ? "timedout" : aborted ? "interrupted" : failed || exitCode !== 0 ? "failed" : "passed";
    let message: string | null = timedOut ? `Suite stopped after ${Math.round(timeoutMs / 1000)}s (AUTOQA_SUITE_TIMEOUT_MS).` : null;
    if (!timedOut && exitCode !== 0 && tests.length === 0) {
      status = "error";
      message = /Executable doesn't exist|browserType\.launch/i.test(tail)
        ? "Chromium is not installed for Playwright — run: npx playwright install chromium"
        : /No tests found/i.test(tail)
          ? "No tests matched."
          : "Playwright exited before running any test — see the output below.";
      if (/No tests found/i.test(tail)) status = "passed";
    }
    return { status, durationMs: Date.now() - started, tests, outputTail: tail, exitCode, message };
  } finally {
    active--;
    if (stateFile) await rm(stateFile, { force: true }).catch(() => undefined);
  }
}
