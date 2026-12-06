import type { TestCase } from "@/lib/pipeline/types";

export interface ExportColumn {
  header: string;
  width: number; // Excel column width in characters
  value: (c: TestCase) => string;
}

/** One column definition shared by the CSV and Excel exports. */
export const EXPORT_COLUMNS: ExportColumn[] = [
  { header: "Test Case ID", width: 12, value: (c) => c.id },
  { header: "Requirement ID", width: 14, value: (c) => c.reqId },
  { header: "Title", width: 45, value: (c) => c.title },
  { header: "Type", width: 12, value: (c) => c.type },
  { header: "Priority", width: 9, value: (c) => c.priority },
  { header: "Preconditions", width: 30, value: (c) => c.preconditions },
  { header: "Test Steps", width: 60, value: (c) => c.steps.map((s, i) => `${i + 1}. ${s}`).join("\n") },
  { header: "Expected Result", width: 50, value: (c) => c.expected },
  { header: "Actual Result", width: 30, value: (c) => c.actualResult },
  { header: "Execution Status", width: 16, value: (c) => c.status },
  { header: "Observed Elements", width: 24, value: (c) => c.elementRefs.join(", ") },
  { header: "Source", width: 12, value: (c) => (c.source === "ai" ? "AI" : c.source === "fallback" ? "Fallback (not AI)" : "Manual") },
];

export function exportRows(cases: TestCase[]): string[][] {
  return [EXPORT_COLUMNS.map((c) => c.header), ...cases.map((tc) => EXPORT_COLUMNS.map((col) => col.value(tc)))];
}

export function exportFileName(ext: "csv" | "xlsx", now = new Date()): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})(\d{4})$/, "$1-$2");
  return `autoqa-test-cases-${stamp}.${ext}`;
}
