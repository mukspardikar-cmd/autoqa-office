import { readFile } from "node:fs/promises";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/demo/frd — serves demo/sample_saucedemo_frd.md for the "Load SauceDemo sample" button. */
export async function GET() {
  try {
    const file = path.join(process.cwd(), "demo", "sample_saucedemo_frd.md");
    const text = await readFile(file, "utf8");
    return new Response(text, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "X-Target-Url": "https://www.saucedemo.com",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return new Response("Sample FRD not found (expected demo/sample_saucedemo_frd.md).", { status: 404 });
  }
}
