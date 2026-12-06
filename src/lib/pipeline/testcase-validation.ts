import {
  EXECUTION_STATUSES,
  PRIORITIES,
  TEST_CASE_TYPES,
  type TestCase,
} from "./types";

const isStr = (v: unknown, max = 5000): v is string => typeof v === "string" && v.length <= max;

/**
 * Validates and normalises a test case coming from the browser (approve / export).
 * Returns the cleaned case or a list of problems.
 */
export function parseTestCase(v: unknown, index: number): { ok: true; value: TestCase } | { ok: false; problems: string[] } {
  const where = `testCases[${index}]`;
  if (typeof v !== "object" || v === null) return { ok: false, problems: [`${where} is not an object`] };
  const o = v as Record<string, unknown>;
  const problems: string[] = [];
  if (!isStr(o.id, 40) || !o.id.trim()) problems.push(`${where}.id is required`);
  if (!isStr(o.reqId, 40) || !/^REQ-\d{1,3}$/.test(o.reqId)) problems.push(`${where}.reqId must look like REQ-01`);
  if (!isStr(o.title, 300) || o.title.trim().length < 3) problems.push(`${where}.title is required`);
  if (!TEST_CASE_TYPES.includes(o.type as never)) problems.push(`${where}.type is invalid`);
  if (!PRIORITIES.includes(o.priority as never)) problems.push(`${where}.priority is invalid`);
  if (!Array.isArray(o.steps) || o.steps.length === 0 || !o.steps.every((s) => isStr(s, 1000))) problems.push(`${where}.steps needs at least one step`);
  else if (o.steps.every((s) => !(s as string).trim())) problems.push(`${where}.steps are empty`);
  if (!isStr(o.expected, 2000) || !o.expected.trim()) problems.push(`${where}.expected is required`);
  if (o.preconditions !== undefined && !isStr(o.preconditions, 2000)) problems.push(`${where}.preconditions must be text`);
  if (problems.length) return { ok: false, problems };

  const steps = (o.steps as string[]).map((s) => s.trim()).filter(Boolean);
  return {
    ok: true,
    value: {
      id: (o.id as string).trim(),
      reqId: o.reqId as string,
      title: (o.title as string).trim(),
      type: o.type as TestCase["type"],
      priority: o.priority as TestCase["priority"],
      preconditions: isStr(o.preconditions) ? o.preconditions.trim() : "",
      steps,
      expected: (o.expected as string).trim(),
      actualResult: isStr(o.actualResult) ? o.actualResult : "",
      status: EXECUTION_STATUSES.includes(o.status as never) ? (o.status as TestCase["status"]) : "Not Run",
      elementRefs: Array.isArray(o.elementRefs) ? o.elementRefs.filter((r): r is string => isStr(r, 40)).slice(0, 50) : [],
      source: o.source === "ai" || o.source === "fallback" ? o.source : "manual",
    },
  };
}

export function parseTestCases(list: unknown, max = 1000): { ok: true; value: TestCase[] } | { ok: false; problems: string[] } {
  if (!Array.isArray(list)) return { ok: false, problems: ["testCases must be an array"] };
  if (list.length > max) return { ok: false, problems: [`At most ${max} test cases per request`] };
  const out: TestCase[] = [];
  const problems: string[] = [];
  list.forEach((v, i) => {
    const r = parseTestCase(v, i);
    if (r.ok) out.push(r.value);
    else problems.push(...r.problems);
  });
  const ids = new Set<string>();
  for (const c of out) {
    if (ids.has(c.id)) problems.push(`Duplicate test case id ${c.id}`);
    ids.add(c.id);
  }
  return problems.length ? { ok: false, problems: problems.slice(0, 20) } : { ok: true, value: out };
}
