import { NextResponse } from "next/server";
import { publicLlmStatus } from "@/lib/llm/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/status — which AI provider is configured. Never includes key material. */
export async function GET() {
  return NextResponse.json({ llm: publicLlmStatus() }, { headers: { "Cache-Control": "no-store" } });
}
