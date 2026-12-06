import type { TestCase } from "@/lib/pipeline/types";
import { exportRows } from "./columns";

/** RFC 4180 field: quote when it contains a comma, quote, CR or LF; double inner quotes. */
export function csvField(v: string): string {
  // Neutralise spreadsheet formula injection (=, +, -, @ at the start) for cells opened in Excel.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(cases: TestCase[]): string {
  return exportRows(cases).map((row) => row.map(csvField).join(",")).join("\r\n") + "\r\n";
}

/** UTF-8 BOM so Excel detects the encoding. */
export const CSV_BOM = "﻿";
