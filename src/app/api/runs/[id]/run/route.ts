import { NextResponse } from "next/server";
import { runSuite } from "@/lib/pipeline/mock-pipeline";
import { getRun } from "@/lib/pipeline/run-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/runs/:id/run — execute the generated suite (mocked in Phase 1). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "The office is busy — wait for the current step to finish." }, { status: 409 });
  if (!run.events.some((e) => e.event.type === "artifacts")) {
    return NextResponse.json({ error: "Generate scripts before running the suite." }, { status: 409 });
  }
  void runSuite(run);
  return NextResponse.json({ ok: true });
}
