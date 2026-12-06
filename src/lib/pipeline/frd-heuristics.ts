import type { Priority, Requirement } from "./types";

/**
 * Rule-based requirement extractor — the clearly-labelled DEMO FALLBACK used
 * only when no LLM is available. It reads explicit "REQ-xx" headings (or
 * section headings) and sorts the bullet points beneath them. It never
 * invents requirements; it only restructures text found in the FRD.
 */
export function extractRequirements(text: string): Requirement[] {
  const explicit = extractBlocks(text, /^\s*(?:#{1,6}\s*)?(?:\*\*)?\s*(REQ-?\d{1,3})\s*(?:\*\*)?\s*[:\-–—|.]\s*(.+?)\s*(?:\*\*)?\s*$/i);
  if (explicit.length) return explicit;
  return extractBlocks(text, /^#{2,4}\s+(.+)$/, true);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Strip inline markdown (bold, code, links) for display. */
export const plain = (s: string) =>
  s
    .replace(/\*\*|__|`/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const SKIP_HEADINGS = /^(\d+\.\s*)?(table of contents|overview|introduction|scope|glossary|appendix|revision|test accounts|non-functional|out of scope|document)/i;
const EDGE = /\b(error|invalid|empty|missing|locked|fail|wrong|exceed|maximum|minimum|limit|timeout|not accessible|disabled|0 items)\b/i;
const RULE = /\b(must|only|required|mandatory|shall|equals|always|never|default)\b/i;
const FLOW = /(→|->|\bthen\b|\bnavigates?\b|\breturns? to\b|\bproceeds?\b|\bopens?\b)/i;

function extractBlocks(text: string, headingRe: RegExp, headingOnly = false): Requirement[] {
  const lines = text.split(/\r?\n/);
  const out: Requirement[] = [];
  const isHeading = (l: string) => headingRe.test(l) || /^#{1,6}\s/.test(l.trim());

  for (let i = 0; i < lines.length; i++) {
    const m = headingRe.exec(lines[i]);
    if (!m) continue;
    const rawTitle = plain(headingOnly ? m[1] : m[2]);
    if (headingOnly && SKIP_HEADINGS.test(rawTitle)) continue;

    const bullets: string[] = [];
    const prose: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (!l) continue;
      if (isHeading(lines[j])) break;
      if (/^[-*+]\s+|^\d+[.)]\s+/.test(l)) bullets.push(plain(l.replace(/^[-*+]\s+|^\d+[.)]\s+/, "")));
      else if (!l.startsWith("|")) prose.push(plain(l));
    }
    if (headingOnly && bullets.length === 0 && prose.length === 0) continue;

    const num = headingOnly ? out.length + 1 : parseInt(m[1].replace(/\D/g, ""), 10);
    const all = [...bullets, ...prose];
    out.push({
      id: `REQ-${pad(num)}`,
      title: rawTitle.slice(0, 120),
      description: (prose.join(" ") || bullets[0] || rawTitle).slice(0, 400),
      userFlows: all.filter((b) => FLOW.test(b)).slice(0, 6),
      businessRules: all.filter((b) => RULE.test(b) && !EDGE.test(b)).slice(0, 6),
      edgeCases: all.filter((b) => EDGE.test(b)).slice(0, 8),
      acceptanceCriteria: (bullets.length ? bullets : prose).slice(0, 10),
      priority: guessPriority(rawTitle, out.length),
    });
  }
  // keep first occurrence of each id
  return out.filter((r, i, a) => a.findIndex((x) => x.id === r.id) === i);
}

function guessPriority(title: string, index: number): Priority {
  if (/\b(login|log in|sign in|auth|checkout|payment|order|security)\b/i.test(title)) return "P1";
  return index < 3 ? "P1" : "P2";
}
