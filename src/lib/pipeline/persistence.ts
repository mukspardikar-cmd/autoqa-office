import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/** Root for run artefacts (git-ignored). Override with AUTOQA_RUNS_DIR. */
export function runsDir(): string {
  return process.env.AUTOQA_RUNS_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), "runs");
}

/**
 * Best-effort JSON artefact writer: runs/<runId>/<relative>. Persistence must
 * never break the pipeline, so failures are swallowed (and reported as false).
 */
export async function saveRunArtifact(runId: string, relative: string, data: unknown): Promise<boolean> {
  if (!/^[a-f0-9-]{36}$/i.test(runId) || relative.includes("..")) return false;
  try {
    const file = path.join(runsDir(), runId, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data, null, 2), "utf8");
    return true;
  } catch {
    return false;
  }
}
