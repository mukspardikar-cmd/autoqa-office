/**
 * Analyst Agent — turns parsed FRD text into structured, ID'd requirements.
 * Uses the configured LLM with JSON-schema output; if no LLM is available the
 * caller falls back to the rule-based extractor and labels the result as such.
 */
import type { LlmClient } from "@/lib/llm/client";
import { s, type Schema } from "@/lib/llm/schema";
import { extractRequirements } from "@/lib/pipeline/frd-heuristics";
import { PRIORITIES, type ContentSource, type Requirement } from "@/lib/pipeline/types";

const strList = (d: string) => s.arr(s.str(undefined, { maxLength: 400 }), d, { maxItems: 15 });

export const ANALYST_SCHEMA: Schema = s.obj({
  requirements: s.arr(
    s.obj({
      sourceId: s.str('The requirement ID exactly as written in the FRD (e.g. "REQ-04"), or "" if the FRD has none.'),
      title: s.str("Short requirement title.", { minLength: 3, maxLength: 140 }),
      description: s.str("One or two sentences describing the requirement.", { maxLength: 800 }),
      userFlows: strList("User flows / navigation paths described for this requirement."),
      businessRules: strList("Business rules and constraints."),
      edgeCases: strList("Edge cases, error conditions and negative scenarios stated in the FRD."),
      acceptanceCriteria: s.arr(s.str(undefined, { minLength: 3, maxLength: 400 }), "Testable acceptance criteria.", { minItems: 1, maxItems: 15 }),
      priority: s.enm(PRIORITIES, "P1 = critical business flow, P2 = important, P3 = minor."),
    }),
    "Functional requirements in document order.",
    { minItems: 1, maxItems: 60 },
  ),
});

interface AnalystReply {
  requirements: (Omit<Requirement, "id"> & { sourceId: string })[];
}

const SYSTEM = `You are the Analyst Agent in AutoQA Office, a QA automation platform.
Extract the FUNCTIONAL requirements from a Functional Requirement Document (FRD).
Rules:
- Use only information stated in the document. Never invent features, fields, messages or values.
- One entry per functional requirement, in document order. Skip non-functional notes, scope and glossary sections.
- Keep exact UI texts and error messages from the FRD verbatim inside the criteria.
- Put error/invalid/empty/limit scenarios in edgeCases; constraints in businessRules; navigation sequences in userFlows.
- If the FRD labels requirements (e.g. "REQ-01"), copy that label to sourceId; otherwise use "".`;

export function analystPrompt(frdText: string): string {
  return `FRD document:\n<<<FRD\n${frdText}\nFRD>>>\n\nExtract the functional requirements as JSON.`;
}

/** Assign stable REQ-NN ids: keep the FRD's own labels when they are complete and unique. */
export function assignRequirementIds(items: AnalystReply["requirements"]): Requirement[] {
  const labels = items.map((r) => r.sourceId.trim().toUpperCase().match(/^REQ-?(\d{1,3})$/)?.[1]);
  const usable = labels.every(Boolean) && new Set(labels).size === labels.length;
  return items.map((r, i) => {
    const n = usable ? parseInt(labels[i]!, 10) : i + 1;
    return {
      id: `REQ-${String(n).padStart(2, "0")}`,
      title: r.title.trim(),
      description: r.description.trim(),
      userFlows: r.userFlows,
      businessRules: r.businessRules,
      edgeCases: r.edgeCases,
      acceptanceCriteria: r.acceptanceCriteria,
      priority: r.priority,
    };
  });
}

export async function analyzeWithLlm(llm: LlmClient, frdText: string): Promise<Requirement[]> {
  const res = await llm.generate<AnalystReply>({
    task: "requirement extraction",
    system: SYSTEM,
    prompt: analystPrompt(frdText),
    schemaName: "frd_requirements",
    schema: ANALYST_SCHEMA,
  });
  return assignRequirementIds(res.data.requirements);
}

export function analyzeWithFallback(frdText: string): Requirement[] {
  return extractRequirements(frdText);
}

export interface AnalysisOutcome {
  requirements: Requirement[];
  source: ContentSource;
}
