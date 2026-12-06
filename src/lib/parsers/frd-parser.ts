/**
 * FRD text extraction (server-only).
 *  - PDF  → pdfjs-dist (Mozilla, maintained) — legacy Node build, no worker needed
 *  - DOCX → mammoth.extractRawText
 *  - MD / TXT / pasted → UTF-8 decode with binary-garbage detection
 */
import type { FrdFormat } from "@/lib/pipeline/types";

export const MAX_FRD_CHARS = 120_000;

export class FrdParseError extends Error {
  constructor(
    readonly code: "unsupported" | "empty" | "corrupted" | "encrypted" | "no_text",
    message: string,
  ) {
    super(message);
    this.name = "FrdParseError";
  }
}

export interface ParsedFrd {
  format: FrdFormat;
  text: string;
  pages: number | null;
  chars: number;
  truncated: boolean;
  warnings: string[];
}

export type ParseProgress = (message: string, fraction: number) => void;

export function detectFormat(fileName: string): FrdFormat | null {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "md" || ext === "markdown") return "md";
  if (ext === "txt") return "txt";
  return null;
}

export async function parseFrd(
  input: { kind: "file"; name: string; data: Uint8Array } | { kind: "pasted"; text: string },
  onProgress: ParseProgress = () => {},
): Promise<ParsedFrd> {
  if (input.kind === "pasted") return finish("pasted", input.text, null, []);

  const format = detectFormat(input.name);
  if (!format) throw new FrdParseError("unsupported", `Unsupported file type "${input.name}". Use PDF, DOCX, Markdown or TXT.`);
  if (input.data.byteLength === 0) throw new FrdParseError("empty", `"${input.name}" is empty.`);

  switch (format) {
    case "pdf":
      return parsePdf(input.data, onProgress);
    case "docx":
      return parseDocx(input.data, onProgress);
    default:
      return finish(format, decodeText(input.data, input.name), null, []);
  }
}

function finish(format: FrdFormat, raw: string, pages: number | null, warnings: string[]): ParsedFrd {
  const text = normalize(raw);
  if (!text) throw new FrdParseError(format === "pdf" ? "no_text" : "empty", format === "pdf"
    ? "The PDF contains no extractable text (it may be a scanned image). Export it as a text PDF or paste the requirements."
    : "The FRD contains no text.");
  if (text.length < 20) throw new FrdParseError("empty", "The FRD is too short to contain requirements (under 20 characters).");
  const truncated = text.length > MAX_FRD_CHARS;
  if (truncated) warnings.push(`FRD is ${text.length.toLocaleString()} characters; only the first ${MAX_FRD_CHARS.toLocaleString()} are analysed.`);
  return { format, text: truncated ? text.slice(0, MAX_FRD_CHARS) : text, pages, chars: text.length, truncated, warnings };
}

function normalize(text: string): string {
  return text
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function decodeText(data: Uint8Array, name: string): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    // Not valid UTF-8 — fall back to Latin-1 if it still looks like text.
    text = new TextDecoder("latin1").decode(data);
  }
  const sample = text.slice(0, 4000);
  const control = (sample.match(/[\u0000-\u0008\u000E-\u001F�]/g) ?? []).length;
  if (sample.length && control / sample.length > 0.05) {
    throw new FrdParseError("corrupted", `"${name}" does not look like a text file (binary or corrupted content).`);
  }
  return text;
}

// ------------------------------------------------------------------ PDF

async function parsePdf(data: Uint8Array, onProgress: ParseProgress): Promise<ParsedFrd> {
  const head = new TextDecoder("latin1").decode(data.slice(0, 1024));
  if (!head.includes("%PDF-")) throw new FrdParseError("corrupted", "The file is not a valid PDF (missing %PDF header).");

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js transfers / detaches the buffer, so give it a copy.
  const task = pdfjs.getDocument({ data: data.slice(), disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (e) {
    const err = e as Error;
    await task.destroy().catch(() => {});
    if (err.name === "PasswordException") throw new FrdParseError("encrypted", "The PDF is password-protected. Remove the password and upload again.");
    throw new FrdParseError("corrupted", `The PDF could not be read (${err.name || "error"}: ${(err.message || "").slice(0, 120)}).`);
  }

  const warnings: string[] = [];
  const parts: string[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      onProgress(`Reading PDF page ${i}/${doc.numPages}`, i / doc.numPages);
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = "";
      const lines: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        line += item.str;
        if (item.hasEOL) {
          lines.push(line);
          line = "";
        }
      }
      if (line) lines.push(line);
      parts.push(lines.join("\n"));
      page.cleanup();
    }
  } catch (e) {
    warnings.push(`Stopped reading the PDF early: ${(e as Error).message.slice(0, 120)}`);
  } finally {
    await task.destroy().catch(() => {});
  }
  return finish("pdf", parts.join("\n\n"), doc.numPages, warnings);
}

// ------------------------------------------------------------------ DOCX

async function parseDocx(data: Uint8Array, onProgress: ParseProgress): Promise<ParsedFrd> {
  if (!(data[0] === 0x50 && data[1] === 0x4b)) {
    throw new FrdParseError("corrupted", "The file is not a valid DOCX (it is not a ZIP package). Legacy .doc files are not supported.");
  }
  onProgress("Extracting DOCX text", 0.3);
  const mammoth = (await import("mammoth")).default;
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(data) });
    onProgress("DOCX text extracted", 1);
    const warnings = result.messages.filter((m) => m.type === "warning").slice(0, 3).map((m) => `DOCX: ${m.message}`);
    return finish("docx", result.value, null, warnings);
  } catch (e) {
    throw new FrdParseError("corrupted", `The DOCX could not be read (${(e as Error).message.slice(0, 120)}).`);
  }
}
