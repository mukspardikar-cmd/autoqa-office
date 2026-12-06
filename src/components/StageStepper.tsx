"use client";

import clsx from "clsx";
import { PIPELINE_STEPS } from "@/lib/pipeline/agents";
import type { Stage } from "@/lib/pipeline/types";

const ORDER: Record<Stage, number> = {
  idle: -1,
  intake: 0,
  analyzing: 1,
  exploring: 2,
  generating: 3,
  review: 4,
  scripting: 5,
  ready: 6,
  executing: 6,
  complete: 6,
  regression: 7,
  healing: 7,
  error: -1,
};

export function StageStepper({ stage, hasScripts, hasHealing }: { stage: Stage; hasScripts: boolean; hasHealing: boolean }) {
  // "complete" after scripting means steps up to Scripts are done.
  const current = ORDER[stage];
  return (
    <ol className="flex items-center gap-1 overflow-x-auto text-[11px]" aria-label="Pipeline progress" data-testid="stage-stepper">
      {PIPELINE_STEPS.map((s, i) => {
        const done = i < current || (stage === "complete" && (i <= 6 || (i === 7 && hasHealing))) || (i === 5 && hasScripts);
        const active = i === current && stage !== "complete" && stage !== "ready";
        return (
          <li key={s.stage} className="flex items-center gap-1">
            <span
              aria-current={active ? "step" : undefined}
              className={clsx(
                "flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold whitespace-nowrap ring-1 transition",
                active
                  ? "bg-sky-500/20 text-sky-200 ring-sky-400/60"
                  : done
                    ? "bg-emerald-500/10 text-emerald-300 ring-emerald-500/30"
                    : "text-slate-500 ring-slate-700",
              )}
            >
              <span aria-hidden>{done && !active ? "✓" : active ? "●" : i + 1}</span>
              {s.label}
            </span>
            {i < PIPELINE_STEPS.length - 1 && <span className="h-px w-3 bg-slate-700" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
