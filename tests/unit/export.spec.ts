import { expect, test } from "@playwright/test";
import * as XLSX from "xlsx";
import { EXPORT_COLUMNS } from "@/lib/export/columns";
import { csvField, toCsv } from "@/lib/export/csv";
import { toXlsx } from "@/lib/export/xlsx";
import { parseTestCases } from "@/lib/pipeline/testcase-validation";
import type { TestCase } from "@/lib/pipeline/types";

const tc = (over: Partial<TestCase> = {}): TestCase => ({
  id: "TC-001",
  reqId: "REQ-01",
  title: 'Login, with "quotes"',
  type: "positive",
  priority: "P1",
  preconditions: "None.",
  steps: ["Open /", "Enter username, password", "Click Login"],
  expected: "Products page\nopens",
  actualResult: "",
  status: "Not Run",
  elementRefs: ["P1-E1", "P1-E3"],
  source: "ai",
  ...over,
});

/** Minimal RFC 4180 parser for round-trip checks. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(f);
      f = "";
    } else if (c === "\r") continue;
    else if (c === "\n") {
      row.push(f);
      rows.push(row);
      row = [];
      f = "";
    } else f += c;
  }
  return rows;
}

test("csvField escapes commas, quotes, newlines and formula prefixes", () => {
  expect(csvField("plain")).toBe("plain");
  expect(csvField("a,b")).toBe('"a,b"');
  expect(csvField('say "hi"')).toBe('"say ""hi"""');
  expect(csvField("line1\nline2")).toBe('"line1\nline2"');
  expect(csvField("=SUM(A1)")).toBe("'=SUM(A1)");
});

test("CSV round-trips every field including multi-line steps", () => {
  const rows = parseCsv(toCsv([tc(), tc({ id: "TC-002", source: "fallback" })]));
  expect(rows[0]).toEqual(EXPORT_COLUMNS.map((c) => c.header));
  expect(rows).toHaveLength(3);
  expect(rows[1][2]).toBe('Login, with "quotes"');
  expect(rows[1][6]).toBe("1. Open /\n2. Enter username, password\n3. Click Login");
  expect(rows[1][7]).toBe("Products page\nopens");
  expect(rows[1][9]).toBe("Not Run");
  expect(rows[2][11]).toBe("Fallback (not AI)");
});

test("Excel export: headers, rows, widths and an About sheet (SheetJS)", () => {
  const buf = toXlsx([tc(), tc({ id: "TC-002" })], { targetUrl: "https://www.saucedemo.com" });
  expect(buf.subarray(0, 2).toString()).toBe("PK"); // xlsx is a ZIP package
  // SheetJS only parses column metadata (!cols) when cellStyles is enabled.
  const book = XLSX.read(buf, { type: "buffer", cellStyles: true });
  expect(book.SheetNames).toEqual(["Test Cases", "About"]);
  const sheet = book.Sheets["Test Cases"];
  const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
  expect(rows[0]).toEqual(EXPORT_COLUMNS.map((c) => c.header));
  expect(rows).toHaveLength(3);
  expect(rows[1][2]).toBe('Login, with "quotes"');
  expect(String(rows[1][6])).toContain("2. Enter username, password");
  expect(sheet["!cols"]?.map((c) => c.wch)).toEqual(EXPORT_COLUMNS.map((c) => c.width));
  // …and the widths + filter row are physically in the worksheet XML that Excel opens.
  const entry = XLSX.CFB.find(XLSX.CFB.read(buf, { type: "buffer" }), "/xl/worksheets/sheet1.xml");
  const xml = Buffer.from(entry!.content as Uint8Array).toString("utf8");
  expect([...xml.matchAll(/<col [^>]*customWidth="1"/g)]).toHaveLength(EXPORT_COLUMNS.length);
  expect(xml).toContain('<autoFilter ref="A1:L3"/>');
  const about = XLSX.utils.sheet_to_json<string[]>(book.Sheets.About, { header: 1 });
  expect(about.flat()).toContain("https://www.saucedemo.com");
});

test("parseTestCases validates and normalises browser payloads", () => {
  const ok = parseTestCases([{ ...tc(), steps: [" a ", "", "b"], source: "evil" }]);
  expect(ok.ok).toBe(true);
  if (ok.ok) {
    expect(ok.value[0].steps).toEqual(["a", "b"]);
    expect(ok.value[0].source).toBe("manual");
  }
  const bad = parseTestCases([{ ...tc(), reqId: "X", title: "", steps: [] }, tc(), tc()]);
  expect(bad.ok).toBe(false);
  if (!bad.ok) {
    const all = bad.problems.join("\n");
    expect(all).toContain("reqId");
    expect(all).toContain("title");
    expect(all).toContain("steps");
    expect(all).toContain("Duplicate test case id TC-001");
  }
  expect(parseTestCases("nope").ok).toBe(false);
});
