import { NextResponse } from "next/server";
import { runSuite } from "@/lib/pipeline/phase3";
import { getRun } from "@/lib/pipeline/run-store";
import { runnerBusy } from "@/lib/runner/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/runs/:id/run — execute the generated suite in a controlled Playwright process. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "The office is busy — wait for the current step to finish." }, { status: 409 });
  if (!run.scripts) return NextResponse.json({ error: "Generate scripts before running the suite." }, { status: 409 });
  if (runnerBusy()) return NextResponse.json({ error: "Another suite is running on this server — try again when it finishes." }, { status: 409 });
  run.busy = true; // claim synchronously so double clicks cannot start two suites
  void runSuite(run);
  return NextResponse.json({ ok: true });
}
