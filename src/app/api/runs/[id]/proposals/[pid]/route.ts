import { NextResponse } from "next/server";
import { decideProposal } from "@/lib/pipeline/phase3";
import { getRun } from "@/lib/pipeline/run-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/runs/:id/proposals/:pid  { decision: "approve" | "reject" } — human review of a locator patch. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string; pid: string }> }) {
  const { id, pid } = await params;
  const run = getRun(id);
  if (!run) return NextResponse.json({ error: "Run not found." }, { status: 404 });
  if (run.busy) return NextResponse.json({ error: "Wait for the current step to finish before changing locators." }, { status: 409 });
  const body: unknown = await req.json().catch(() => null);
  const decision = (body as { decision?: unknown })?.decision;
  if (decision !== "approve" && decision !== "reject") return NextResponse.json({ error: 'decision must be "approve" or "reject".' }, { status: 400 });
  const r = await decideProposal(run, pid, decision === "approve");
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: r.status });
}
