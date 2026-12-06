import { NextResponse } from "next/server";
import { exportFileName } from "@/lib/export/columns";
import { CSV_BOM, toCsv } from "@/lib/export/csv";
import { toXlsx } from "@/lib/export/xlsx";
import { parseTestCases } from "@/lib/pipeline/testcase-validation";
import { validateTargetUrl } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/export  { format: "xlsx" | "csv", testCases: TestCase[], targetUrl?: string } */
export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  const { format, testCases, targetUrl } = body as { format?: unknown; testCases?: unknown; targetUrl?: unknown };
  if (format !== "xlsx" && format !== "csv") return NextResponse.json({ error: 'format must be "xlsx" or "csv".' }, { status: 400 });

  const parsed = parseTestCases(testCases);
  if (!parsed.ok) return NextResponse.json({ error: `Invalid test cases: ${parsed.problems.join("; ")}` }, { status: 400 });
  if (parsed.value.length === 0) return NextResponse.json({ error: "Select at least one test case to export." }, { status: 400 });

  const url = typeof targetUrl === "string" && !validateTargetUrl(targetUrl) ? targetUrl : undefined;
  if (format === "csv") {
    return new Response(CSV_BOM + toCsv(parsed.value), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFileName("csv")}"`,
        "Cache-Control": "no-store",
      },
    });
  }
  let buf: Buffer;
  try {
    buf = toXlsx(parsed.value, { targetUrl: url });
  } catch (e) {
    return NextResponse.json({ error: `Excel export failed: ${(e as Error).message}` }, { status: 500 });
  }
  return new Response(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${exportFileName("xlsx")}"`,
      "Cache-Control": "no-store",
    },
  });
}
