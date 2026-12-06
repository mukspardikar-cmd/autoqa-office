/**
 * QA Lead Agent — test cases from the FRD requirements + the real exploration.
 * Every case must trace to a requirement and to observed elements; cases for
 * unmapped requirements or with unknown element refs are rejected.
 */
import type { LlmClient } from "@/lib/llm/client";
import { s, type Schema } from "@/lib/llm/schema";
import {
  PRIORITIES,
  TEST_CASE_TYPES,
  type ContentSource,
  type ExplorationResult,
  type ObservedElement,
  type Priority,
  type Requirement,
  type RequirementMapping,
  type TestCase,
  type TestCaseType,
} from "@/lib/pipeline/types";
import { describeRequirements } from "./mapper";

export const QA_SCHEMA: Schema = s.obj({
  testCases: s.arr(
    s.obj({
      reqId: s.str("Requirement id this case verifies."),
      title: s.str("Concise test case title.", { maxLength: 300 }),
      type: s.enm(TEST_CASE_TYPES, "positive | negative | boundary | validation | navigation | workflow"),
      priority: s.enm(PRIORITIES),
      preconditions: s.str(undefined, { maxLength: 400 }),
      steps: s.arr(s.str(undefined, { maxLength: 600 }), "Numbered-order steps naming the observed UI elements.", { maxItems: 25 }),
      expected: s.str("Expected result, quoting FRD texts verbatim where given.", { maxLength: 1000 }),
      elementRefs: s.arr(s.str(), "Refs of the observed elements the steps use (e.g. P1-E3).", { maxItems: 20 }),
    }),
    "Test cases.",
    { maxItems: 200 },
  ),
});

const SYSTEM = `You are the QA Lead Agent in AutoQA Office. Write manual test cases that will later be automated with Playwright.
Rules:
- Only write cases for requirements whose mapping status is "mapped" or "partial".
- Only use UI elements from the OBSERVED ELEMENTS list and reference them by ref in elementRefs. Use their exact accessible names in the steps.
- Only test behaviour stated in the FRD. Do not invent fields, limits, messages or features.
- Cover, where the FRD supports it: positive, negative, boundary, validation, navigation and workflow cases. Do not force a type that the FRD gives no basis for (e.g. no boundary case without a stated limit).
- Quote FRD messages verbatim in expected results.
- 2–6 cases per requirement; P1 for critical flows (login, checkout, data loss), P2 default, P3 cosmetic.`;

type QaReply = { testCases: Omit<TestCase, "id" | "actualResult" | "status" | "source">[] };

function elementDetails(x: ExplorationResult, refs: Set<string>): string {
  const pageUrl = new Map(x.pages.map((p) => [p.ref, p.url]));
  return x.elements
    .filter((e) => refs.has(e.ref))
    .map((e) => `${e.ref} | ${e.role} | "${e.name}" | locator ${e.locator} | page ${e.pageRef} ${pageUrl.get(e.pageRef) ?? ""}`)
    .join("\n");
}

export function finalizeCases(
  raw: QaReply["testCases"],
  reqs: Requirement[],
  mapping: RequirementMapping[],
  x: ExplorationResult,
  source: ContentSource,
): { cases: TestCase[]; rejected: string[] } {
  const reqIds = new Set(reqs.map((r) => r.id));
  const mappedIds = new Set(mapping.filter((m) => m.status !== "unmapped").map((m) => m.reqId));
  const known = new Set(x.elements.map((e) => e.ref));
  const rejected: string[] = [];
  const cases: TestCase[] = [];
  for (const c of raw) {
    const reqId = c.reqId.trim().toUpperCase();
    if (!reqIds.has(reqId)) {
      rejected.push(`"${c.title}" — unknown requirement ${c.reqId}`);
      continue;
    }
    if (!mappedIds.has(reqId)) {
      rejected.push(`"${c.title}" — ${reqId} has no observed UI`);
      continue;
    }
    // Item-level quality checks reject one case, not the whole reply.
    const steps = c.steps.map((st) => st.trim()).filter((st) => st.length >= 3);
    if (c.title.trim().length < 5 || steps.length === 0 || c.expected.trim().length < 3) {
      rejected.push(`"${c.title.slice(0, 60)}" — incomplete (title, steps or expected result missing)`);
      continue;
    }
    const refs = [...new Set(c.elementRefs.map((r) => r.trim()))].filter((r) => known.has(r));
    if (refs.length === 0) {
      rejected.push(`"${c.title}" — no reference to an observed element`);
      continue;
    }
    cases.push({
      id: `TC-${String(cases.length + 1).padStart(3, "0")}`,
      reqId,
      title: c.title.trim(),
      type: c.type,
      priority: c.priority,
      preconditions: c.preconditions.trim(),
      steps,
      expected: c.expected.trim(),
      actualResult: "",
      status: "Not Run",
      elementRefs: refs,
      source,
    });
  }
  return { cases, rejected };
}

export async function generateWithLlm(llm: LlmClient, reqs: Requirement[], mapping: RequirementMapping[], x: ExplorationResult) {
  const usable = mapping.filter((m) => m.status !== "unmapped");
  const refs = new Set(usable.flatMap((m) => m.elementRefs));
  const mapText = mapping.map((m) => `${m.reqId}: ${m.status} → elements [${m.elementRefs.join(", ")}] pages [${m.pageRefs.join(", ")}] — ${m.rationale}`).join("\n");
  const fullReqs = reqs
    .filter((r) => usable.some((m) => m.reqId === r.id))
    .map((r) => `${describeRequirements([r])}\n  Edge cases: ${r.edgeCases.join(" | ") || "—"}\n  Rules: ${r.businessRules.join(" | ") || "—"}\n  Flows: ${r.userFlows.join(" | ") || "—"}`)
    .join("\n");
  const res = await llm.generate<QaReply>({
    task: "test case generation",
    system: SYSTEM,
    prompt: `REQUIREMENTS (mapped or partial):\n${fullReqs}\n\nMAPPING:\n${mapText}\n\nOBSERVED ELEMENTS:\n${elementDetails(x, refs)}\n\nPAGES:\n${x.pages.map((p) => `${p.ref} ${p.url} "${p.title}"`).join("\n")}\n\nWrite the test cases.`,
    schemaName: "test_cases",
    schema: QA_SCHEMA,
    maxOutputTokens: 32_000,
  });
  return finalizeCases(res.data.testCases, reqs, mapping, x, "ai");
}

// ------------------------------------------------------------------ fallback (no AI)

const INPUT_ROLES = new Set(["textbox", "searchbox", "combobox", "spinbutton", "checkbox", "radio", "listbox"]);
const NEGATIVE = /\b(error|invalid|empty|missing|locked|fail|wrong|not (be )?accessible|do(es)? not match|refused|rejected)\b/i;
const LIMIT_WORDS = /\b(minimum|maximum|at least|at most|up to|between|limit|exactly \d+|\d+\s*(characters|chars|digits|items|seconds))\b/i;

/** Template cases built only from FRD text + observed elements. Clearly labelled fallback. */
export function generateWithTemplates(reqs: Requirement[], mapping: RequirementMapping[], x: ExplorationResult): TestCase[] {
  const out: QaReply["testCases"] = [];
  const byRef = new Map(x.elements.map((e) => [e.ref, e]));
  const pageOf = new Map(x.pages.map((p) => [p.ref, p]));

  for (const r of reqs) {
    const m = mapping.find((mm) => mm.reqId === r.id);
    if (!m || m.status === "unmapped") continue;
    const allEls = m.elementRefs.map((ref) => byRef.get(ref)).filter((e): e is ObservedElement => Boolean(e));
    // Keep every case on ONE page: the page holding most of the requirement's elements.
    const counts = new Map<string, number>();
    for (const e of allEls) counts.set(e.pageRef, (counts.get(e.pageRef) ?? 0) + 1);
    const primaryRef = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? m.pageRefs[0] ?? "";
    const els = allEls.filter((e) => e.pageRef === primaryRef);
    const inputs = els.filter((e) => INPUT_ROLES.has(e.role));
    const actions = els.filter((e) => e.role === "button" || e.role === "link" || (e.role === "generic" && e.tag === "a"));
    const firstPage = pageOf.get(primaryRef);
    const open = firstPage ? `Open ${firstPage.title ? `"${firstPage.title}" ` : ""}(${pathOf(firstPage.url)})` : "Open the page under test";
    const positive = r.acceptanceCriteria.find((c) => !NEGATIVE.test(c)) ?? r.description;
    const fill = inputs.slice(0, 5).map((e) => `Enter a valid value in ${describe(e)}`);
    const act = actions[0] ? [`Click ${describe(actions[0])}`] : [];
    const refs = (list: ObservedElement[]) => list.map((e) => e.ref);
    const prio: Priority = r.priority;
    const onLoginPage = firstPage ? firstPage.reachedVia === "start" && x.login.attempted : false;
    const pre = onLoginPage ? "User is not logged in (login page)." : x.login.succeeded ? "User is logged in." : "None.";

    if (fill.length || act.length) {
      out.push({ reqId: r.id, title: `${r.title} — valid flow`, type: "positive", priority: prio, preconditions: pre, steps: [open, ...fill, ...act], expected: positive, elementRefs: refs([...inputs.slice(0, 5), ...actions.slice(0, 1)]) });
    }
    for (const edge of r.edgeCases.slice(0, 3)) {
      if (!inputs.length && !actions.length) break;
      const type: TestCaseType = inputs.length ? "validation" : "negative";
      out.push({ reqId: r.id, title: `${r.title} — ${edge.slice(0, 70)}`, type, priority: prio === "P1" ? "P1" : "P2", preconditions: pre, steps: [open, `Set up the condition: ${edge}`, ...act], expected: edge, elementRefs: refs([...inputs.slice(0, 3), ...actions.slice(0, 1)]) });
    }
    if (inputs.length && [r.description, ...r.businessRules, ...r.acceptanceCriteria].some((t) => LIMIT_WORDS.test(t))) {
      const rule = [...r.businessRules, ...r.acceptanceCriteria].find((t) => LIMIT_WORDS.test(t)) ?? r.description;
      out.push({ reqId: r.id, title: `${r.title} — boundary values`, type: "boundary", priority: "P3", preconditions: pre, steps: [open, `Enter values exactly at and just beyond the limit: ${rule}`, ...act], expected: `Limits are enforced as stated: ${rule}`, elementRefs: refs(inputs.slice(0, 3)) });
    }
    const navs = x.navigation.filter((n) => m.elementRefs.includes(n.via));
    for (const n of navs.slice(0, 2)) {
      const via = byRef.get(n.via);
      const dest = pageOf.get(n.toPage);
      if (!via || !dest) continue;
      out.push({ reqId: r.id, title: `${r.title} — navigate via "${n.label}"`, type: "navigation", priority: "P2", preconditions: pre, steps: [`Open ${pathOf(pageOf.get(n.fromPage)?.url ?? "")}`, `Click ${describe(via)}`], expected: `${dest.title ? `"${dest.title}" ` : ""}page opens at ${pathOf(dest.url)}.`, elementRefs: [via.ref] });
    }
    if (r.userFlows.length && (actions.length || inputs.length)) {
      out.push({ reqId: r.id, title: `${r.title} — end-to-end flow`, type: "workflow", priority: prio, preconditions: pre, steps: [open, ...r.userFlows.slice(0, 6)], expected: positive, elementRefs: refs([...actions.slice(0, 3), ...inputs.slice(0, 2)]) });
    }
  }
  return finalizeCases(out, reqs, mapping, x, "fallback").cases;
}

function describe(e: ObservedElement): string {
  const label = e.name || e.label || e.placeholder || e.testId || e.tag;
  const role = e.role === "generic" ? e.tag || "element" : e.role;
  return `the "${label}" ${role}`;
}

function pathOf(u: string): string {
  try {
    return new URL(u).pathname;
  } catch {
    return u;
  }
}
