/**
 * Requirement ↔ UI mapping. The LLM proposes mappings; the result is filtered
 * against the elements the Explorer actually observed, so element references
 * can never be invented. Fallback: transparent keyword-overlap scoring.
 */
import type { LlmClient } from "@/lib/llm/client";
import { s, type Schema } from "@/lib/llm/schema";
import type {
  ExplorationResult,
  MappingStatus,
  ObservedElement,
  Requirement,
  RequirementMapping,
} from "@/lib/pipeline/types";

export const MAPPING_SCHEMA: Schema = s.obj({
  mappings: s.arr(
    s.obj({
      reqId: s.str("Requirement id, e.g. REQ-01."),
      status: s.enm(["mapped", "partial", "unmapped"], "mapped = UI clearly supports it; partial = only part observed; unmapped = nothing observed."),
      elementRefs: s.arr(s.str(), "Refs of observed elements (e.g. P1-E3) that implement or exercise the requirement.", { maxItems: 30 }),
      pageRefs: s.arr(s.str(), "Refs of observed pages (e.g. P2) relevant to the requirement.", { maxItems: 10 }),
      rationale: s.str("Short evidence-based explanation; for unmapped, say what was not observed.", { maxLength: 500 }),
    }),
    "One entry per requirement.",
  ),
});

const SYSTEM = `You are the Explorer Agent in AutoQA Office. You map functional requirements to UI elements that a real browser OBSERVED on the website.
Rules:
- Only use element refs and page refs from the provided inventory. Never invent elements.
- "mapped": the observed UI clearly provides the functionality. "partial": some of it is observed (e.g. a page was reached but a later step was not). "unmapped": nothing relevant was observed.
- Be honest about gaps: pages behind actions the explorer did not perform (form submissions, purchases) are not observed.`;

export function describeExploration(x: ExplorationResult, maxElements = 450): string {
  const pageLines = x.pages.map((p) => `${p.ref} | ${safePath(p.url)} | "${p.title}" | reached via ${p.reachedVia} | headings: ${p.headings.slice(0, 5).join(" / ")}`);
  const seen = new Set<string>();
  const elLines: string[] = [];
  for (const e of x.elements) {
    const key = `${e.role}|${e.name}|${e.testId}`;
    const dup = seen.has(key);
    seen.add(key);
    if (dup && e.role === "link") continue; // repeated nav links across pages add little
    if (elLines.length >= maxElements) break;
    elLines.push(
      `${e.ref} | ${e.role} | "${e.name}"${e.testId ? ` | testId=${e.testId}` : ""}${e.placeholder ? ` | placeholder="${e.placeholder}"` : ""}${e.inputType ? ` | type=${e.inputType}` : ""}${e.href ? ` | href=${e.href}` : ""}${e.landmark ? ` | in ${e.landmark}` : ""}`,
    );
  }
  const nav = x.navigation.map((n) => `${n.fromPage} --(${n.label}${n.via ? `, ${n.via}` : ""})--> ${n.toPage}`);
  return [
    `Login: ${x.login.method}${x.login.attempted ? ` (${x.login.succeeded ? "succeeded" : "failed"})` : ""}`,
    "PAGES:",
    ...pageLines,
    "NAVIGATION OBSERVED:",
    ...(nav.length ? nav : ["(none)"]),
    "ELEMENTS:",
    ...elLines,
  ].join("\n");
}

function safePath(u: string) {
  try {
    const x = new URL(u);
    return x.pathname + x.search;
  } catch {
    return u;
  }
}

export function describeRequirements(reqs: Requirement[]): string {
  return reqs
    .map((r) => `${r.id}: ${r.title}\n  ${r.description}\n  Criteria: ${r.acceptanceCriteria.slice(0, 6).join(" | ")}`)
    .join("\n");
}

/** Keep only known refs; ensure one entry per requirement. */
export function sanitizeMappings(raw: RequirementMapping[], reqs: Requirement[], x: ExplorationResult): { items: RequirementMapping[]; dropped: number } {
  const elementRefs = new Set(x.elements.map((e) => e.ref));
  const pageRefs = new Set(x.pages.map((p) => p.ref));
  let dropped = 0;
  const items = reqs.map((r) => {
    const m = raw.find((i) => i.reqId.trim().toUpperCase() === r.id);
    if (!m) return { reqId: r.id, status: "unmapped" as MappingStatus, elementRefs: [], pageRefs: [], rationale: "No mapping returned for this requirement." };
    const els = [...new Set(m.elementRefs.map((e) => e.trim()))].filter((e) => {
      const ok = elementRefs.has(e);
      if (!ok) dropped++;
      return ok;
    });
    const pages = [...new Set([...m.pageRefs.map((p) => p.trim()).filter((p) => pageRefs.has(p)), ...els.map((e) => e.split("-")[0])])];
    let status = m.status;
    if (els.length === 0 && pages.length === 0) status = "unmapped";
    else if (status === "unmapped") status = "partial";
    return { reqId: r.id, status, elementRefs: els, pageRefs: pages, rationale: m.rationale.trim() };
  });
  return { items, dropped };
}

export async function mapWithLlm(llm: LlmClient, reqs: Requirement[], x: ExplorationResult) {
  const res = await llm.generate<{ mappings: RequirementMapping[] }>({
    task: "requirement-to-UI mapping",
    system: SYSTEM,
    prompt: `REQUIREMENTS:\n${describeRequirements(reqs)}\n\nOBSERVED WEBSITE (${x.startUrl}):\n${describeExploration(x)}\n\nReturn one mapping per requirement.`,
    schemaName: "requirement_ui_mapping",
    schema: MAPPING_SCHEMA,
  });
  return sanitizeMappings(res.data.mappings, reqs, x);
}

// ------------------------------------------------------------------ fallback (no AI)

const STOP = new Set("the a an and or of to in on for with is are be by as at from this that it its user users can must shall should will page button field fields link links each when then all any into via out not are has have show shows shown display displays".split(" "));

export function tokens(text: string): Set<string> {
  return new Set(
    text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .map((t) => t.replace(/(ing|ed|es|s)$/, ""))
      .filter((t) => t.length >= 3 && !STOP.has(t)),
  );
}

function elementTokens(e: ObservedElement, pageText: string): Set<string> {
  return tokens([e.name, e.testId ?? "", e.placeholder ?? "", e.label ?? "", e.href ?? "", pageText].join(" "));
}

export function mapWithKeywords(reqs: Requirement[], x: ExplorationResult): RequirementMapping[] {
  const pageText = new Map(x.pages.map((p) => [p.ref, `${p.title} ${safePath(p.url)} ${p.headings.join(" ")}`]));
  return reqs.map((r) => {
    const titleT = tokens(r.title);
    const bodyT = tokens([r.description, ...r.acceptanceCriteria, ...r.userFlows].join(" "));
    const scored = x.elements
      .map((e) => {
        const et = elementTokens(e, "");
        let score = 0;
        const hits: string[] = [];
        for (const t of et) {
          if (titleT.has(t)) {
            score += 2;
            hits.push(t);
          } else if (bodyT.has(t)) {
            score += 1;
            hits.push(t);
          }
        }
        return { e, score, hits };
      })
      .filter((x) => x.score >= 1)
      .sort((a, b) => b.score - a.score);
    // Weak (body-only) matches count only on pages that also have a strong (title) match.
    const strongPages = new Set(scored.filter((c) => c.score >= 2).map((c) => c.e.pageRef));
    const relevant = scored.filter((c) => c.score >= 2 || strongPages.has(c.e.pageRef));
    // one element per (role,name,testId) — avoid the same nav link on every page
    const picked: typeof scored = [];
    for (const c of relevant) {
      if (picked.length >= 12) break;
      if (!picked.some((p) => p.e.role === c.e.role && p.e.name === c.e.name && p.e.testId === c.e.testId)) picked.push(c);
    }
    const pages = [...new Set([...picked.map((p) => p.e.pageRef), ...x.pages.filter((p) => [...tokens(pageText.get(p.ref) ?? "")].some((t) => titleT.has(t))).map((p) => p.ref)])];
    const status: MappingStatus = picked.length >= 2 ? "mapped" : picked.length === 1 || pages.length ? "partial" : "unmapped";
    const words = [...new Set(picked.flatMap((p) => p.hits))].slice(0, 6);
    return {
      reqId: r.id,
      status,
      elementRefs: picked.map((p) => p.e.ref),
      pageRefs: pages,
      rationale:
        status === "unmapped"
          ? "No observed element or page shares keywords with this requirement (keyword fallback)."
          : `Keyword match on: ${words.join(", ") || "page title"} (keyword fallback, not AI).`,
    };
  });
}
