"use client";

import { AnimatePresence, motion } from "framer-motion";
import type { Stage } from "@/lib/pipeline/types";

const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
const CODE_TOKENS = ["{ }", "</>", "=>", "await", "getByRole", "expect()", "@REQ", "POM", "test()", "page."];

interface Props {
  stage: Stage;
  progress: number;
  testCaseCount: number;
  passed: number;
  failed: number;
  celebrating: boolean;
}

export function StationEffects({ stage, progress, testCaseCount, passed, failed, celebrating }: Props) {
  return (
    <g pointerEvents="none">
      <AnimatePresence>
        {stage === "analyzing" && <AnalysisScan key="scan" />}
        {stage === "exploring" && <BrowserCrawl key="crawl" progress={progress} />}
        {(stage === "generating" || stage === "review") && <QaBoard key="board" done={stage === "review"} />}
        {stage === "review" && <SheetSlide key="sheet" count={testCaseCount} />}
        {stage === "scripting" && <CodeParticles key="code" />}
        {stage === "executing" && <RunMonitor key="run" passed={passed} failed={failed} total={testCaseCount} />}
        {stage === "regression" && <Radar key="radar" />}
        {stage === "healing" && <RedAlert key="alert" />}
        {celebrating && <Confetti key="confetti" />}
      </AnimatePresence>
      <Siren on={stage === "healing"} />
    </g>
  );
}

const fade = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.4 } };

/** FRD folder opened on the analysis desk with a scanning beam (appears once the analyst arrives). */
function AnalysisScan() {
  return (
    <motion.g {...fade} transition={{ delay: 1.8, duration: 0.4 }}>
      <rect x={140} y={128} width={56} height={40} rx={3} fill="#fbbf24" stroke="#b45309" />
      <rect x={145} y={131} width={22} height={33} fill="#f8fafc" />
      <rect x={169} y={131} width={22} height={33} fill="#f8fafc" />
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={148} y={135 + i * 6} width={16} height={2} fill="#94a3b8" />
      ))}
      {[0, 1, 2, 3, 4].map((i) => (
        <rect key={i} x={172} y={135 + i * 6} width={14} height={2} fill="#94a3b8" />
      ))}
      <motion.rect
        x={142} width={52} height={3} rx={1.5} fill="#a78bfa"
        style={{ filter: "drop-shadow(0 0 4px #a78bfa)" }}
        animate={{ y: [131, 162, 131] }}
        transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
      />
      {/* typing dots */}
      {[0, 1, 2].map((i) => (
        <motion.circle key={i} cx={212 + i * 8} cy={118} r={2.5} fill="#c4b5fd"
          initial={{ opacity: 0.2 }} animate={{ opacity: [0.2, 1, 0.2] }} transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.2 }} />
      ))}
    </motion.g>
  );
}

/** Main Browser Lab monitor pulses and paints page skeletons as the crawler walks the site. */
function BrowserCrawl({ progress }: { progress: number }) {
  const blocks = Math.max(1, Math.round((progress / 100) * 6));
  return (
    <motion.g {...fade}>
      <motion.rect x={455} y={59} width={90} height={62} rx={6} fill="none" stroke="#38bdf8" strokeWidth={3}
        initial={{ opacity: 1 }} animate={{ opacity: [1, 0.25, 1] }} transition={{ duration: 1, repeat: Infinity }} />
      {Array.from({ length: blocks }).map((_, i) => (
        <motion.rect key={i} x={463 + (i % 2) * 37} y={78 + Math.floor(i / 2) * 12} width={33} height={9} rx={2}
          fill={i % 3 === 0 ? "#38bdf8" : "#334155"} initial={{ opacity: 0, scaleX: 0 }} animate={{ opacity: 1, scaleX: 1 }} />
      ))}
      <motion.path d="M0 0 l0 9 l3 -2 l2 4 l2 -1 l-2 -4 l4 0z" fill="#f8fafc"
        animate={{ x: [470, 525, 490, 470], y: [80, 95, 108, 80] }} transition={{ duration: 3, repeat: Infinity }} />
      {/* crawl beams to the side monitors */}
      {[436, 564].map((x, i) => (
        <motion.circle key={x} cx={x} cy={103} r={4} fill="#38bdf8"
          initial={{ scale: 1, opacity: 0.9 }} animate={{ scale: [1, 2.2, 1], opacity: [0.9, 0, 0.9] }} transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.6 }} />
      ))}
    </motion.g>
  );
}

function QaBoard({ done }: { done: boolean }) {
  return (
    <motion.g {...fade}>
      {[0, 1, 2].map((col) =>
        [0, 1, 2].map((row) => {
          const i = col * 3 + row;
          return (
            <motion.g key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: done ? 0 : 0.35 * i }}>
              <rect x={753 + col * 55} y={84 + row * 9} width={7} height={7} rx={1} fill="#fff" stroke="#94a3b8" />
              <path d={`M${754 + col * 55} ${87 + row * 9} l2 2 l4 -4`} stroke="#16a34a" strokeWidth={1.6} fill="none" />
              <rect x={763 + col * 55} y={86 + row * 9} width={34} height={3} rx={1} fill="#cbd5e1" />
            </motion.g>
          );
        }),
      )}
    </motion.g>
  );
}

/** The Test Case Sheet sliding through the front glass to the user. */
function SheetSlide({ count }: { count: number }) {
  return (
    <motion.g {...fade}>
      <motion.g
        initial={{ x: 672, y: 545, opacity: 0, rotate: -6 }}
        animate={{ x: 686, y: 584, opacity: 1, rotate: 0 }}
        transition={{ delay: 1.6, duration: 1.1, type: "spring", stiffness: 90, damping: 14 }}
      >
        <rect width={42} height={30} rx={2} fill="#f8fafc" stroke="#f59e0b" strokeWidth={1.5} />
        <rect x={4} y={4} width={34} height={4} rx={1} fill="#f59e0b" />
        {[11, 16, 21].map((y) => <rect key={y} x={4} y={y} width={30} height={2} fill="#94a3b8" />)}
        <text x={21} y={-4} textAnchor="middle" fontSize={8} fontWeight={700} fill="#fbbf24" fontFamily={MONO}>
          {count} cases
        </text>
      </motion.g>
      <motion.text x={598} y={600} textAnchor="end" fontSize={11} fontWeight={700} fill="#fbbf24"
        initial={{ opacity: 1 }} animate={{ opacity: [1, 0.35, 1] }} transition={{ duration: 1.4, repeat: Infinity }}
        style={{ paintOrder: "stroke", stroke: "#0b1220", strokeWidth: 3 }}>
        Awaiting your approval
      </motion.text>
      {/* coffee steam */}
      {[0, 1].map((i) => (
        <motion.path key={i} d="M0 0 q3 -5 0 -10 q-3 -5 0 -10" stroke="#e2e8f0" strokeWidth={1.4} fill="none"
          initial={{ opacity: 0, x: 676 + i * 4, y: 532 }}
          animate={{ opacity: [0, 0.8, 0], y: [532, 516] }}
          transition={{ duration: 2, repeat: Infinity, delay: 2 + i * 0.7 }} />
      ))}
    </motion.g>
  );
}

function CodeParticles() {
  return (
    <motion.g {...fade}>
      {CODE_TOKENS.map((t, i) => (
        <motion.text
          key={t}
          fontSize={11}
          fontWeight={700}
          fontFamily={MONO}
          fill={["#4ade80", "#38bdf8", "#c084fc", "#fbbf24", "#f472b6"][i % 5]}
          initial={{ opacity: 0, x: 500, y: 360 }}
          animate={{
            opacity: [0, 1, 0],
            x: [470 + (i % 5) * 15, 400 + ((i * 47) % 200)],
            y: [370, 300 - ((i * 23) % 60)],
          }}
          transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.25, ease: "easeOut" }}
        >
          {t}
        </motion.text>
      ))}
    </motion.g>
  );
}

function RunMonitor({ passed, failed, total }: { passed: number; failed: number; total: number }) {
  const ratio = total ? Math.min(1, (passed + failed) / total) : 0;
  return (
    <motion.g {...fade}>
      <rect x={424} y={312} width={152} height={22} rx={6} fill="#0b1220" stroke="#22c55e" />
      <motion.rect x={428} y={316} height={14} rx={4} fill="#22c55e" animate={{ width: Math.max(4, 144 * ratio) }} />
      <text x={500} y={327} textAnchor="middle" fontSize={10} fontWeight={700} fill="#f8fafc" fontFamily={MONO}>
        ▶ running…
      </text>
    </motion.g>
  );
}

function Radar() {
  return (
    <motion.g {...fade}>
      <circle cx={850} cy={425} r={18} fill="none" stroke="#f87171" strokeOpacity={0.5} />
      <circle cx={850} cy={425} r={9} fill="none" stroke="#f87171" strokeOpacity={0.4} />
      <g transform="translate(850 425)">
        <motion.g animate={{ rotate: 360 }} transition={{ duration: 1.8, repeat: Infinity, ease: "linear" }}>
          {/* invisible circle keeps the rotation pivot at the radar centre */}
          <circle r={18} fill="none" />
          <path d="M0 0 L0 -18 A18 18 0 0 1 16 -8 Z" fill="#f87171" fillOpacity={0.45} />
        </motion.g>
      </g>
    </motion.g>
  );
}

function RedAlert() {
  return (
    <motion.g initial={{ opacity: 0 }} animate={{ opacity: [0.15, 0.45, 0.15] }} exit={{ opacity: 0 }}
      transition={{ duration: 0.9, repeat: Infinity }}>
      <rect x={10} y={10} width={980} height={620} rx={18} fill="none" stroke="#ef4444" strokeWidth={14} />
      <rect x={720} y={395} width={250} height={215} rx={16} fill="#ef4444" opacity={0.25} />
    </motion.g>
  );
}

function Siren({ on }: { on: boolean }) {
  return (
    <g transform="translate(948 420)">
      <rect x={-9} y={6} width={18} height={6} rx={2} fill="#475569" />
      <motion.path d="M-8 6 a8 9 0 0 1 16 0z" fill={on ? "#ef4444" : "#7f1d1d"}
        initial={{ opacity: 1 }} animate={on ? { opacity: [1, 0.3, 1] } : { opacity: 1 }} transition={on ? { duration: 0.4, repeat: Infinity } : undefined} />
      {on && (
        <motion.circle r={22} fill="#ef4444" cy={0} initial={{ opacity: 0.35, scale: 0.6 }} animate={{ opacity: [0.35, 0, 0.35], scale: [0.6, 1.4, 0.6] }}
          transition={{ duration: 0.8, repeat: Infinity }} />
      )}
    </g>
  );
}

function Confetti() {
  const colors = ["#4ade80", "#38bdf8", "#fbbf24", "#f472b6", "#a78bfa"];
  return (
    <g>
      {Array.from({ length: 22 }).map((_, i) => (
        <motion.rect
          key={i}
          width={6}
          height={3}
          rx={1}
          fill={colors[i % colors.length]}
          initial={{ x: 500, y: 400, opacity: 1, rotate: 0 }}
          animate={{
            x: 500 + Math.cos((i / 22) * Math.PI * 2) * (70 + (i % 4) * 25),
            y: [400, 330 - (i % 5) * 12, 470],
            opacity: [1, 1, 0],
            rotate: 360 + i * 30,
          }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.8, repeat: Infinity, repeatDelay: 0.4, delay: (i % 6) * 0.05 }}
        />
      ))}
    </g>
  );
}
