"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useMemo } from "react";
import {
  AGENTS,
  FLOOR_H,
  FLOOR_W,
  STAGE_LABEL,
  STAGE_STATION,
  sceneFor,
} from "@/lib/pipeline/agents";
import { AGENT_IDS, type AgentId } from "@/lib/pipeline/types";
import type { PipelineState } from "@/hooks/usePipeline";
import { Floorplan, ZoneLabel } from "./Floorplan";
import { OfficeRobot } from "./OfficeRobot";
import { StationEffects } from "./StationEffects";

function hostOf(url: string | undefined): string {
  if (!url) return "about:blank";
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname : "");
  } catch {
    return url;
  }
}

export function OfficeFloor({ state, targetUrl }: { state: PipelineState; targetUrl?: string }) {
  const { stage, activeAgent, bubble, runCounts } = state;
  const celebrating = stage === "complete" || (stage === "executing" && state.results.length > 0);
  const scene = useMemo(() => sceneFor(stage, { celebrating, alert: true }), [stage, celebrating]);
  const activeStation = STAGE_STATION[stage] ?? null;

  // Draw the active robot last so its speech bubble is on top.
  const order = useMemo<AgentId[]>(
    () => [...AGENT_IDS].sort((a, b) => (a === activeAgent ? 1 : b === activeAgent ? -1 : 0)),
    [activeAgent],
  );
  const profile = AGENTS[activeAgent];

  return (
    <section aria-label="Animated AutoQA corporate office" className="flex flex-col">
      <div className="relative w-full overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1220] shadow-2xl shadow-black/40">
        <svg
          viewBox={`0 0 ${FLOOR_W} ${FLOOR_H}`}
          className="block h-auto w-full select-none"
          role="img"
          aria-label={`Office floorplan. Current stage: ${STAGE_LABEL[stage]}. ${profile.name} says: ${bubble}`}
          data-testid="office-svg"
          data-stage={stage}
        >
          <Floorplan activeStation={activeStation} host={hostOf(targetUrl)} />
          <StationEffects
            stage={stage}
            progress={state.progress}
            testCaseCount={state.testCases.length}
            passed={runCounts.passed}
            failed={runCounts.failed}
            celebrating={stage === "complete"}
          />
          <ZoneLabel id="analysis" />
          <ZoneLabel id="browserLab" />
          <ZoneLabel id="qaReview" />
          <ZoneLabel id="devDesk" />
          <ZoneLabel id="reception" />
          <ZoneLabel id="regression" />
          {order.map((id) => (
            <OfficeRobot key={id} agent={id} scene={scene[id]} active={id === activeAgent} bubble={id === activeAgent ? bubble : null} />
          ))}
        </svg>
      </div>

      {/* Caption: readable on small screens where the SVG bubble gets tiny */}
      <div className="mt-3 flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3" aria-live="polite">
        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: profile.color, boxShadow: `0 0 10px ${profile.color}` }} />
        <div className="min-w-0 text-sm">
          <div className="font-semibold text-slate-100">
            {profile.name} <span className="font-normal text-slate-400">· {profile.role}</span>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={bubble}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="truncate text-slate-300"
              data-testid="agent-caption"
            >
              {bubble}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
