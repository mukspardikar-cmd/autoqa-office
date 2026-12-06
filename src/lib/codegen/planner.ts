/**
 * Automation Engineer Agent — turns approved manual test cases into executable
 * ACTION PLANS (structured data, validated against the explored UI). Code is then
 * rendered from these plans by fixed templates, so no model- or user-written code
 * is ever executed. Plans that cannot be mapped honestly become test.fixme().
 */
import type { LlmClient } from "@/lib/llm/client";
import { s, type Schema } from "@/lib/llm/schema";
import type { ContentSource, ExplorationResult, ObservedElement, TestCase } from "@/lib/pipeline/types";
import { ACTION_KINDS, VALUE_SOURCES, type ActionKind, type PlanStep, type TestPlan } from "./model";
import { loginFormRefs, loginPageRef } from "./registry";

const ELEMENT_KINDS = new Set<ActionKind>(["fill", "click", "select", "check", "uncheck", "press", "expectVisible", "expectHidden", "expectValue"]);
const ASSERT_KINDS = new Set<ActionKind>(["expectVisible", "expectHidden", "expectText", "expectUrl", "expectValue"]);
const INPUT_ROLES = new Set(["textbox", "searchbox", "spinbutton"]);
const CLICK_ROLES = new Set(["button", "link", "menuitem", "tab", "generic"]);

export const PLAN_SCHEMA: Schema = s.obj({
  plans: s.arr(
    s.obj({
      testCaseId: s.str(),
      automatable: s.bool("false when the case needs data, state or UI that was not observed."),
      reason: s.str("Why not automatable (empty when automatable).", { maxLength: 400 }),
      steps: s.arr(
        s.obj({
          kind: s.enm(ACTION_KINDS),
          element: s.str('Observed element ref, e.g. "P1-E3", or "".'),
          page: s.str('Observed page ref for navigate / expectUrl, e.g. "P2", or "".'),
          value: s.str("Text to type, option to select, key to press or text to expect. Empty for username/password sources.", { maxLength: 300 }),
          valueSource: s.enm(VALUE_SOURCES, "username/password = use the runtime credentials (never write them)."),
          note: s.str("The manual step or expectation this implements.", { maxLength: 300 }),
        }),
        undefined,
        { maxItems: 30 },
      ),
    }),
  ),
});

const SYSTEM = `You are the Automation Engineer Agent of AutoQA Office. Convert approved manual test cases into Playwright ACTION PLANS.
Rules:
- Use ONLY element refs and page refs from the OBSERVED UI list. Never invent elements, pages, URLs or messages.
- Start each plan with "navigate" to the page where the case begins.
- For credentials use valueSource "username" / "password" with an empty value — never write credential values.
- For negative cases use clearly invalid literal values (e.g. "invalid_user") or empty values as the case describes.
- Every automatable plan must end with at least one assertion (expectText / expectUrl / expectVisible / expectHidden / expectValue) that checks the case's expected result, quoting FRD texts verbatim.
- expectText value must be text that should appear on the page; expectUrl uses the page ref of the destination page.
- If a case needs something that was not observed (e.g. an order-confirmation page that was never reached), set automatable=false and explain.`;

/** Observed UI for the prompt: pages + elements on pages relevant to the cases. */
function describeUi(x: ExplorationResult, pageRefs: Set<string>): string {
  const pages = x.pages.map((p) => `${p.ref} ${safePath(p.url)} "${p.title}"`).join("\n");
  const els = x.elements
    .filter((e) => pageRefs.has(e.pageRef))
    .slice(0, 400)
    .map((e) => `${e.ref} | ${e.role} | "${e.name}"${e.testId ? ` | testId=${e.testId}` : ""}${e.placeholder ? ` | placeholder="${e.placeholder}"` : ""}${e.inputType ? ` | type=${e.inputType}` : ""}`)
    .join("\n");
  return `PAGES:\n${pages}\nELEMENTS:\n${els}`;
}

function safePath(u: string) {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return u;
  }
}

/** Validate a raw plan against the exploration; repair what is safely repairable, otherwise mark not automatable. */
export function sanitizePlan(raw: Omit<TestPlan, "needsLogin">, tc: TestCase, x: ExplorationResult): TestPlan {
  const els = new Map(x.elements.map((e) => [e.ref, e]));
  const pages = new Set(x.pages.map((p) => p.ref));
  const login = loginFormRefs(x);
  const loginRef = loginPageRef(x);
  const dropped: string[] = [];
  let steps: PlanStep[] = [];
  for (const st of raw.steps) {
    const step: PlanStep = {
      kind: st.kind,
      element: (st.element ?? "").trim(),
      page: (st.page ?? "").trim(),
      value: st.value ?? "",
      valueSource: st.valueSource ?? "literal",
      note: (st.note ?? "").slice(0, 300),
    };
    if (ELEMENT_KINDS.has(step.kind) && !els.has(step.element)) {
      dropped.push(`${step.kind} on unknown element "${step.element}"`);
      continue;
    }
    if ((step.kind === "navigate" || step.kind === "expectUrl") && !pages.has(step.page)) {
      dropped.push(`${step.kind} to unknown page "${step.page}"`);
      continue;
    }
    if (step.kind === "expectText" && !step.value.trim()) {
      dropped.push("expectText without text");
      continue;
    }
    if (step.kind !== "fill") step.valueSource = step.valueSource === "none" ? "none" : "literal";
    if (step.valueSource === "username" || step.valueSource === "password") step.value = "";
    steps.push(step);
  }
  // Every plan starts by opening a page.
  if (steps.length && steps[0].kind !== "navigate") {
    const first = steps.find((st) => st.element);
    const page = first ? els.get(first.element)!.pageRef : (x.pages[0]?.ref ?? "");
    if (page) steps = [{ kind: "navigate", element: "", page, value: "", valueSource: "none", note: "open the start page" }, ...steps];
  }
  const firstPage = steps.find((st) => st.kind === "navigate")?.page ?? "";
  const needsLogin = Boolean(login && loginRef && firstPage && firstPage !== loginRef);
  const hasAction = steps.some((st) => !ASSERT_KINDS.has(st.kind) && st.kind !== "navigate") || steps.filter((st) => st.kind === "navigate").length > 0;
  const hasAssert = steps.some((st) => ASSERT_KINDS.has(st.kind));
  let automatable = raw.automatable && steps.length > 0;
  let reason = raw.reason?.trim() ?? "";
  if (automatable && !hasAssert) {
    automatable = false;
    reason = "No verifiable assertion could be mapped from the expected result to the observed UI.";
  }
  if (automatable && !hasAction) {
    automatable = false;
    reason = "No executable action could be mapped to observed elements.";
  }
  if (!automatable && !reason) reason = "Not automatable with the observed UI.";
  if (dropped.length) reason = [reason, `Ignored invalid steps: ${dropped.slice(0, 3).join("; ")}`].filter(Boolean).join(" ");
  return { testCaseId: tc.id, automatable, reason: automatable ? (dropped.length ? `Ignored invalid steps: ${dropped.slice(0, 3).join("; ")}` : "") : reason, steps, needsLogin };
}

export async function planWithLlm(llm: LlmClient, cases: TestCase[], x: ExplorationResult): Promise<TestPlan[]> {
  const out: TestPlan[] = [];
  for (let i = 0; i < cases.length; i += 12) {
    const batch = cases.slice(i, i + 12);
    const pageRefs = new Set<string>(x.pages.map((p) => p.ref).filter((ref) => batch.some((c) => c.elementRefs.some((r) => r.startsWith(`${ref}-`)))));
    if (pageRefs.size === 0) x.pages.forEach((p) => pageRefs.add(p.ref));
    const login = loginFormRefs(x);
    const casesText = batch
      .map((c) => `${c.id} (${c.reqId}, ${c.type}): ${c.title}\n  Preconditions: ${c.preconditions || "-"}\n  Steps: ${c.steps.map((st, n) => `${n + 1}. ${st}`).join(" ")}\n  Expected: ${c.expected}\n  Observed elements: ${c.elementRefs.join(", ")}`)
      .join("\n");
    const res = await llm.generate<{ plans: Omit<TestPlan, "needsLogin">[] }>({
      task: "automation plan generation",
      system: SYSTEM,
      prompt: `APPROVED TEST CASES:\n${casesText}\n\nOBSERVED UI:\n${describeUi(x, pageRefs)}\n\nLOGIN: ${login ? `credentials login exists on ${loginPageRef(x)} (username ${login.username}, password ${login.password}, submit ${login.submit}); cases starting on other pages are logged in automatically.` : "none"}\n\nReturn one plan per test case id.`,
      schemaName: "automation_plans",
      schema: PLAN_SCHEMA,
      maxOutputTokens: 32_000,
    });
    for (const c of batch) {
      const raw = res.data.plans.find((p) => p.testCaseId.trim() === c.id);
      out.push(raw ? sanitizePlan(raw, c, x) : { testCaseId: c.id, automatable: false, reason: "The model returned no plan for this case.", steps: [], needsLogin: false });
    }
  }
  return out;
}

// ------------------------------------------------------------------ heuristic fallback (not AI)

const tok = (s: string) =>
  new Set(
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2 && !["the", "a", "an", "in", "on", "to", "of", "and", "field", "button", "link", "textbox", "combobox", "page", "click", "enter", "value", "valid", "with"].includes(t)),
  );

function quoted(text: string): string[] {
  return [...text.matchAll(/["“']([^"”']{2,120})["”']/g)].map((m) => m[1].trim());
}

function matchElement(text: string, pool: ObservedElement[], roles: Set<string> | null, preferred: Set<string>): ObservedElement | null {
  const q = quoted(text).map((t) => t.toLowerCase());
  const t = tok(text);
  let best: ObservedElement | null = null;
  let bestScore = 0;
  for (const e of pool) {
    if (roles && !roles.has(e.role) && !(roles.has("generic") && e.tag === "a")) continue;
    const labels = [e.name, e.label, e.placeholder, e.testId].filter(Boolean).map((v) => String(v).toLowerCase());
    let score = 0;
    if (labels.some((l) => q.includes(l))) score += 5;
    for (const l of labels) for (const w of tok(l)) if (t.has(w)) score += 1;
    if (score > 0 && preferred.has(e.ref)) score += 0.5;
    if (score > bestScore) [best, bestScore] = [e, score];
  }
  return bestScore >= 1 ? best : null;
}

const SAMPLE: [RegExp, string][] = [
  [/first ?name/i, "Test"],
  [/last ?name|surname/i, "User"],
  [/zip|postal|post code/i, "12345"],
  [/e-?mail/i, "qa.user@example.com"],
  [/phone|mobile/i, "5550100"],
  [/search/i, "test"],
];

function sampleValue(e: ObservedElement): string {
  const label = `${e.name} ${e.label ?? ""} ${e.placeholder ?? ""} ${e.testId ?? ""}`;
  return SAMPLE.find(([re]) => re.test(label))?.[1] ?? "Test";
}

function pageByText(text: string, x: ExplorationResult): string | null {
  const path = text.match(/\/[\w\-./]*\.(?:html?|php|aspx?)|\/[a-z0-9][\w\-/]*/i)?.[0];
  if (path) {
    const p = x.pages.find((pg) => safePath(pg.url).split("?")[0] === path || safePath(pg.url) === path);
    if (p) return p.ref;
  }
  for (const qt of quoted(text)) {
    const p = x.pages.find((pg) => pg.title && pg.title.toLowerCase() === qt.toLowerCase());
    if (p) return p.ref;
  }
  return null;
}

const VALID_LOGIN = /\b(?<!in)valid (credentials|username|user ?name and password|user|login)\b|\blog ?in (as|with) (a |the )?(valid|standard|registered)\b/i;
const INVALID_LOGIN = /\b(invalid|wrong|incorrect|unknown|unregistered|locked)\b[^.]*\b(credentials|username|user ?name|password|user|login)\b/i;

/** Rule-based planner used when no LLM is available. Clearly labelled as fallback output. */
export function planWithHeuristics(tc: TestCase, x: ExplorationResult): TestPlan {
  const preferred = new Set(tc.elementRefs);
  const pagesOfRefs = new Set(tc.elementRefs.map((r) => r.split("-")[0]));
  const startPage = [...pagesOfRefs][0] ?? x.pages[0]?.ref ?? "";
  const steps: PlanStep[] = [];
  let current = startPage;
  const pool = () => x.elements.filter((e) => e.pageRef === current || pagesOfRefs.has(e.pageRef));
  let unmapped = 0;
  const login = loginFormRefs(x);
  const loginRef = loginPageRef(x);
  const afterLogin = x.pages.find((p) => p.reachedVia === "login")?.ref ?? null;
  let loginOutcome: "valid" | "invalid" | null = null;
  const filled = new Set<string>();
  const fill = (element: string, value: string, valueSource: PlanStep["valueSource"], note: string) => {
    steps.push({ kind: "fill", element, page: "", value, valueSource, note });
    filled.add(element);
  };

  for (const raw of tc.steps) {
    const text = raw.replace(/^\s*set up the condition:\s*/i, "");
    const onLogin = Boolean(login && current === loginRef);
    if (onLogin && login && INVALID_LOGIN.test(text) && !/\b(enter|type|fill)\b.*["“]/i.test(text)) {
      // "Invalid credentials …" → clearly invalid literal values (never real credentials)
      if (!filled.has(login.username)) fill(login.username, "invalid_user", "literal", raw);
      if (!filled.has(login.password)) fill(login.password, "invalid_password", "literal", raw);
      loginOutcome = "invalid";
      if (/\b(submit|click|press|log ?in|sign ?in)\b/i.test(text) && !/\bshows?\b/i.test(text)) {
        steps.push({ kind: "click", element: login.submit, page: "", value: "", valueSource: "none", note: raw });
      }
      continue;
    }
    if (onLogin && login && VALID_LOGIN.test(text) && !INVALID_LOGIN.test(text)) {
      fill(login.username, "", "username", raw);
      fill(login.password, "", "password", raw);
      steps.push({ kind: "click", element: login.submit, page: "", value: "", valueSource: "none", note: raw });
      loginOutcome = "valid";
      if (afterLogin) current = afterLogin;
      continue;
    }
    if (/^\s*(open|navigate|go to|visit|launch|start (on|at))\b/i.test(text)) {
      const page = pageByText(text, x) ?? startPage;
      current = page;
      steps.push({ kind: "navigate", element: "", page, value: "", valueSource: "none", note: raw });
      continue;
    }
    if (/\b(enter|type|fill|input|provide|leave|clear)\b/i.test(text)) {
      const el = matchElement(text, pool(), INPUT_ROLES, preferred);
      if (el) {
        const negative = /\b(invalid|wrong|incorrect|unknown|locked)\b/i.test(text);
        const empty = /\b(empty|blank|without|leave|clear)\b/i.test(text);
        const label = `${el.name} ${el.placeholder ?? ""} ${el.testId ?? ""}`;
        const q = quoted(text).filter((v) => ![el.name, el.label, el.placeholder].includes(v));
        let valueSource: PlanStep["valueSource"] = "literal";
        let value = "";
        if (empty) value = "";
        else if (q.length) value = q[0];
        else if (!negative && el.inputType === "password") valueSource = "password";
        else if (!negative && /user ?name|username|login|e-?mail/i.test(label) && login?.username === el.ref) valueSource = "username";
        else if (negative) value = `invalid_${(el.name || el.testId || "value").toLowerCase().replace(/\W+/g, "_")}`;
        else value = sampleValue(el);
        if (login && el.ref === login.username) loginOutcome = valueSource === "username" ? (loginOutcome ?? "valid") : "invalid";
        if (login && el.ref === login.password && valueSource !== "password") loginOutcome = "invalid";
        fill(el.ref, value, valueSource, raw);
        current = el.pageRef;
        continue;
      }
    }
    if (/\b(select|choose|sort)\b/i.test(text)) {
      const el = matchElement(text, pool(), new Set(["combobox", "listbox"]), preferred);
      const opt = quoted(text).find((v) => v !== el?.name);
      if (el && opt) {
        steps.push({ kind: "select", element: el.ref, page: "", value: opt, valueSource: "literal", note: raw });
        continue;
      }
    }
    if (/\b(check|tick)\b/i.test(text)) {
      const el = matchElement(text, pool(), new Set(["checkbox", "switch"]), preferred);
      if (el) {
        steps.push({ kind: "check", element: el.ref, page: "", value: "", valueSource: "none", note: raw });
        continue;
      }
    }
    if (/\b(click|press|tap|submit|open|choose|select|go)\b/i.test(text)) {
      const el = matchElement(text, pool(), CLICK_ROLES, preferred);
      if (el) {
        steps.push({ kind: "click", element: el.ref, page: "", value: "", valueSource: "none", note: raw });
        const nav = x.navigation.find((n) => n.via === el.ref);
        if (nav) current = nav.toPage;
        else if (login && el.ref === login.submit && loginOutcome === "valid" && afterLogin) current = afterLogin;
        continue;
      }
    }
    unmapped++;
  }

  // ---- assertions from the expected result (only texts/pages that exist)
  const exp = tc.expected;
  const before = steps.length;
  const dest = pageByText(exp, x);
  if (dest && dest !== startPage) steps.push({ kind: "expectUrl", element: "", page: dest, value: "", valueSource: "none", note: exp });
  for (const qt of quoted(exp).slice(0, 2)) {
    if (dest && x.pages.find((p) => p.ref === dest)?.title === qt) continue;
    steps.push({ kind: "expectText", element: "", page: "", value: qt, valueSource: "literal", note: exp });
  }
  const clickedSubmit = Boolean(login && steps.some((st) => st.kind === "click" && st.element === login.submit));
  if (steps.length === before && clickedSubmit && login) {
    if (loginOutcome === "valid" && afterLogin) {
      steps.push({ kind: "expectUrl", element: "", page: afterLogin, value: "", valueSource: "none", note: "valid login leaves the login page (observed by the Explorer)" });
    } else if (loginOutcome === "invalid") {
      steps.push({ kind: "expectVisible", element: login.password, page: "", value: "", valueSource: "none", note: "invalid login stays on the login form" });
    }
  }
  if (steps.length === before) {
    // An observed navigation edge is a verifiable outcome of the last click.
    const last = [...steps].reverse().find((st) => st.kind === "click");
    const nav = last && x.navigation.find((n) => n.via === last.element);
    if (nav && dest === null && !quoted(exp).length && /\b(open|opens|navigat|redirect|go(es)? to|returns?|land|display)/i.test(exp)) {
      steps.push({ kind: "expectUrl", element: "", page: nav.toPage, value: "", valueSource: "none", note: exp });
    }
  }
  return sanitizePlan(
    { testCaseId: tc.id, automatable: unmapped === 0, reason: unmapped ? `${unmapped} manual step(s) could not be mapped to observed elements by the rule-based planner.` : "", steps },
    tc,
    x,
  );
}

export interface PlanOutcome {
  plans: TestPlan[];
  source: ContentSource;
}
