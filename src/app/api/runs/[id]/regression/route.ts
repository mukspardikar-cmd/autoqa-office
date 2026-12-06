import { NextResponse } from "next/server";
import { runRegression } from "@/lib/pipeline/phase3";
import { getRun } from "@/lib/pipeline/run-store";
import { runnerBusy } from "@/lib/runner/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/runs/:id/regression  { note?: string } — baseline diff, impacted-first run, healing proposals. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "The office is busy — wait for the current step to finish." }, { status: 409 });
  if (!run.scripts || !run.exploration) {
    return NextResponse.json({ error: "Generate scripts (a baseline) before running regression." }, { status: 409 });
  }
  if (runnerBusy()) return NextResponse.json({ error: "Another suite is running on this server — try again when it finishes." }, { status: 409 });
  const body: unknown = await req.json().catch(() => ({}));
  const raw = (body as { note?: unknown })?.note;
  const note = typeof raw === "string" ? raw.replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, 2000) : "";
  run.busy = true;
  void runRegression(run, note);
  return NextResponse.json({ ok: true });
}
