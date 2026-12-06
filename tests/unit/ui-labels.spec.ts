import { expect, test } from "@playwright/test";
import { sourceLabel } from "@/components/workspace/TestCasesTab";
import { initialPipelineState, pipelineReducer } from "@/hooks/usePipeline";
import type { PipelineEvent } from "@/lib/pipeline/types";

const apply = (events: PipelineEvent[]) =>
  events.reduce((s, event, i) => pipelineReducer(s, { type: "event", e: { seq: i + 1, at: 0, event } }), initialPipelineState);

test("badges name the provider/model for AI output and never call fallback output AI", () => {
  expect(sourceLabel("ai", "Gemini · gemini-3.5-flash-lite (fallback model)")).toEqual({ text: "AI · Gemini · gemini-3.5-flash-lite (fallback model)", tone: "emerald" });
  expect(sourceLabel("fallback", "Gemini · gemini-3.8-flash").text).toBe("Demo fallback · not AI");
  expect(sourceLabel("manual").text).toBe("Manual");
});

test("reducer keeps the generating model per artefact and ignores a model label on fallback output", () => {
  const s = apply([
    { type: "requirements", items: [], source: "ai", generatedBy: "Gemini · gemini-3.5-flash-lite (fallback model)" },
    { type: "mapping", result: { items: [], source: "fallback", generatedBy: "Gemini · should-not-show" } },
    { type: "testcases", items: [], source: "fallback", generatedBy: "Gemini · should-not-show" },
    { type: "ai-status", status: { mode: "ai", provider: "gemini", model: "gemini-3.5-flash-lite", reason: null, viaFallbackModel: true } },
  ]);
  expect(s.requirementsBy).toBe("Gemini · gemini-3.5-flash-lite (fallback model)");
  expect(s.mappingBy).toBeNull();
  expect(s.testCasesBy).toBeNull();
  expect(s.aiStatus).toMatchObject({ model: "gemini-3.5-flash-lite", viaFallbackModel: true });
});
