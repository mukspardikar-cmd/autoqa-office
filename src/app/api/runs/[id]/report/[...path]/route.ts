import { readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { runsDir } from "@/lib/pipeline/persistence";
import { getRun } from "@/lib/pipeline/run-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};
const LABELS = new Set(["suite", "regression-impacted", "regression-rest"]);

/** GET /api/runs/:id/report/<label>/<file> — Playwright HTML report of an execution (only for live runs). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; path: string[] }> }) {
  const { id, path: parts } = await params;
  const run = getRun(id);
  if (!run) return new Response("Not found", { status: 404 });
  const [label, ...rest] = parts;
  if (!LABELS.has(label) || rest.some((p) => p === ".." || p.includes("\\") || p.startsWith("."))) return new Response("Not found", { status: 404 });
  const root = path.join(runsDir(), run.id, "reports", label);
  const file = path.resolve(root, ...(rest.length ? rest : ["index.html"]));
  try {
    const realRoot = await realpath(root);
    const realFile = await realpath(file);
    if (!realFile.startsWith(realRoot + path.sep)) return new Response("Not found", { status: 404 });
    const data = await readFile(realFile);
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": TYPES[path.extname(realFile).toLowerCase()] ?? "application/octet-stream",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
