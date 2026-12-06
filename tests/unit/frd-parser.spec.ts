import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { FrdParseError, parseFrd } from "@/lib/parsers/frd-parser";

const fx = (name: string) => new Uint8Array(readFileSync(path.join(__dirname, "..", "fixtures", name)));
const demo = () => new Uint8Array(readFileSync(path.join(__dirname, "..", "..", "demo", "sample_saucedemo_frd.md")));
const file = (name: string, data: Uint8Array) => ({ kind: "file" as const, name, data });

async function failsWith(p: Promise<unknown>, code: FrdParseError["code"]) {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err, "expected the parser to throw").toBeInstanceOf(FrdParseError);
  expect((err as FrdParseError).code).toBe(code);
  return err as FrdParseError;
}

test("Markdown FRD", async () => {
  const r = await parseFrd(file("frd.md", demo()));
  expect(r.format).toBe("md");
  expect(r.text).toContain("REQ-11: Navigation menu and logout");
  expect(r.pages).toBeNull();
});

test("plain text with a UTF-8 BOM and CRLF line endings", async () => {
  const r = await parseFrd(file("frd.txt", new TextEncoder().encode("﻿REQ-01: Login\r\n- Users can log in with valid credentials.\r\n")));
  expect(r.format).toBe("txt");
  expect(r.text.startsWith("REQ-01")).toBe(true);
  expect(r.text).not.toContain("\r");
});

test("pasted requirements", async () => {
  const r = await parseFrd({ kind: "pasted", text: "REQ-01: Search\n- Users can search products by name." });
  expect(r.format).toBe("pasted");
});

test("PDF: text extracted page by page with progress", async () => {
  const progress: string[] = [];
  const r = await parseFrd(file("frd.pdf", fx("sample_saucedemo_frd.pdf")), (m) => progress.push(m));
  expect(r.format).toBe("pdf");
  expect(r.pages).toBeGreaterThanOrEqual(1);
  expect(r.text).toContain("REQ-01: Login with valid credentials");
  expect(r.text).toContain("REQ-11");
  expect(progress.some((p) => /Reading PDF page 1\/\d/.test(p))).toBe(true);
});

test("DOCX: text extracted with mammoth", async () => {
  const r = await parseFrd(file("frd.docx", fx("sample_saucedemo_frd.docx")));
  expect(r.format).toBe("docx");
  expect(r.text).toContain("REQ-01: Login with valid credentials");
  expect(r.text).toContain("Epic sadface: Username is required");
});

test("empty file", async () => {
  await failsWith(parseFrd(file("empty.txt", fx("empty.txt"))), "empty");
});

test("unsupported extension", async () => {
  await failsWith(parseFrd(file("frd.exe", new Uint8Array([1, 2, 3]))), "unsupported");
});

test("binary garbage in a .txt", async () => {
  await failsWith(parseFrd(file("binary.txt", fx("binary.txt"))), "corrupted");
});

test("corrupted (truncated) PDF", async () => {
  const e = await failsWith(parseFrd(file("bad.pdf", fx("truncated.pdf"))), "corrupted");
  expect(e.message).toContain("could not be read");
});

test("file that is not a PDF at all", async () => {
  await failsWith(parseFrd(file("fake.pdf", new TextEncoder().encode("hello, not a pdf"))), "corrupted");
});

test("image-only PDF has no extractable text", async () => {
  await failsWith(parseFrd(file("scan.pdf", fx("scanned-no-text.pdf"))), "no_text");
});

test("DOCX that is not a ZIP", async () => {
  await failsWith(parseFrd(file("x.docx", fx("not-a-docx.docx"))), "corrupted");
});

test("ZIP that is not a Word document", async () => {
  await failsWith(parseFrd(file("x.docx", fx("broken-zip.docx"))), "corrupted");
});

test("too-short text", async () => {
  await failsWith(parseFrd({ kind: "pasted", text: "hello" }), "empty");
});
