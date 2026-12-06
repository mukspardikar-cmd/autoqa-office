/**
 * Script generation service: approved cases → action plans → rendered project on disk.
 * Server-only.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ExplorationResult, GeneratedFile, Requirement, TestCase } from "@/lib/pipeline/types";
import type { TestPlan } from "./model";
import { renderProject, type RenderedProject } from "./render";

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Source of the self-contained scoring module, copied verbatim into each generated project. */
export async function loadScoringSource(): Promise<string> {
  const file = path.join(process.cwd(), "src", "lib", "healing", "scoring.ts");
  return readFile(file, "utf8");
}

export function manifestOf(files: GeneratedFile[]): Record<string, string> {
  return Object.fromEntries(files.map((f) => [f.path, sha256(f.content)]));
}

/** Write the project. Paths come from our own renderer; still refuse anything that escapes `dir`. */
export async function writeProject(dir: string, files: GeneratedFile[]): Promise<void> {
  await rm(dir, { recursive: true, force: true });
  for (const f of files) {
    const target = path.resolve(dir, f.path);
    if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`refusing to write outside the project: ${f.path}`);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, f.content, "utf8");
  }
}

/** Check that the files on disk are exactly the ones we generated (or patched ourselves). */
export async function verifyManifest(dir: string, manifest: Record<string, string>): Promise<string[]> {
  const bad: string[] = [];
  for (const [rel, hash] of Object.entries(manifest)) {
    const content = await readFile(path.join(dir, rel), "utf8").catch(() => null);
    if (content === null || sha256(content) !== hash) bad.push(rel);
  }
  return bad;
}

export function render(args: {
  baseUrl: string;
  requirements: Requirement[];
  cases: TestCase[];
  plans: TestPlan[];
  exploration: ExplorationResult;
  scoringSource: string;
  generatedBy: string;
}): RenderedProject {
  return renderProject(args);
}
