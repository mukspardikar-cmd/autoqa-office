import { NextResponse } from "next/server";
import { detectFormat } from "@/lib/parsers/frd-parser";
import { runDiscovery } from "@/lib/pipeline/orchestrator";
import { createRun, type FrdPayload, type RunSecrets } from "@/lib/pipeline/run-store";
import {
  MAX_FRD_BYTES,
  MAX_STORAGE_STATE_BYTES,
  isAcceptedFrd,
  validateStorageState,
  validateTargetUrl,
} from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/runs  (multipart/form-data)
 *  - targetUrl       (required)
 *  - frdFile         (File, .pdf/.docx/.md/.txt)  — or —
 *  - frdText         (pasted requirements)
 *  - username / password (optional, server-only)
 *  - storageState    (optional File, Playwright storageState.json, server-only)
 */
export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart/form-data." }, { status: 400 });
  }

  const targetUrl = String(form.get("targetUrl") ?? "").trim();
  const urlError = validateTargetUrl(targetUrl);
  if (urlError) return NextResponse.json({ error: urlError, field: "targetUrl" }, { status: 400 });

  const file = form.get("frdFile");
  const pasted = String(form.get("frdText") ?? "").trim();
  let frd: FrdPayload;
  let frdName = "pasted-requirements.txt";
  let frdSize = 0;
  let frdFormat: "pdf" | "docx" | "md" | "txt" | "pasted" = "pasted";

  if (file instanceof File && file.size > 0) {
    if (!isAcceptedFrd(file.name)) return NextResponse.json({ error: "FRD must be a .pdf, .docx, .md or .txt file.", field: "frd" }, { status: 400 });
    if (file.size > MAX_FRD_BYTES) return NextResponse.json({ error: "FRD file is larger than 10 MB.", field: "frd" }, { status: 400 });
    const format = detectFormat(file.name);
    if (!format) return NextResponse.json({ error: "Unsupported FRD format.", field: "frd" }, { status: 400 });
    frdName = file.name;
    frdSize = file.size;
    frdFormat = format;
    frd = { kind: "file", name: file.name, format, data: new Uint8Array(await file.arrayBuffer()) };
  } else if (file instanceof File && file.size === 0 && !pasted) {
    return NextResponse.json({ error: `"${file.name}" is empty.`, field: "frd" }, { status: 400 });
  } else if (pasted) {
    if (pasted.length < 20) return NextResponse.json({ error: "Pasted requirements are too short.", field: "frd" }, { status: 400 });
    frdSize = Buffer.byteLength(pasted, "utf8");
    if (frdSize > MAX_FRD_BYTES) return NextResponse.json({ error: "Pasted requirements are larger than 10 MB.", field: "frd" }, { status: 400 });
    frd = { kind: "pasted", text: pasted };
  } else {
    return NextResponse.json({ error: "Upload an FRD file or paste the requirements.", field: "frd" }, { status: 400 });
  }

  const username = String(form.get("username") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if ((username && !password) || (!username && password)) {
    return NextResponse.json({ error: "Provide both username and password, or neither.", field: "credentials" }, { status: 400 });
  }

  const secrets: RunSecrets = { credentials: username && password ? { username, password } : null, storageState: null };
  const storage = form.get("storageState");
  if (storage instanceof File && storage.size > 0) {
    if (storage.size > MAX_STORAGE_STATE_BYTES) return NextResponse.json({ error: "storageState.json is larger than 2 MB.", field: "storageState" }, { status: 400 });
    const text = await storage.text();
    const err = validateStorageState(text);
    if (err) return NextResponse.json({ error: err, field: "storageState" }, { status: 400 });
    secrets.storageState = JSON.parse(text) as RunSecrets["storageState"];
  }

  const run = createRun(
    { targetUrl, frdName, frdSize, frdFormat, hasCredentials: Boolean(secrets.credentials), hasStorageState: Boolean(secrets.storageState) },
    frd,
    secrets,
  );

  // Fire-and-forget: the pipeline streams its progress over SSE.
  void runDiscovery(run);

  return NextResponse.json({ runId: run.id }, { status: 201 });
}
