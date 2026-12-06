import { NextResponse } from "next/server";
import { runScripting } from "@/lib/pipeline/phase3";
import { saveRunArtifact } from "@/lib/pipeline/persistence";
import { getRun } from "@/lib/pipeline/run-store";
import { parseTestCases } from "@/lib/pipeline/testcase-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/runs/:id/approve  { testCases: TestCase[] } — HUMAN APPROVAL GATE.
 * Scripts are generated only here, only for the reviewed cases sent by the explicit
 * "Approve & Generate Scripts" action, and only while the run is in the review stage.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "The office is busy — wait for the current step to finish." }, { status: 409 });
  if (run.stage !== "review") {
    return NextResponse.json({ error: `Run is not awaiting review (stage: ${run.stage}).` }, { status: 409 });
  }

  const body: unknown = await req.json().catch(() => null);
  const list = body && typeof body === "object" ? (body as { testCases?: unknown }).testCases : undefined;
  const parsed = parseTestCases(list);
  if (!parsed.ok) return NextResponse.json({ error: `Invalid test cases: ${parsed.problems.join("; ")}` }, { status: 400 });
  if (parsed.value.length === 0) return NextResponse.json({ error: "Select at least one test case to approve." }, { status: 400 });
  const knownReqs = new Set(run.requirements.map((r) => r.id));
  const unknown = parsed.value.filter((c) => !knownReqs.has(c.reqId));
  if (unknown.length) {
    return NextResponse.json({ error: `Unknown requirement id(s): ${[...new Set(unknown.map((c) => c.reqId))].join(", ")}` }, { status: 400 });
  }

  run.testCases = parsed.value;
  await saveRunArtifact(run.id, "testcases.approved.json", { approvedAt: new Date().toISOString(), cases: parsed.value });
  void runScripting(run, parsed.value);
  return NextResponse.json({ ok: true, approved: parsed.value.length });
}
