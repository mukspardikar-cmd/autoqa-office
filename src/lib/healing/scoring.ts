/* AutoQA Office — self-healing scoring.
 *
 * SELF-CONTAINED ON PURPOSE (no imports): this exact file is copied into every
 * generated Playwright project (fixtures/healing-scoring.ts) and is also used by
 * the server for regression analysis, so both sides rank candidates identically.
 */

/** Stable, semantic description of an element (stored in locators/registry.json). */
export interface Fingerprint {
  role: string;
  name: string;
  tag: string;
  landmark: string | null;
  text: string;
  testId: string | null;
  testIdAttribute: string | null;
  id: string | null;
  inputType: string | null;
  placeholder: string | null;
  label: string | null;
  href: string | null;
}

/** A live element found in the page during healing / regression. */
export interface Candidate extends Fingerprint {
  index: number;
  visible: boolean;
  disabled: boolean;
}

export type LocatorStrategy = "testId" | "role" | "label" | "placeholder" | "text" | "css";

/** Serializable locator (never XPath). */
export interface LocatorSpec {
  strategy: LocatorStrategy;
  value: string;
  role?: string;
  /** Playwright expression for display, e.g. getByRole("button", { name: "Login" }) */
  expr: string;
}

export interface Scored {
  candidate: Candidate;
  score: number;
  reasons: string[];
}

export interface HealDecision {
  decision: "heal" | "propose" | "none";
  best: Scored | null;
  confidence: number;
  margin: number;
  reason: string;
}

/** Thresholds: retry automatically only when confident AND clearly better than the runner-up. */
export const HEAL_THRESHOLD = 0.8;
export const PROPOSE_THRESHOLD = 0.55;
export const MIN_MARGIN = 0.08;

const DESTRUCTIVE = /\b(delete|remove|log ?out|sign ?out|pay|purchase|buy|place order|finish|confirm|reset|unsubscribe|close account|transfer)\b/i;
const COMPATIBLE_ROLES: string[][] = [
  ["textbox", "searchbox"],
  ["button", "link"],
  ["combobox", "listbox"],
  ["checkbox", "switch"],
];

export function normalize(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().replace(/[_\-]+/g, " ").replace(/\s+/g, " ").trim();
}

function bigrams(s: string): string[] {
  const t = ` ${s} `;
  const out: string[] = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  return out;
}

/** 1 = identical, 0.85 = containment, else Dice coefficient on character bigrams. */
export function similarity(a: string | null | undefined, b: string | null | undefined): number {
  const x = normalize(a);
  const y = normalize(b);
  if (!x && !y) return 1;
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length >= 3 && y.length >= 3 && (x.includes(y) || y.includes(x))) return 0.85;
  const A = bigrams(x);
  const B = bigrams(y);
  const counts = new Map<string, number>();
  for (const g of A) counts.set(g, (counts.get(g) ?? 0) + 1);
  let inter = 0;
  for (const g of B) {
    const n = counts.get(g) ?? 0;
    if (n > 0) {
      inter++;
      counts.set(g, n - 1);
    }
  }
  return (2 * inter) / (A.length + B.length);
}

function roleSimilarity(a: string, b: string): number {
  if (normalize(a) === normalize(b)) return 1;
  return COMPATIBLE_ROLES.some((g) => g.includes(a) && g.includes(b)) ? 0.6 : 0;
}

/** Ids / tokens that look generated (hashes, long numbers, framework ids) are not stable. */
export function looksDynamic(token: string | null | undefined): boolean {
  if (!token) return false;
  return /(^|[-_])(css|sc|jsx|emotion|makeStyles)[-_][a-z0-9]{4,}|[0-9a-f]{8,}|\d{4,}|^:r[0-9a-z]+:$|^(ember|react|mui|radix)[-_:]?\d+|^[a-z]{1,3}-[a-z0-9]{6,}$/i.test(token);
}

const WEIGHTS: Record<string, number> = {
  role: 0.22,
  name: 0.26,
  testId: 0.18,
  tag: 0.06,
  landmark: 0.05,
  inputType: 0.07,
  placeholder: 0.06,
  label: 0.05,
  href: 0.03,
  id: 0.02,
};

/**
 * Score how well a live candidate matches the stored fingerprint (0..1).
 * Only features present in the fingerprint count, so sparse fingerprints are not penalised.
 */
export function scoreCandidate(fp: Fingerprint, c: Candidate): Scored {
  const reasons: string[] = [];
  let total = 0;
  let got = 0;
  const add = (key: string, base: string | null | undefined, live: string | null | undefined, sim: (a: string, b: string) => number = similarity) => {
    if (!normalize(base)) return;
    const w = WEIGHTS[key];
    const s = sim(String(base), String(live ?? ""));
    total += w;
    got += w * s;
    if (s >= 0.85) reasons.push(`${key} matches`);
    else if (s > 0.3) reasons.push(`${key} similar (${Math.round(s * 100)}%)`);
  };
  add("role", fp.role === "generic" ? "" : fp.role, c.role, roleSimilarity);
  add("name", fp.name || fp.text, c.name || c.text);
  add("testId", fp.testId, c.testId);
  add("tag", fp.tag, c.tag, (a, b) => (normalize(a) === normalize(b) ? 1 : 0));
  add("landmark", fp.landmark, c.landmark, (a, b) => (normalize(a) === normalize(b) ? 1 : 0));
  add("inputType", fp.inputType, c.inputType, (a, b) => (normalize(a) === normalize(b) ? 1 : 0));
  add("placeholder", fp.placeholder, c.placeholder);
  add("label", fp.label, c.label);
  add("href", fp.href, c.href);
  add("id", looksDynamic(fp.id) ? "" : fp.id, c.id);
  let score = total > 0 ? got / total : 0;
  // Hard safety rules.
  if (normalize(fp.inputType) === "password" && normalize(c.inputType) !== "password") {
    score *= 0.3;
    reasons.push("not a password field");
  }
  if (!c.visible) {
    score *= 0.5;
    reasons.push("not visible");
  }
  if (c.disabled) {
    score *= 0.85;
    reasons.push("disabled");
  }
  return { candidate: c, score: Math.round(score * 1000) / 1000, reasons };
}

export function rankCandidates(fp: Fingerprint, candidates: Candidate[]): Scored[] {
  return candidates.map((c) => scoreCandidate(fp, c)).sort((a, b) => b.score - a.score);
}

/** Decide whether to heal automatically, only propose, or give up — never heal into a destructive control. */
export function decide(fp: Fingerprint, ranked: Scored[], action: string): HealDecision {
  const best = ranked[0] ?? null;
  if (!best) return { decision: "none", best: null, confidence: 0, margin: 0, reason: "no candidate elements on the page" };
  const margin = Math.round((best.score - (ranked[1]?.score ?? 0)) * 1000) / 1000;
  const label = `${best.candidate.name || best.candidate.testId || best.candidate.tag}`;
  if (DESTRUCTIVE.test(`${best.candidate.name} ${best.candidate.testId ?? ""}`) && !DESTRUCTIVE.test(`${fp.name} ${fp.testId ?? ""}`)) {
    return { decision: "propose", best, confidence: best.score, margin, reason: `best match "${label}" looks destructive — not retried automatically` };
  }
  if (best.score >= HEAL_THRESHOLD && margin >= MIN_MARGIN && best.candidate.visible) {
    return { decision: "heal", best, confidence: best.score, margin, reason: `confident semantic match "${label}" for ${action}` };
  }
  if (best.score >= PROPOSE_THRESHOLD) {
    return { decision: "propose", best, confidence: best.score, margin, reason: margin < MIN_MARGIN ? `ambiguous: several similar elements (margin ${margin})` : `match "${label}" below auto-heal confidence` };
  }
  return { decision: "none", best, confidence: best.score, margin, reason: "no element is semantically close — likely removed (possible application change/bug)" };
}

/** Best stable locator for a candidate, following the project priority. */
export function locatorFor(c: Fingerprint, configuredTestIdAttribute: string): LocatorSpec {
  const q = (v: string) => JSON.stringify(v);
  if (c.testId && c.testIdAttribute === configuredTestIdAttribute) {
    return { strategy: "testId", value: c.testId, expr: `getByTestId(${q(c.testId)})` };
  }
  if (c.role && c.role !== "generic" && c.name) {
    return { strategy: "role", role: c.role, value: c.name, expr: `getByRole(${q(c.role)}, { name: ${q(c.name)}, exact: true })` };
  }
  if (c.label) return { strategy: "label", value: c.label, expr: `getByLabel(${q(c.label)}, { exact: true })` };
  if (c.placeholder) return { strategy: "placeholder", value: c.placeholder, expr: `getByPlaceholder(${q(c.placeholder)}, { exact: true })` };
  if (c.testId && c.testIdAttribute) {
    const css = `[${c.testIdAttribute}=${q(c.testId)}]`;
    return { strategy: "css", value: css, expr: `locator(${q(css)})` };
  }
  if (c.name && ["a", "button"].includes(c.tag)) return { strategy: "text", value: c.name, expr: `getByText(${q(c.name)}, { exact: true })` };
  if (c.id && !looksDynamic(c.id)) {
    const css = `[id=${q(c.id)}]`;
    return { strategy: "css", value: css, expr: `locator(${q(css)})` };
  }
  const css = c.inputType ? `${c.tag || "input"}[type=${q(c.inputType)}]` : c.tag || "body";
  return { strategy: "css", value: css, expr: `locator(${q(css)})` };
}

/** All stable locators for an element in priority order (primary first, no duplicates, no XPath). */
export function locatorCandidates(c: Fingerprint, configuredTestIdAttribute: string): LocatorSpec[] {
  const q = (v: string) => JSON.stringify(v);
  const out: LocatorSpec[] = [];
  const push = (l: LocatorSpec) => {
    if (!out.some((o) => o.expr === l.expr)) out.push(l);
  };
  if (c.testId && c.testIdAttribute === configuredTestIdAttribute) push({ strategy: "testId", value: c.testId, expr: `getByTestId(${q(c.testId)})` });
  if (c.role && c.role !== "generic" && c.name) push({ strategy: "role", role: c.role, value: c.name, expr: `getByRole(${q(c.role)}, { name: ${q(c.name)}, exact: true })` });
  if (c.label) push({ strategy: "label", value: c.label, expr: `getByLabel(${q(c.label)}, { exact: true })` });
  if (c.placeholder) push({ strategy: "placeholder", value: c.placeholder, expr: `getByPlaceholder(${q(c.placeholder)}, { exact: true })` });
  if (c.name && ["a", "button"].includes(c.tag)) push({ strategy: "text", value: c.name, expr: `getByText(${q(c.name)}, { exact: true })` });
  if (c.testId && c.testIdAttribute && c.testIdAttribute !== configuredTestIdAttribute) {
    const css = `[${c.testIdAttribute}=${q(c.testId)}]`;
    push({ strategy: "css", value: css, expr: `locator(${q(css)})` });
  }
  if (c.id && !looksDynamic(c.id)) {
    const css = `[id=${q(c.id)}]`;
    push({ strategy: "css", value: css, expr: `locator(${q(css)})` });
  }
  if (!out.length) push(locatorFor(c, configuredTestIdAttribute));
  return out;
}

/** Fingerprint of an observed element (Explorer output has the same field names). */
export function fingerprintOf(e: {
  role: string;
  name: string;
  tag: string;
  landmark: string | null;
  testId: string | null;
  testIdAttribute: string | null;
  id: string | null;
  inputType: string | null;
  placeholder: string | null;
  label: string | null;
  href: string | null;
}): Fingerprint {
  return {
    role: e.role,
    name: e.name,
    tag: e.tag,
    landmark: e.landmark,
    text: e.name,
    testId: e.testId,
    testIdAttribute: e.testIdAttribute,
    id: e.id,
    inputType: e.inputType,
    placeholder: e.placeholder,
    label: e.label,
    href: e.href,
  };
}

/** The subset of Playwright's Page used to turn a LocatorSpec into a live locator. */
export interface LocatorHost<L> {
  getByTestId(id: string): L;
  getByRole(role: never, options: { name: string; exact: boolean }): L;
  getByLabel(text: string, options: { exact: boolean }): L;
  getByPlaceholder(text: string, options: { exact: boolean }): L;
  getByText(text: string, options: { exact: boolean }): L;
  locator(selector: string): L;
}

/**
 * Live Playwright locator for a spec — the ONE place that maps specs to Playwright calls.
 * Pass `testIdAttribute` to express test ids as CSS (no process-global setting needed);
 * omit it inside a Playwright Test project whose config already sets testIdAttribute.
 */
export function toPlaywrightLocator<L>(page: LocatorHost<L>, spec: LocatorSpec, testIdAttribute?: string): L {
  switch (spec.strategy) {
    case "testId":
      return testIdAttribute ? page.locator(`[${testIdAttribute}=${JSON.stringify(spec.value)}]`) : page.getByTestId(spec.value);
    case "role":
      return page.getByRole(spec.role as never, { name: spec.value, exact: true });
    case "label":
      return page.getByLabel(spec.value, { exact: true });
    case "placeholder":
      return page.getByPlaceholder(spec.value, { exact: true });
    case "text":
      return page.getByText(spec.value, { exact: true });
    default:
      return page.locator(spec.value);
  }
}

/** CSS selector of the elements collectCandidates() describes (same order). */
export function candidateSelector(testIdAttr: string): string {
  const attrs = ["data-testid", "data-test", "data-qa", "data-cy", "data-test-id", testIdAttr];
  return "a,button,input,select,textarea,summary,[role],[tabindex],[onclick]," + attrs.map((a) => "[" + a + "]").join(",");
}

/**
 * Semantic description of every interactive / test-hooked element of the current page.
 * Runs IN THE BROWSER via page.evaluate — must stay self-contained (no outer references).
 * Element order matches document.querySelectorAll(candidateSelector(attr)).
 */
export function collectCandidates(testIdAttr: string): Candidate[] {
  const LANDMARK: Record<string, string> = { HEADER: "banner", NAV: "navigation", MAIN: "main", FOOTER: "contentinfo", ASIDE: "complementary", FORM: "form" };
  const attrs = ["data-testid", "data-test", "data-qa", "data-cy", "data-test-id", testIdAttr];
  const sel = "a,button,input,select,textarea,summary,[role],[tabindex],[onclick]," + attrs.map((a) => "[" + a + "]").join(",");
  const out: Candidate[] = [];
  const els = Array.from(document.querySelectorAll(sel)).slice(0, 500);
  els.forEach((el, index) => {
    const h = el as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute("type") || "").toLowerCase();
    let role = el.getAttribute("role") || "";
    if (!role) {
      if (tag === "a" && el.hasAttribute("href")) role = "link";
      else if (tag === "button" || (tag === "input" && ["submit", "button", "reset", "image"].includes(type))) role = "button";
      else if (tag === "select") role = "combobox";
      else if (tag === "textarea" || (tag === "input" && ["", "text", "email", "password", "tel", "url", "number", "search"].includes(type))) role = type === "search" ? "searchbox" : type === "number" ? "spinbutton" : "textbox";
      else if (tag === "input" && type === "checkbox") role = "checkbox";
      else if (tag === "input" && type === "radio") role = "radio";
      else role = "generic";
    }
    const input = el as HTMLInputElement;
    const labelledBy = el.getAttribute("aria-labelledby");
    const label = (input.labels && input.labels[0] && input.labels[0].textContent?.trim()) || (labelledBy && document.getElementById(labelledBy)?.textContent?.trim()) || null;
    const text = (h.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 120);
    const name = el.getAttribute("aria-label") || label || (tag === "input" && ["submit", "button"].includes(type) ? input.value : "") || text || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || "";
    let testId: string | null = null;
    let testIdAttribute: string | null = null;
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v) {
        testId = v;
        testIdAttribute = a;
        break;
      }
    }
    let landmark: string | null = null;
    for (let p: Element | null = el.parentElement; p; p = p.parentElement) {
      const r = p.getAttribute("role");
      if (r && ["banner", "navigation", "main", "contentinfo", "complementary", "form", "search", "dialog", "region"].includes(r)) { landmark = r; break; }
      if (LANDMARK[p.tagName]) { landmark = LANDMARK[p.tagName]; break; }
    }
    const rect = h.getBoundingClientRect();
    const style = getComputedStyle(h);
    out.push({
      index, role, name: name.trim(), tag, landmark, text, testId, testIdAttribute,
      id: el.id || null, inputType: type || null, placeholder: el.getAttribute("placeholder"), label, href: el.getAttribute("href"),
      visible: rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none",
      disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true",
    });
  });
  return out;
}

