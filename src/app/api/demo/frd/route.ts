import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Built-in sample FRDs that the Setup tab can load with one click. */
const SAMPLES = {
  saucedemo: { file: "sample_saucedemo_frd.md", targetUrl: "https://www.saucedemo.com" },
  blazedemo: { file: "sample_blazedemo_frd.md", targetUrl: "https://blazedemo.com" },
  // Yatra.com blocks headless browsers, so this sample is kept for its FRD only.
  yatra: { file: "sample_yatra_frd.md", targetUrl: "https://www.yatra.com" },
} as const;

type SampleId = keyof typeof SAMPLES;

function isSampleId(v: string): v is SampleId {
  return Object.prototype.hasOwnProperty.call(SAMPLES, v);
}

/**
 * GET /api/demo/frd?sample=saucedemo|blazedemo|yatra — serves a sample FRD from demo/.
 * Defaults to SauceDemo when no sample is given. Only the fixed files above can be served.
 */
export async function GET(req: Request) {
  const requested = new URL(req.url).searchParams.get("sample") ?? "saucedemo";
  if (!isSampleId(requested)) {
    return new Response(`Unknown sample "${requested}". Use one of: ${Object.keys(SAMPLES).join(", ")}.`, { status: 400 });
  }
  const sample = SAMPLES[requested];
  try {
    const text = await readFile(path.join(process.cwd(), "demo", sample.file), "utf8");
    return new Response(text, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Target-Url": sample.targetUrl,
        "X-Sample-File": sample.file,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response(`Sample FRD not found (expected demo/${sample.file}).`, { status: 404 });
  }
}
