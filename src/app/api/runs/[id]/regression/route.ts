import { NextResponse } from "next/server";
import { runRegression } from "@/lib/pipeline/mock-pipeline";
import { getRun } from "@/lib/pipeline/run-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/runs/:id/regression  { note?: string } — mocked in Phase 1. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "The office is busy — wait for the current step to finish." }, { status: 409 });
  if (!run.events.some((e) => e.event.type === "artifacts")) {
    return NextResponse.json({ error: "Generate scripts (a baseline) before running regression." }, { status: 409 });
  }
  const body: unknown = await req.json().catch(() => ({}));
  const note = typeof (body as { note?: unknown })?.note === "string" ? (body as { note: string }).note.slice(0, 2000) : "";
  void runRegression(run, note);
  return NextResponse.json({ ok: true });
}
