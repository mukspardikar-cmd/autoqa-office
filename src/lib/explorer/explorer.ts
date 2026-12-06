/**
 * Explorer Agent — real headless-browser exploration with Playwright.
 *
 *  • Accessibility: page.ariaSnapshot() (YAML baseline) + page.ariaSnapshotJSON()
 *    (roles & accessible names). The removed page.accessibility API is not used.
 *  • DOM: each accessibility node is resolved with getByRole(...).nth(k) to read
 *    real attributes (data-testid / data-test, id, type, placeholder, href, label…).
 *  • Crawl: same-origin only, bounded by pages / depth / time. Follows links and
 *    clicks only link-like anchors and navigation-style buttons — never submits
 *    forms (except the optional login), never clicks delete / pay / logout.
 *  • Secrets: credentials are used inside the browser only and scrubbed from
 *    every string returned.
 */
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "playwright";
import type {
  ExplorationResult,
  NavigationEdge,
  ObservedElement,
  ObservedForm,
  ObservedPage,
} from "@/lib/pipeline/types";

export interface ExploreOptions {
  url: string;
  credentials?: { username: string; password: string } | null;
  storageState?: StorageStateLike | null;
  maxPages?: number;
  maxDepth?: number;
  maxClicksPerPage?: number;
  navTimeoutMs?: number;
  budgetMs?: number;
  onProgress?: (p: { message: string; fraction: number; url?: string; title?: string }) => void;
  signal?: AbortSignal;
  /** Test seam: supply a browser launcher. */
  launch?: () => Promise<Browser>;
}

export interface StorageStateLike {
  cookies: unknown[];
  origins: unknown[];
}

export type ExplorerErrorCode = "invalid_url" | "browser_missing" | "launch_failed" | "navigation" | "crashed" | "aborted";

export class ExplorerError extends Error {
  constructor(
    readonly code: ExplorerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ExplorerError";
  }
}

const INTERACTIVE_ROLES = new Set([
  "link", "button", "textbox", "searchbox", "checkbox", "radio", "combobox", "listbox",
  "switch", "slider", "spinbutton", "tab", "menuitem", "menuitemcheckbox", "menuitemradio",
]);
const LANDMARKS = new Set(["banner", "navigation", "main", "contentinfo", "complementary", "form", "search", "region", "dialog"]);
/** Never click these during exploration. */
const DENY = /\b(log ?out|sign ?out|delete|remove|add to|add|pay|purchase|place order|order now|finish|confirm|submit|buy|reset|unsubscribe|send|save|apply|book|upload|cancel (my )?(account|subscription)|close account|transfer|checkout now)\b/i;
/** Buttons that usually only navigate or reveal UI. */
const SAFE_BUTTON = /\b(back|cancel|continue shopping|checkout|next page|menu|open|close|view|details|more|home|browse|show|explore|products?)\b/i;
const FILE_EXT = /\.(pdf|zip|png|jpe?g|gif|svg|mp4|mp3|docx?|xlsx?|csv|dmg|exe)(\?|$)/i;
const TEST_ID_ATTRS = ["data-testid", "data-test", "data-qa", "data-cy", "data-test-id"] as const;
const MAX_ELEMENTS_PER_PAGE = 150;

// ------------------------------------------------------------------ public API

export async function explore(opts: ExploreOptions): Promise<ExplorationResult> {
  const started = Date.now();
  const startUrl = normalizeStartUrl(opts.url);
  const maxPages = clamp(opts.maxPages ?? 8, 1, 30);
  const maxDepth = clamp(opts.maxDepth ?? 3, 0, 6);
  const maxClicks = clamp(opts.maxClicksPerPage ?? 8, 0, 25);
  const navTimeout = clamp(opts.navTimeoutMs ?? 30_000, 3_000, 120_000);
  const budget = clamp(opts.budgetMs ?? 180_000, 10_000, 900_000);
  const progress = opts.onProgress ?? (() => {});
  const secrets = [opts.credentials?.password, opts.credentials?.username].filter((x): x is string => Boolean(x && x.length >= 2));
  const scrub = (t: string) => scrubSecrets(t, secrets);
  const overBudget = () => Date.now() - started > budget;
  const checkAbort = () => {
    if (opts.signal?.aborted) throw new ExplorerError("aborted", "Exploration was cancelled.");
  };

  const warnings: string[] = [];
  const pages: ObservedPage[] = [];
  const elements: ObservedElement[] = [];
  const forms: ObservedForm[] = [];
  const navigation: NavigationEdge[] = [];
  const login: ExplorationResult["login"] = {
    attempted: false,
    succeeded: false,
    method: opts.storageState ? "storageState" : opts.credentials ? "credentials" : "none",
    note: "",
  };

  progress({ message: "Launching headless Chromium…", fraction: 0.02 });
  let browser: Browser;
  try {
    browser = opts.launch ? await opts.launch() : await (await import("playwright")).chromium.launch({ headless: true });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (/Executable doesn't exist|browserType\.launch.*install|npx playwright install/i.test(msg)) {
      throw new ExplorerError("browser_missing", "Chromium for Playwright is not installed. Run: npx playwright install chromium");
    }
    throw new ExplorerError("launch_failed", `Could not launch Chromium: ${firstLine(msg)}`);
  }

  let context: BrowserContext | null = null;
  let crashed = false;
  try {
    context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      storageState: (opts.storageState ?? undefined) as BrowserContextOptions["storageState"],
    });
    context.setDefaultTimeout(10_000);
    context.setDefaultNavigationTimeout(navTimeout);
    const ownPages = new Set<Page>();
    let creatingOwn = false;
    const openPage = async () => {
      creatingOwn = true;
      const p = await context!.newPage().finally(() => {
        creatingOwn = false;
      });
      ownPages.add(p);
      p.on("crash", () => {
        crashed = true;
      });
      return p;
    };
    let pageRef: Page = await openPage();
    // Close popups / new tabs opened by clicks — exploration stays in one tab.
    context.on("page", (p) => {
      if (!creatingOwn && !ownPages.has(p)) void p.close().catch(() => {});
    });
    const page = () => pageRef;

    // ---------------------------------------------------------------- start page
    checkAbort();
    progress({ message: `Navigating to ${startUrl}`, fraction: 0.05, url: startUrl });
    const first = await gotoSafe(page(), startUrl, navTimeout);
    if (!first.ok) throw new ExplorerError("navigation", `Could not open ${startUrl}: ${first.error}`);
    const origin = new URL(page().url()).origin;

    const visited = new Set<string>();
    const queue: { url: string; depth: number; via: string; from: string | null; viaRef: string | null; label: string }[] = [];

    const capture = async (depth: number, via: string): Promise<ObservedPage> => {
      const ref = `P${pages.length + 1}`;
      const snap = await capturePage(page(), ref, scrub);
      const p: ObservedPage = {
        ref,
        url: scrub(page().url()),
        title: scrub(await page().title().catch(() => "")),
        depth,
        reachedVia: via,
        ariaSnapshot: snap.ariaSnapshot,
        headings: snap.headings,
        elementCount: snap.elements.length,
      };
      pages.push(p);
      elements.push(...snap.elements);
      forms.push(...snap.forms);
      visited.add(urlKey(page().url()));
      progress({
        message: `${ref} "${p.title || p.url}" — ${snap.elements.length} interactive elements, ${snap.forms.length} form(s)`,
        fraction: Math.min(0.95, pages.length / maxPages),
        url: p.url,
        title: p.title,
      });
      return p;
    };

    let current = await capture(0, "start");

    // ---------------------------------------------------------------- login
    if (opts.credentials && !opts.storageState) {
      login.attempted = true;
      progress({ message: "Login form handling: filling the provided credentials (not logged)…", fraction: 0.15 });
      const res = await performLogin(page(), opts.credentials, navTimeout);
      login.succeeded = res.ok;
      login.note = scrub(res.note);
      progress({ message: res.ok ? `Login succeeded → ${new URL(page().url()).pathname}` : `Login not completed: ${login.note}`, fraction: 0.2 });
      if (!res.ok) warnings.push(`Login: ${login.note}`);
      if (res.ok && urlKey(page().url()) !== urlKey(current.url)) {
        const before = current.ref;
        current = await capture(1, "login");
        navigation.push({ fromPage: before, toPage: current.ref, via: res.submitRef ?? "", label: "Login" });
      }
    } else if (opts.storageState) {
      login.note = "Session restored from storageState.json.";
    }

    // ---------------------------------------------------------------- crawl
    const enqueueFrom = async (p: ObservedPage) => {
      if (p.depth >= maxDepth) return;
      const pageEls = elements.filter((e) => e.pageRef === p.ref);

      // 1) plain same-origin links: no click needed
      for (const el of pageEls) {
        if (el.role !== "link" || !el.href) continue;
        const target = resolveSameOrigin(el.href, p.url, origin);
        if (!target || DENY.test(el.name) || FILE_EXT.test(target)) continue;
        if (visited.has(urlKey(target)) || queue.some((q) => urlKey(q.url) === urlKey(target))) continue;
        queue.push({ url: target, depth: p.depth + 1, via: `link "${el.name || el.testId || el.ref}"`, from: p.ref, viaRef: el.ref, label: el.name || el.testId || "link" });
      }

      // 2) click-to-navigate candidates (SPA anchors without href, navigation buttons)
      const clickables = pageEls
        .filter((el) => {
          const label = `${el.name} ${el.testId ?? ""}`;
          if (DENY.test(label) || el.disabled) return false;
          const anchorNoHref = el.tag === "a" && (!el.href || el.href === "#" || el.href.startsWith("javascript:"));
          const safeButton = el.role === "button" && SAFE_BUTTON.test(label) && !(el.formRef && el.inputType === "submit");
          return anchorNoHref || safeButton;
        })
        .filter((el, i, a) => a.findIndex((x) => `${x.role}|${x.name}|${x.testId}` === `${el.role}|${el.name}|${el.testId}`) === i)
        .slice(0, maxClicks);

      for (const el of clickables) {
        if (overBudget() || pages.length + queue.length >= maxPages * 2) break;
        checkAbort();
        const back = await gotoSafe(page(), p.url, navTimeout);
        if (!back.ok) break;
        const before = page().url();
        try {
          await locatorFor(page(), el).click({ timeout: 4_000 });
          await page().waitForURL((u) => u.href !== before, { timeout: 3_000 }).catch(() => {});
        } catch {
          continue; // element not clickable in this state — skip quietly
        }
        const after = page().url();
        const target = resolveSameOrigin(after, after, origin);
        if (!target || urlKey(target) === urlKey(before)) continue;
        progress({ message: `Clicked ${el.role} "${el.name || el.testId}" → ${new URL(target).pathname}`, fraction: Math.min(0.95, pages.length / maxPages), url: target });
        if (visited.has(urlKey(target))) {
          const known = pages.find((x) => urlKey(x.url) === urlKey(target));
          if (known) navigation.push({ fromPage: p.ref, toPage: known.ref, via: el.ref, label: el.name || el.testId || el.role });
          continue;
        }
        if (!queue.some((q) => urlKey(q.url) === urlKey(target))) {
          queue.push({ url: target, depth: p.depth + 1, via: `click ${el.role} "${el.name || el.testId}"`, from: p.ref, viaRef: el.ref, label: el.name || el.testId || el.role });
        }
      }
    };

    await enqueueFrom(current);
    // Prefer breadth across *different* paths (e.g. one product page, not all six).
    while (queue.length && pages.length < maxPages && !overBudget()) {
      checkAbort();
      if (crashed) {
        warnings.push("The page crashed; continuing in a fresh tab.");
        pageRef = await openPage();
        crashed = false;
      }
      queue.sort((a, b) => a.depth - b.depth || seenPathScore(a.url, pages) - seenPathScore(b.url, pages));
      const next = queue.shift()!;
      if (visited.has(urlKey(next.url))) continue;
      const nav = await gotoSafe(page(), next.url, navTimeout);
      if (!nav.ok) {
        warnings.push(scrub(`Could not open ${next.url}: ${nav.error}`));
        continue;
      }
      if (new URL(page().url()).origin !== origin) continue;
      if (visited.has(urlKey(page().url()))) {
        const known = pages.find((x) => urlKey(x.url) === urlKey(page().url()));
        if (known && next.from) navigation.push({ fromPage: next.from, toPage: known.ref, via: next.viaRef ?? "", label: next.label });
        continue;
      }
      const captured = await capture(next.depth, next.via);
      if (next.from) navigation.push({ fromPage: next.from, toPage: captured.ref, via: next.viaRef ?? "", label: next.label });
      await enqueueFrom(captured);
    }
    if (overBudget()) warnings.push(`Exploration stopped after the ${Math.round(budget / 1000)}s time budget.`);
    if (queue.length && pages.length >= maxPages) warnings.push(`Page limit (${maxPages}) reached; ${queue.length} more same-origin page(s) were not visited.`);

    progress({ message: `Exploration finished: ${pages.length} page(s), ${elements.length} elements.`, fraction: 1 });
    return {
      startUrl: scrub(startUrl),
      finalUrl: scrub(page().url()),
      pages,
      elements,
      forms,
      navigation,
      login,
      warnings,
      durationMs: Date.now() - started,
    };
  } catch (e) {
    if (e instanceof ExplorerError) throw e;
    const msg = scrub(firstLine((e as Error).message ?? String(e)));
    if (/Target (page, context or browser )?(has been )?closed|browser has disconnected|crash/i.test(msg)) {
      throw new ExplorerError("crashed", `The browser crashed or closed unexpectedly: ${msg}`);
    }
    throw new ExplorerError("navigation", msg);
  } finally {
    await context?.close().catch(() => {});
    await browser.close().catch(() => {});
  }
}

// ------------------------------------------------------------------ helpers

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : lo));
}

function firstLine(s: string) {
  return s.split("\n").find((l) => l.trim())?.trim().slice(0, 240) ?? "unknown error";
}

export function normalizeStartUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new ExplorerError("invalid_url", `Invalid URL: "${raw}".`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new ExplorerError("invalid_url", "Only http(s) URLs can be explored.");
  return u.href;
}

export function urlKey(u: string): string {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname.replace(/\/$/, "") || "/"}${x.search}`;
  } catch {
    return u;
  }
}

function resolveSameOrigin(href: string, base: string, origin: string): string | null {
  if (!href || href.startsWith("#") || /^(javascript|mailto|tel|data):/i.test(href)) return null;
  try {
    const u = new URL(href, base);
    if (u.origin !== origin) return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}

/** Lower score = path not seen yet → explore first. */
function seenPathScore(url: string, pages: ObservedPage[]): number {
  try {
    const path = new URL(url).pathname;
    return pages.filter((p) => new URL(p.url).pathname === path).length;
  } catch {
    return 0;
  }
}

export function scrubSecrets(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s) out = out.split(s).join("[redacted]");
  return out;
}

async function gotoSafe(page: Page, url: string, timeout: number): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
    if (res && res.status() >= 400) return { ok: false, error: `HTTP ${res.status()} ${res.statusText()}`.trim() };
    return { ok: true };
  } catch (e) {
    const msg = firstLine((e as Error).message ?? String(e));
    if (/Timeout/i.test(msg)) return { ok: false, error: `navigation timed out after ${Math.round(timeout / 1000)}s` };
    const net = msg.match(/net::ERR_[A-Z_]+/)?.[0];
    return { ok: false, error: net ?? msg };
  }
}

// ------------------------------------------------------------------ page capture

interface AriaNode {
  role: string;
  name: string;
  landmark: string | null;
}

interface RawDom {
  tag: string;
  testId: string | null;
  testIdAttribute: string | null;
  id: string | null;
  inputType: string | null;
  placeholder: string | null;
  label: string | null;
  href: string | null;
  formIndex: number | null;
  disabled: boolean;
  text: string;
}

function flattenAria(nodes: unknown, landmark: string | null, out: AriaNode[], headings: string[]) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (typeof n !== "object" || n === null) continue;
    const node = n as { role?: string; name?: string; children?: unknown };
    const role = node.role ?? "";
    const name = (node.name ?? "").toString();
    if (role === "heading" && name) headings.push(name);
    if (INTERACTIVE_ROLES.has(role)) out.push({ role, name, landmark });
    flattenAria(node.children, LANDMARKS.has(role) ? role : landmark, out, headings);
  }
}

/** Runs in the browser: read attributes of each element and mark it as seen. */
function readDomAttrs(els: Element[], testIdAttrs: readonly string[]): RawDom[] {
  const forms = Array.from(document.forms);
  return els.map((el) => {
    el.setAttribute("data-autoqa-seen", "1");
    let testId: string | null = null;
    let testIdAttribute: string | null = null;
    for (const a of testIdAttrs) {
      const v = el.getAttribute(a);
      if (v) {
        testId = v;
        testIdAttribute = a;
        break;
      }
    }
    const input = el as HTMLInputElement;
    const labelEl = (input.labels && input.labels[0]) || null;
    const labelledBy = el.getAttribute("aria-labelledby");
    const label = labelEl?.textContent?.trim() || (labelledBy ? document.getElementById(labelledBy)?.textContent?.trim() : null) || null;
    const form = el.closest("form");
    return {
      tag: el.tagName.toLowerCase(),
      testId,
      testIdAttribute,
      id: el.id || null,
      inputType: el.getAttribute("type"),
      placeholder: el.getAttribute("placeholder"),
      label,
      href: el.getAttribute("href"),
      formIndex: form ? forms.indexOf(form) : null,
      disabled: (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true",
      text: (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80),
    };
  });
}

async function capturePage(page: Page, pageRef: string, scrub: (t: string) => string) {
  const ariaSnapshot = scrub(await page.ariaSnapshot({ timeout: 10_000 }).catch(() => ""));
  const json = await page.ariaSnapshotJSON({ timeout: 10_000 }).catch(() => [] as unknown[]);
  const nodes: AriaNode[] = [];
  const headings: string[] = [];
  flattenAria(json, null, nodes, headings);

  // Resolve every accessibility node to its DOM element (role order == DOM order).
  const byRole = new Map<string, RawDom[]>();
  for (const role of new Set(nodes.map((n) => n.role))) {
    const doms = await page
      .getByRole(role as Parameters<Page["getByRole"]>[0])
      .evaluateAll(readDomAttrs, TEST_ID_ATTRS)
      .catch(() => [] as RawDom[]);
    byRole.set(role, doms);
  }
  const roleCounters = new Map<string, number>();
  const elements: ObservedElement[] = [];

  const push = (role: string, name: string, landmark: string | null, dom: RawDom | undefined) => {
    if (elements.length >= MAX_ELEMENTS_PER_PAGE) return;
    const ref = `${pageRef}-E${elements.length + 1}`;
    const el: ObservedElement = {
      ref,
      pageRef,
      role,
      name: scrub(name),
      tag: dom?.tag ?? "",
      testId: dom?.testId ?? null,
      testIdAttribute: dom?.testIdAttribute ?? null,
      id: dom?.id ?? null,
      inputType: dom?.inputType ?? null,
      placeholder: dom?.placeholder ? scrub(dom.placeholder) : null,
      label: dom?.label ? scrub(dom.label) : null,
      href: dom?.href ?? null,
      landmark: landmark ?? (dom?.formIndex != null ? "form" : null),
      formRef: dom?.formIndex != null && dom.formIndex >= 0 ? `${pageRef}-F${dom.formIndex + 1}` : null,
      disabled: dom?.disabled ?? false,
      locator: "",
    };
    el.locator = bestLocator(el);
    elements.push(el);
  };

  for (const n of nodes) {
    const k = roleCounters.get(n.role) ?? 0;
    roleCounters.set(n.role, k + 1);
    push(n.role, n.name, n.landmark, byRole.get(n.role)?.[k]);
  }

  // Test-hook elements that have no interactive role (e.g. an <a> without href used as a SPA link).
  const hookSelector = TEST_ID_ATTRS.map((a) => `[${a}]`).join(",");
  const hooks = await page
    .locator(`:is(${hookSelector}):not([data-autoqa-seen]):is(a, button, input, select, textarea, [onclick], [tabindex])`)
    .evaluateAll(readDomAttrs, TEST_ID_ATTRS)
    .catch(() => [] as RawDom[]);
  for (const d of hooks) push("generic", d.text, null, d);

  // Forms
  const forms: ObservedForm[] = [];
  const formRefs = [...new Set(elements.map((e) => e.formRef).filter((f): f is string => Boolean(f)))];
  for (const fr of formRefs) {
    const inForm = elements.filter((e) => e.formRef === fr);
    const submit = inForm.find((e) => e.role === "button" && (e.inputType === "submit" || e.tag === "button")) ?? null;
    forms.push({
      ref: fr,
      pageRef,
      name: submit?.name ? `${submit.name} form` : `Form ${fr.split("-F")[1]}`,
      fieldRefs: inForm.filter((e) => ["textbox", "searchbox", "combobox", "checkbox", "radio", "spinbutton", "listbox", "switch"].includes(e.role)).map((e) => e.ref),
      submitRef: submit?.ref ?? null,
    });
  }
  return { ariaSnapshot, headings: headings.slice(0, 20).map(scrub), elements, forms };
}

const DYNAMIC_ID = /(\d{4,}|[a-f0-9]{8,}|^:r\w+:$|^ember\d+|^react-|^mui-\d+)/i;

/** Locator text following the project priority: testId > role+name > label > placeholder > text > css. */
export function bestLocator(el: Pick<ObservedElement, "testId" | "role" | "name" | "label" | "placeholder" | "id" | "tag">): string {
  const q = (v: string) => JSON.stringify(v);
  if (el.testId) return `getByTestId(${q(el.testId)})`;
  if (el.role && el.role !== "generic" && el.name) return `getByRole(${q(el.role)}, { name: ${q(el.name)} })`;
  if (el.label) return `getByLabel(${q(el.label)})`;
  if (el.placeholder) return `getByPlaceholder(${q(el.placeholder)})`;
  if (el.name) return `getByText(${q(el.name)})`;
  if (el.id && !DYNAMIC_ID.test(el.id)) return `locator(${q(`#${el.id}`)})`;
  return el.role && el.role !== "generic" ? `getByRole(${q(el.role)})` : `locator(${q(el.tag || "*")})`;
}

/** Build a live Playwright locator for an observed element. */
function locatorFor(page: Page, el: ObservedElement) {
  if (el.testId && el.testIdAttribute) return page.locator(`[${el.testIdAttribute}=${JSON.stringify(el.testId)}]`).first();
  if (el.role !== "generic" && el.name) return page.getByRole(el.role as Parameters<Page["getByRole"]>[0], { name: el.name, exact: true }).first();
  if (el.id) return page.locator(`[id=${JSON.stringify(el.id)}]`).first();
  return page.getByText(el.name, { exact: true }).first();
}

// ------------------------------------------------------------------ login

export async function performLogin(
  page: Page,
  creds: { username: string; password: string },
  navTimeout: number,
): Promise<{ ok: boolean; note: string; submitRef: string | null }> {
  const blocked = await detectBlocker(page);
  if (blocked) return { ok: false, note: `${blocked} detected — AutoQA does not bypass it. Provide a storageState.json from a manual login instead.`, submitRef: null };

  const password = page.locator('input[type="password"]:visible').first();
  if ((await password.count()) === 0) return { ok: false, note: "No password field on the start page; credentials were not used.", submitRef: null };

  const form = page.locator("form").filter({ has: password }).first();
  const scope = (await form.count()) ? form : page.locator("body");
  const username = scope.locator('input[type="email"]:visible, input[type="text"]:visible, input:not([type]):visible').first();
  if ((await username.count()) === 0) return { ok: false, note: "Could not find a username/email field next to the password field.", submitRef: null };

  const before = page.url();
  await username.fill(creds.username);
  await password.fill(creds.password);

  const submit = scope.locator('button[type="submit"]:visible, input[type="submit"]:visible').first();
  const named = page.getByRole("button", { name: /log ?in|sign ?in|submit|continue|next/i }).first();
  if (await submit.count()) await submit.click();
  else if (await named.count()) await named.click();
  else await password.press("Enter");

  await Promise.race([
    page.waitForURL((u) => u.href !== before, { timeout: Math.min(navTimeout, 15_000) }),
    page.locator('input[type="password"]:visible').first().waitFor({ state: "detached", timeout: Math.min(navTimeout, 15_000) }),
  ]).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});

  // Success = the password field is gone. A URL change alone is not enough
  // (many sites re-render the login form at /login with an error).
  const stillPassword = (await page.locator('input[type="password"]:visible').count()) > 0;
  if (!stillPassword) {
    const mfa = await detectBlocker(page);
    if (mfa) return { ok: false, note: `${mfa} required after sign-in — AutoQA does not bypass it.`, submitRef: null };
    return { ok: true, note: "Logged in with the provided credentials.", submitRef: null };
  }
  const alert = await page
    .locator('[role="alert"]:visible, [data-test="error"]:visible, .error:visible, .alert-danger:visible')
    .first()
    .textContent({ timeout: 1_000 })
    .catch(() => null);
  return { ok: false, note: alert ? `Site reported: "${alert.trim().slice(0, 160)}"` : "Still on the login form after submitting.", submitRef: null };
}

export async function detectBlocker(page: Page): Promise<string | null> {
  const captcha = await page
    .locator('iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], .g-recaptcha, .h-captcha, [data-sitekey]')
    .count()
    .catch(() => 0);
  if (captcha) return "CAPTCHA";
  const body = (await page.locator("body").innerText({ timeout: 2_000 }).catch(() => "")).slice(0, 5_000);
  if (/\b(verification code|one[- ]time (pass)?code|two[- ]factor|2fa|authenticator app|security code)\b/i.test(body)) {
    const codeInput = await page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').count().catch(() => 0);
    if (codeInput) return "Multi-factor authentication";
  }
  return null;
}
