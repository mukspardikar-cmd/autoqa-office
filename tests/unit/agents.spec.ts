import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { analyzeWithFallback, analyzeWithLlm, assignRequirementIds } from "@/lib/agents/analyst";
import { mapWithKeywords, sanitizeMappings } from "@/lib/agents/mapper";
import { finalizeCases, generateWithTemplates } from "@/lib/agents/qa-lead";
import { createLlmClient } from "@/lib/llm/client";
import { EXPLORATION } from "../fixtures/exploration";

const FRD = readFileSync(path.join(__dirname, "..", "..", "demo", "sample_saucedemo_frd.md"), "utf8");

test.describe("Analyst", () => {
  test("fallback extracts all 11 REQ-IDs with criteria and edge cases from the demo FRD", () => {
    const reqs = analyzeWithFallback(FRD);
    expect(reqs.map((r) => r.id)).toEqual(Array.from({ length: 11 }, (_, i) => `REQ-${String(i + 1).padStart(2, "0")}`));
    const login = reqs.find((r) => r.id === "REQ-02")!;
    expect(login.title).toBe("Login validation and error handling");
    expect(login.edgeCases.join(" ")).toContain("Epic sadface: Username is required");
    expect(reqs.every((r) => r.acceptanceCriteria.length > 0)).toBe(true);
    expect(reqs.find((r) => r.id === "REQ-01")!.priority).toBe("P1");
  });

  test("fallback uses section headings when the FRD has no REQ labels", () => {
    const reqs = analyzeWithFallback("# Doc\n## Overview\nIntro text\n## Search products\n- Results show matching names.\n## Wishlist\n- Users can save items.");
    expect(reqs.map((r) => `${r.id} ${r.title}`)).toEqual(["REQ-01 Search products", "REQ-02 Wishlist"]);
  });

  test("assignRequirementIds keeps FRD labels only when complete and unique", () => {
    const base = { title: "T", description: "", userFlows: [], businessRules: [], edgeCases: [], acceptanceCriteria: ["c"], priority: "P2" as const };
    expect(assignRequirementIds([{ ...base, sourceId: "REQ-3" }, { ...base, sourceId: "req-07" }]).map((r) => r.id)).toEqual(["REQ-03", "REQ-07"]);
    expect(assignRequirementIds([{ ...base, sourceId: "REQ-1" }, { ...base, sourceId: "" }]).map((r) => r.id)).toEqual(["REQ-01", "REQ-02"]);
    expect(assignRequirementIds([{ ...base, sourceId: "REQ-1" }, { ...base, sourceId: "REQ-1" }]).map((r) => r.id)).toEqual(["REQ-01", "REQ-02"]);
  });

  test("AI analyst parses a schema-valid provider reply", async () => {
    const reply = {
      requirements: [
        { sourceId: "REQ-01", title: "Login", description: "d", userFlows: [], businessRules: [], edgeCases: ["Locked user sees an error"], acceptanceCriteria: ["Valid login opens Products"], priority: "P1" },
      ],
    };
    const llm = createLlmClient({
      config: { provider: "gemini", model: "m", apiKey: "k-123456", timeoutMs: 5000, problem: null },
      fetchImpl: async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }] })),
    });
    const reqs = await analyzeWithLlm(llm, FRD);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ id: "REQ-01", title: "Login", priority: "P1" });
  });
});

test.describe("Mapping", () => {
  const reqs = analyzeWithFallback(FRD);

  test("sanitizeMappings drops invented element refs and fills missing requirements", () => {
    const { items, dropped } = sanitizeMappings(
      [{ reqId: "REQ-01", status: "mapped", elementRefs: ["P1-E1", "P9-E99"], pageRefs: ["P1", "P7"], rationale: "ok" }],
      reqs,
      EXPLORATION,
    );
    expect(dropped).toBe(1);
    expect(items[0]).toMatchObject({ reqId: "REQ-01", elementRefs: ["P1-E1"], pageRefs: ["P1"] });
    expect(items).toHaveLength(reqs.length);
    expect(items.find((m) => m.reqId === "REQ-05")!.status).toBe("unmapped");
  });

  test("an AI 'mapped' entry whose refs are all invented becomes unmapped", () => {
    const { items } = sanitizeMappings([{ reqId: "REQ-01", status: "mapped", elementRefs: ["X-1"], pageRefs: [], rationale: "" }], reqs, EXPLORATION);
    expect(items[0].status).toBe("unmapped");
  });

  test("keyword fallback maps login to the observed login elements and reports gaps", () => {
    const m = mapWithKeywords(reqs, EXPLORATION);
    const login = m.find((x) => x.reqId === "REQ-01")!;
    expect(login.status).toBe("mapped");
    expect(login.elementRefs).toEqual(expect.arrayContaining(["P1-E1", "P1-E3"]));
    expect(login.rationale).toContain("not AI");
    expect(m.find((x) => x.reqId === "REQ-10")!.status).toBe("unmapped");
  });
});

test.describe("QA Lead", () => {
  const reqs = analyzeWithFallback(FRD);
  const mapping = mapWithKeywords(reqs, EXPLORATION);

  test("template fallback only covers mapped requirements and references observed elements", () => {
    const cases = generateWithTemplates(reqs, mapping, EXPLORATION);
    expect(cases.length).toBeGreaterThan(0);
    const mapped = new Set(mapping.filter((m) => m.status !== "unmapped").map((m) => m.reqId));
    const known = new Set(EXPLORATION.elements.map((e) => e.ref));
    for (const c of cases) {
      expect(mapped.has(c.reqId)).toBe(true);
      expect(c.elementRefs.length).toBeGreaterThan(0);
      expect(c.elementRefs.every((r) => known.has(r))).toBe(true);
      expect(c).toMatchObject({ actualResult: "", status: "Not Run", source: "fallback" });
    }
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    expect(cases.some((c) => c.type === "validation" || c.type === "negative")).toBe(true);
  });

  test("finalizeCases rejects unknown requirements, unmapped requirements and untraceable cases", () => {
    const base = { title: "Case title", type: "positive" as const, priority: "P1" as const, preconditions: "", steps: ["Do it"], expected: "Works" };
    const { cases, rejected } = finalizeCases(
      [
        { ...base, reqId: "REQ-01", elementRefs: ["P1-E1"] },
        { ...base, reqId: "REQ-99", elementRefs: ["P1-E1"] },
        { ...base, reqId: "REQ-10", elementRefs: ["P1-E1"] },
        { ...base, reqId: "REQ-01", elementRefs: ["P5-E5"] },
      ],
      reqs,
      mapping,
      EXPLORATION,
      "ai",
    );
    expect(cases.map((c) => c.id)).toEqual(["TC-001"]);
    expect(rejected).toHaveLength(3);
    expect(rejected.join("\n")).toMatch(/unknown requirement[\s\S]*no observed UI[\s\S]*no reference to an observed element/);
  });
});
