/**
 * Regression scan: re-observe the baseline pages, diff their semantic UI against the
 * Explorer baseline + locator registry, find broken locators, propose (never apply)
 * replacements and work out which test cases are impacted.
 * Server-only.
 */
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import type { LocatorRegistry, RegistryEntry } from "@/lib/codegen/model";
import { performLogin } from "@/lib/explorer/explorer";
import {
  collectCandidates,
  decide,
  fingerprintOf,
  locatorCandidates,
  normalize,
  rankCandidates,
  scoreCandidate,
  toPlaywrightLocator,
  type Candidate,
  type LocatorHost,
  type Fingerprint,
  type LocatorSpec,
} from "@/lib/healing/scoring";
import type { ElementChange, ExplorationResult, HealingProposal, ImpactedTest, RegressionReport, TraceEntry } from "@/lib/pipeline/types";

export interface ScanOptions {
  registry: LocatorRegistry;
  exploration: ExplorationResult;
  trace: TraceEntry[];
  note: string;
  credentials: { username: string; password: string } | null;
  storageState: { cookies: unknown[]; origins: unknown[] } | null;
  baselineAt: string;
  launch?: () => Promise<Browser>;
  navTimeoutMs?: number;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export interface ScanResult {
  report: RegressionReport;
  proposals: HealingProposal[];
}

const INTERACTIVE = new Set(["button", "link", "textbox", "searchbox", "combobox", "listbox", "checkbox", "radio", "switch", "spinbutton", "tab", "menuitem"]);

/** Live locator for a registry spec (shared module; test ids as CSS — no process-global setting). */
export function toPwLocator(page: Page, spec: LocatorSpec, testIdAttribute: string) {
  return toPlaywrightLocator(page as unknown as LocatorHost<Locator>, spec, testIdAttribute);
}

const describe = (f: Partial<Fingerprint>) =>
  [f.role, f.name ? `"${f.name}"` : "", f.testId ? `[${f.testIdAttribute ?? "test-id"}=${f.testId}]` : "", f.placeholder ? `placeholder "${f.placeholder}"` : ""].filter(Boolean).join(" ");

/** Which attributes differ between a baseline fingerprint and its live match. */
function diffAttrs(fp: Fingerprint, c: Candidate): string[] {
  const out: string[] = [];
  const cmp = (k: keyof Fingerprint, label: string) => {
    const a = fp[k];
    const b = c[k];
    if (normalize(a as string) && normalize(a as string) !== normalize(b as string)) out.push(`${label}: ${a ?? "∅"} → ${b ?? "∅"}`);
  };
  cmp("name", "name");
  cmp("testId", "test id");
  cmp("placeholder", "placeholder");
  cmp("label", "label");
  cmp("role", "role");
  return out;
}

function urlForPath(x: ExplorationResult, path: string): string | null {
  for (const p of x.pages) {
    try {
      if (new URL(p.url).pathname === path) return p.url;
    } catch {
      /* ignore */
    }
  }
  return null;
}

const words = (s: string) =>
  new Set(
    s
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !["page", "button", "field", "input", "link", "test", "with", "that", "this", "from", "changed", "change", "release", "should", "will", "have"].includes(w)),
  );

export async function scanRegression(opts: ScanOptions): Promise<ScanResult> {
  const { registry, exploration: x } = opts;
  const navTimeout = opts.navTimeoutMs ?? 30_000;
  const progress = opts.onProgress ?? (() => {});
  const entries = Object.values(registry.elements);
  const byPage = new Map<string, RegistryEntry[]>();
  for (const e of entries) byPage.set(e.page, [...(byPage.get(e.page) ?? []), e]);
  // Every page the Explorer saw (same origin) plus every page the registry uses; login page first
  // (unauthenticated), then the rest in exploration order.
  const origin = (() => {
    try {
      return new URL(registry.baseUrl).origin;
    } catch {
      return "";
    }
  })();
  const explored: string[] = [];
  for (const p of x.pages) {
    try {
      const u = new URL(p.url);
      if ((!origin || u.origin === origin) && !explored.includes(u.pathname)) explored.push(u.pathname);
    } catch {
      /* ignore */
    }
  }
  const pagePaths = [...new Set([...explored, ...byPage.keys()])].sort((a, b) => (a === registry.loginPath ? -1 : b === registry.loginPath ? 1 : 0));

  const changes: ElementChange[] = [];
  const pageErrors: string[] = [];
  const broken: string[] = [];
  const proposals: HealingProposal[] = [];
  const changedKeys = new Set<string>();
  const changedPages = new Set<string>();
  let scanned = 0;

  const browser = opts.launch ? await opts.launch() : await (await import("playwright")).chromium.launch({ headless: true });
  let anon: BrowserContext | null = null;
  let auth: BrowserContext | null = null;
  try {
    anon = await browser.newContext();
    auth = await browser.newContext(opts.storageState ? { storageState: opts.storageState as never } : {});
    let loggedIn = Boolean(opts.storageState);

    for (const path of pagePaths) {
      if (opts.signal?.aborted) break;
      const url = urlForPath(x, path) ?? new URL(path, registry.baseUrl).href;
      const isLogin = path === registry.loginPath;
      const ctx = isLogin ? anon : auth;
      const page = await ctx.newPage();
      try {
        if (!isLogin && !loggedIn && opts.credentials && registry.loginPath) {
          progress("Logging in for the regression scan (credentials are not logged)…");
          await page.goto(new URL(registry.loginPath, registry.baseUrl).href, { timeout: navTimeout, waitUntil: "domcontentloaded" });
          const r = await performLogin(page, opts.credentials, navTimeout);
          if (!r.ok) {
            pageErrors.push(`Login failed before scanning: ${r.note}`);
          } else {
            loggedIn = true;
            progress("Logged in — scanning the pages behind the login.");
          }
        }
        progress(`Scanning ${path}…`);
        const resp = await page.goto(url, { timeout: navTimeout, waitUntil: "domcontentloaded" }).catch((e: Error) => {
          pageErrors.push(`${path}: ${e.message.split("\n")[0]}`);
          return null;
        });
        if (!resp) continue;
        await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
        const landed = new URL(page.url()).pathname;
        if (!isLogin && registry.loginPath && landed === registry.loginPath && landed !== path) {
          pageErrors.push(`${path}: redirected to the login page — authentication/session problem (scan of this page skipped).`);
          continue;
        }
        const live: Candidate[] = await page.evaluate(collectCandidates, registry.testIdAttribute);
        if (resp.status() >= 400) {
          // Static SPA hosts (e.g. SauceDemo) answer deep links with 404 but still render the app.
          // Only a page that rendered nothing usable is an error.
          let known = 0;
          for (const e of byPage.get(path) ?? []) if ((await toPwLocator(page, e.primary, registry.testIdAttribute).count().catch(() => 0)) > 0) known++;
          if (known === 0 && live.filter((c) => c.visible).length < 3) {
            pageErrors.push(`${path}: HTTP ${resp.status()} and the page rendered no usable content`);
            continue;
          }
          progress(`${path} answered HTTP ${resp.status()} but rendered the app (single-page app host) — scanned.`);
        }
        scanned++;

        // ---- registry locators
        for (const e of byPage.get(path) ?? []) {
          const count = await toPwLocator(page, e.primary, registry.testIdAttribute).count().catch(() => 0);
          if (count === 1) {
            const ranked = rankCandidates(e.fingerprint, live.map((c) => ({ ...c, visible: true })));
            const top = ranked[0];
            if (top && top.score < 0.97) {
              const d = diffAttrs(e.fingerprint, top.candidate);
              if (d.length) {
                changedKeys.add(e.key);
                changes.push({ kind: "changed", page: path, key: e.key, description: `${e.key}: ${d.join("; ")} (primary locator still works)`, before: describe(e.fingerprint), after: describe(top.candidate) });
              }
            }
            continue;
          }
          broken.push(e.key);
          changedKeys.add(e.key);
          const ranked = rankCandidates(e.fingerprint, live);
          const d = decide(e.fingerprint, ranked, "regression scan");
          let spec: LocatorSpec | null = null;
          if (d.best && d.decision !== "none") {
            for (const c of locatorCandidates(d.best.candidate, registry.testIdAttribute)) {
              if ((await toPwLocator(page, c, registry.testIdAttribute).count().catch(() => 0)) === 1) {
                spec = c;
                break;
              }
            }
          }
          const users = opts.trace.filter((t) => t.locatorKeys.includes(e.key)).map((t) => t.testCaseId);
          proposals.push({
            id: `P-${proposals.length + 1}`,
            key: e.key,
            page: path,
            testCaseIds: users,
            oldLocator: e.primary.expr,
            newLocator: spec?.expr ?? null,
            newSpec: spec,
            confidence: d.confidence,
            margin: d.margin,
            decision: spec ? "proposed" : "unhealed",
            via: spec ? "semantic" : "none",
            reason: count > 1 ? `primary locator now matches ${count} elements; ${d.reason}` : spec ? d.reason : d.reason,
            source: "regression-scan",
            status: spec ? "pending" : "n/a",
          });
          changes.push({
            kind: spec ? "changed" : "removed",
            page: path,
            key: e.key,
            description: spec ? `${e.key}: ${diffAttrs(e.fingerprint, d.best!.candidate).join("; ") || "locator no longer matches"}` : `${e.key} (${describe(e.fingerprint)}) not found — ${d.reason}`,
            before: describe(e.fingerprint),
            after: spec && d.best ? describe(d.best.candidate) : null,
          });
        }

        // ---- page-level semantic diff vs. the Explorer baseline
        const baseRefs = x.pages.filter((p) => {
          try {
            return new URL(p.url).pathname === path;
          } catch {
            return false;
          }
        });
        const baseEls = x.elements.filter((el) => el.pageRef === baseRefs[0]?.ref && (INTERACTIVE.has(el.role) || el.testId));
        const registryRefs = new Set((byPage.get(path) ?? []).map((e) => e.ref));
        const matched = new Set<number>();
        // Match on semantics only: an element that is present but currently hidden (closed burger
        // menu, collapsed accordion, inactive tab) is NOT removed or changed. The visibility
        // penalty of the healing scorer is meant for choosing a click target, not for diffing.
        const present = live.map((c) => ({ ...c, visible: true }));
        const hiddenIdx = new Set(live.filter((c) => !c.visible).map((c) => c.index));
        let hiddenPresent = 0;
        for (const el of baseEls) {
          if (registryRefs.has(el.ref)) {
            // already reported above; still mark its live match as seen
            const top = rankCandidates(fingerprintOf(el), present)[0];
            if (top && top.score >= 0.55) matched.add(top.candidate.index);
            continue;
          }
          const fp = fingerprintOf(el);
          const top = rankCandidates(fp, present).find((r) => !matched.has(r.candidate.index));
          if (top && top.score >= 0.55 && hiddenIdx.has(top.candidate.index)) {
            matched.add(top.candidate.index);
            hiddenPresent++;
            continue;
          }
          if (!top || top.score < 0.55) {
            changedPages.add(path);
            changes.push({ kind: "removed", page: path, key: null, description: `${describe(fp)} is no longer on the page`, before: describe(fp), after: null });
            continue;
          }
          matched.add(top.candidate.index);
          const d = diffAttrs(fp, top.candidate);
          if (d.length && top.score < 0.97) {
            changedPages.add(path);
            changes.push({ kind: "changed", page: path, key: null, description: `${describe(fp)}: ${d.join("; ")}`, before: describe(fp), after: describe(top.candidate) });
          }
        }
        if (hiddenPresent) progress(`${path}: ${hiddenPresent} baseline element(s) are present but hidden (e.g. a closed menu) — not counted as changes.`);
        if (baseEls.length) {
          for (const c of live) {
            if (matched.has(c.index) || !c.visible || !INTERACTIVE.has(c.role) || !c.name) continue;
            const best = Math.max(0, ...baseEls.map((el) => scoreCandidate(fingerprintOf(el), c).score));
            if (best >= 0.55) continue;
            changedPages.add(path);
            changes.push({ kind: "added", page: path, key: null, description: `new ${describe(c)}`, before: null, after: describe(c) });
            if (changes.filter((ch) => ch.kind === "added" && ch.page === path).length >= 15) break;
          }
        }
      } finally {
        await page.close().catch(() => undefined);
      }
    }
  } finally {
    await anon?.close().catch(() => undefined);
    await auth?.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }

  // ---- impact analysis
  const noteWords = words(opts.note);
  const impacted: ImpactedTest[] = [];
  for (const t of opts.trace) {
    if (!t.automated) continue;
    const reasons: string[] = [];
    const brokenUsed = t.locatorKeys.filter((k) => broken.includes(k));
    const changedUsed = t.locatorKeys.filter((k) => changedKeys.has(k) && !broken.includes(k));
    if (brokenUsed.length) reasons.push(`uses broken locator${brokenUsed.length > 1 ? "s" : ""} ${brokenUsed.join(", ")}`);
    if (changedUsed.length) reasons.push(`uses changed element${changedUsed.length > 1 ? "s" : ""} ${changedUsed.join(", ")}`);
    const pages = t.pages.filter((p) => changedPages.has(p));
    if (pages.length) reasons.push(`visits changed page${pages.length > 1 ? "s" : ""} ${pages.join(", ")}`);
    if (noteWords.size) {
      const hay = words(`${t.title} ${t.pages.join(" ")} ${t.locatorKeys.join(" ")}`);
      const hit = [...noteWords].filter((w) => hay.has(w));
      if (hit.length) reasons.push(`change note mentions ${hit.slice(0, 3).map((w) => `"${w}"`).join(", ")}`);
    }
    if (reasons.length) impacted.push({ testCaseId: t.testCaseId, reqId: t.reqId, title: t.title, reasons });
  }
  // most reasons first
  impacted.sort((a, b) => b.reasons.length - a.reasons.length);

  return {
    report: {
      note: opts.note,
      baselineAt: opts.baselineAt,
      scannedAt: new Date().toISOString(),
      pagesScanned: scanned,
      pageErrors,
      changes,
      impacted,
      brokenLocators: broken,
    },
    proposals,
  };
}
