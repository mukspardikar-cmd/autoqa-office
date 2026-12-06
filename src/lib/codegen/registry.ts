/**
 * Builds Page Object models and the locator registry from the Explorer's observations.
 * Locator priority: getByTestId > getByRole > getByLabel > getByPlaceholder > getByText > semantic CSS.
 * No XPath, no generated class names.
 */
import { locatorCandidates, type Fingerprint } from "@/lib/healing/scoring";
import type { ExplorationResult, ObservedElement } from "@/lib/pipeline/types";
import type { LocatorRegistry, PageModel, RegistryEntry, TestPlan } from "./model";

const ROLE_SUFFIX: Record<string, string> = {
  textbox: "Input",
  searchbox: "Input",
  spinbutton: "Input",
  button: "Button",
  link: "Link",
  combobox: "Select",
  listbox: "Select",
  checkbox: "Checkbox",
  switch: "Switch",
  radio: "Radio",
  tab: "Tab",
  menuitem: "MenuItem",
  heading: "Heading",
};

function words(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function camel(s: string, max = 4): string {
  const w = words(s).slice(0, max).map((x) => x.toLowerCase());
  const out = w.map((x, i) => (i === 0 ? x : x[0].toUpperCase() + x.slice(1))).join("");
  return /^[a-z]/.test(out) ? out : `el${out[0]?.toUpperCase() ?? ""}${out.slice(1)}`;
}

export function pascal(s: string, max = 4): string {
  const c = camel(s, max);
  return c[0].toUpperCase() + c.slice(1);
}

function pathOf(url: string): { path: string; search: string } {
  try {
    const u = new URL(url);
    return { path: u.pathname || "/", search: u.search };
  } catch {
    return { path: "/", search: "" };
  }
}

/** The attribute most test-id values were found in (data-testid preferred on ties). */
export function chooseTestIdAttribute(x: ExplorationResult): string {
  const counts = new Map<string, number>();
  for (const e of x.elements) if (e.testIdAttribute) counts.set(e.testIdAttribute, (counts.get(e.testIdAttribute) ?? 0) + 1);
  let best = "data-testid";
  let n = 0;
  for (const [attr, c] of counts) if (c > n || (c === n && attr === "data-testid")) [best, n] = [attr, c];
  return best;
}

export function fingerprintOf(e: ObservedElement): Fingerprint {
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

/** Login page = the start page when the Explorer logged in with credentials. */
export function loginPageRef(x: ExplorationResult): string | null {
  if (x.login.method !== "credentials" || !x.login.succeeded) return null;
  const start = x.pages.find((p) => p.reachedVia === "start");
  if (!start) return null;
  const hasPassword = x.elements.some((e) => e.pageRef === start.ref && e.inputType === "password");
  return hasPassword ? start.ref : null;
}

/** Elements of the login form: [username, password, submit]. */
export function loginFormRefs(x: ExplorationResult): { username: string; password: string; submit: string } | null {
  const ref = loginPageRef(x);
  if (!ref) return null;
  const els = x.elements.filter((e) => e.pageRef === ref);
  const password = els.find((e) => e.inputType === "password");
  if (!password) return null;
  const sameForm = (e: ObservedElement) => !password.formRef || e.formRef === password.formRef;
  const username = els.find((e) => sameForm(e) && e.ref !== password.ref && (e.role === "textbox" || e.role === "searchbox") && e.inputType !== "password");
  const submit =
    els.find((e) => sameForm(e) && e.role === "button" && (e.inputType === "submit" || /log ?in|sign ?in|submit|continue/i.test(e.name))) ??
    els.find((e) => sameForm(e) && e.role === "button");
  return username && submit ? { username: username.ref, password: password.ref, submit: submit.ref } : null;
}

function memberBase(e: ObservedElement): string {
  const label = e.name || e.label || e.placeholder || e.testId || e.id || e.tag || "element";
  const suffix = ROLE_SUFFIX[e.role] ?? (e.tag === "a" ? "Link" : e.tag === "input" ? "Input" : "Element");
  let base = camel(label, 4);
  if (!base.toLowerCase().endsWith(suffix.toLowerCase())) base += suffix;
  return base;
}

function classNameFor(path: string, isLogin: boolean): string {
  if (isLogin) return "LoginPage";
  if (path === "/" || path === "") return "HomePage";
  const last = path.replace(/\/+$/, "").split("/").filter(Boolean).slice(-2).join(" ").replace(/\.(html?|php|aspx?|jsp)$/i, "");
  return `${pascal(last || "home", 4)}Page`;
}

export interface BuiltModel {
  pages: PageModel[];
  /** explorer page ref → page model */
  pageByRef: Map<string, PageModel>;
  registry: LocatorRegistry;
  /** element ref → registry key */
  keyByRef: Map<string, string>;
}

/** Page models + registry for every element and page the plans actually use (plus the login form). */
export function buildModel(x: ExplorationResult, plans: TestPlan[], baseUrl: string): BuiltModel {
  const testIdAttribute = chooseTestIdAttribute(x);
  const loginRef = loginPageRef(x);
  const login = loginFormRefs(x);
  const elById = new Map(x.elements.map((e) => [e.ref, e]));
  const pageById = new Map(x.pages.map((p) => [p.ref, p]));

  const usedEls = new Set<string>();
  const usedPages = new Set<string>();
  for (const plan of plans) {
    if (!plan.automatable) continue;
    for (const s of plan.steps) {
      if (s.element && elById.has(s.element)) usedEls.add(s.element);
      if (s.page && pageById.has(s.page)) usedPages.add(s.page);
    }
    if (plan.needsLogin && login) [login.username, login.password, login.submit].forEach((r) => usedEls.add(r));
  }
  for (const r of usedEls) usedPages.add(elById.get(r)!.pageRef);
  if (login && plans.some((p) => p.needsLogin)) usedPages.add(loginRef!);

  // One page model per URL path (e.g. item.html?id=1 and ?id=2 share ItemPage).
  const byPath = new Map<string, PageModel>();
  const pageByRef = new Map<string, PageModel>();
  const usedClassNames = new Set<string>();
  for (const ref of [...usedPages].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
    const p = pageById.get(ref)!;
    const { path, search } = pathOf(p.url);
    let model = byPath.get(path);
    if (!model) {
      let className = classNameFor(path, ref === loginRef);
      for (let i = 2; usedClassNames.has(className); i++) className = `${classNameFor(path, false).replace(/Page$/, "")}${i}Page`;
      usedClassNames.add(className);
      model = {
        className,
        fileName: `${className.replace(/Page$/, "").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}.page.ts`,
        path,
        search,
        title: p.title,
        pageRefs: [],
        members: new Map(),
      };
      byPath.set(path, model);
    }
    model.pageRefs.push(ref);
    pageByRef.set(ref, model);
  }

  const elements: Record<string, RegistryEntry> = {};
  const keyByRef = new Map<string, string>();
  for (const ref of [...usedEls].sort()) {
    const e = elById.get(ref)!;
    const model = pageByRef.get(e.pageRef);
    if (!model) continue;
    // Same element seen on two URLs of the same page model (e.g. header link) → reuse member.
    const fp = fingerprintOf(e);
    const existing = [...model.members.entries()].find(([r]) => {
      const o = elById.get(r)!;
      return o.role === e.role && o.name === e.name && o.testId === e.testId && o.placeholder === e.placeholder;
    });
    if (existing) {
      keyByRef.set(ref, `${model.className}.${existing[1]}`);
      continue;
    }
    let member = memberBase(e);
    const taken = new Set(model.members.values());
    for (let i = 2; taken.has(member) || ["page", "ui", "goto", "path"].includes(member); i++) member = `${memberBase(e)}${i}`;
    model.members.set(ref, member);
    const key = `${model.className}.${member}`;
    const [primary, ...fallbacks] = locatorCandidates(fp, testIdAttribute);
    elements[key] = { key, page: model.path, ref, primary, fallbacks, fingerprint: fp, history: [] };
    keyByRef.set(ref, key);
  }

  return {
    pages: [...byPath.values()],
    pageByRef,
    keyByRef,
    registry: {
      version: 1,
      generatedAt: new Date().toISOString(),
      baseUrl,
      testIdAttribute,
      loginPath: loginRef ? pathOf(pageById.get(loginRef)!.url).path : null,
      elements,
    },
  };
}
