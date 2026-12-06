import { createZip } from "@/lib/export/zip";
import { getRun } from "@/lib/pipeline/run-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/runs/:id/zip — the generated Playwright project (no credentials are ever in it). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run?.scripts) return Response.json({ error: "No generated scripts for this run." }, { status: 404 });
  const zip = createZip(run.scripts.info.files.map((f) => ({ path: `autoqa-tests/${f.path}`, content: f.content })));
  return new Response(new Blob([zip as BlobPart]), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="autoqa-playwright-tests.zip"',
      "cache-control": "no-store",
    },
  });
}
