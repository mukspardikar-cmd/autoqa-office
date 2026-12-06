"use client";

import { motion } from "framer-motion";
import { STATIONS, type StationId } from "@/lib/pipeline/agents";

/** Zone rectangles (carpets) for each workstation. */
export const ZONES: Record<Exclude<StationId, "frontGlass">, { x: number; y: number; w: number; h: number }> = {
  analysis: { x: 30, y: 30, w: 280, h: 245 },
  browserLab: { x: 340, y: 30, w: 320, h: 245 },
  qaReview: { x: 690, y: 30, w: 280, h: 245 },
  reception: { x: 30, y: 395, w: 250, h: 215 },
  devDesk: { x: 380, y: 300, w: 240, h: 225 },
  regression: { x: 720, y: 395, w: 250, h: 215 },
  lounge: { x: 220, y: 295, w: 150, h: 85 },
};

const LABEL_FONT = "ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif";

function ZoneLabel({ id }: { id: Exclude<StationId, "frontGlass" | "lounge"> }) {
  const z = ZONES[id];
  const s = STATIONS[id];
  const width = s.label.length * 7.1 + 26;
  const bottom = id === "reception" || id === "regression";
  return (
    <g transform={`translate(${z.x + 10} ${bottom ? z.y + z.h - 32 : z.y + 10})`}>
      <rect width={width} height={22} rx={11} fill="#0b1220" stroke={s.accent} strokeOpacity={0.6} />
      <circle cx={11} cy={11} r={4} fill={s.accent} />
      <text x={20} y={15} fontSize={12} fontWeight={600} fill="#e2e8f0" fontFamily={LABEL_FONT}>
        {s.label}
      </text>
    </g>
  );
}

function Plant({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <ellipse cx={0} cy={-14} rx={13} ry={11} fill="#16a34a" />
      <ellipse cx={-8} cy={-20} rx={8} ry={9} fill="#22c55e" />
      <ellipse cx={8} cy={-21} rx={7} ry={9} fill="#15803d" />
      <path d="M-9 -4 h18 l-3 14 h-12z" fill="#b45309" />
    </g>
  );
}

function Monitor({ x, y, w, h, children }: { x: number; y: number; w: number; h: number; children?: React.ReactNode }) {
  return (
    <g>
      <rect x={x + w / 2 - 4} y={y + h} width={8} height={9} fill="#475569" />
      <rect x={x + w / 2 - 14} y={y + h + 8} width={28} height={4} rx={2} fill="#475569" />
      <rect x={x} y={y} width={w} height={h} rx={4} fill="#0f172a" stroke="#475569" strokeWidth={2} />
      {children}
    </g>
  );
}

function Desk({ x, y, w, h, color = "#3b2f2a" }: { x: number; y: number; w: number; h: number; color?: string }) {
  return (
    <g>
      <rect x={x + 4} y={y + 6} width={w} height={h} rx={8} fill="#020617" opacity={0.35} />
      <rect x={x} y={y} width={w} height={h} rx={8} fill={color} stroke="#1f2937" strokeWidth={1.5} />
      <rect x={x + 6} y={y + 5} width={w - 12} height={4} rx={2} fill="#ffffff" opacity={0.06} />
    </g>
  );
}

/** Static office artwork + live active-station highlight. */
export function Floorplan({ activeStation, host }: { activeStation: StationId | null; host: string }) {
  return (
    <g>
      <defs>
        <pattern id="tiles" width={40} height={40} patternUnits="userSpaceOnUse">
          <rect width={40} height={40} fill="#111a2e" />
          <path d="M40 0 H0 V40" fill="none" stroke="#1b2740" strokeWidth={1} />
        </pattern>
        <linearGradient id="glass" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#7dd3fc" stopOpacity={0.55} />
          <stop offset="1" stopColor="#38bdf8" stopOpacity={0.15} />
        </linearGradient>
      </defs>

      {/* building shell */}
      <rect x={6} y={6} width={988} height={628} rx={20} fill="url(#tiles)" stroke="#334155" strokeWidth={8} />

      {/* zones / carpets */}
      {(Object.keys(ZONES) as (keyof typeof ZONES)[]).map((id) => {
        const z = ZONES[id];
        const s = STATIONS[id];
        const active = activeStation === id;
        return (
          <g key={id} data-station={id} data-active={active}>
            <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={16} fill={s.accent} opacity={id === "lounge" ? 0.05 : 0.08} />
            <motion.rect
              x={z.x}
              y={z.y}
              width={z.w}
              height={z.h}
              rx={16}
              fill="none"
              stroke={s.accent}
              strokeWidth={active ? 3 : 1.2}
              strokeDasharray={active ? undefined : "6 6"}
              initial={{ strokeOpacity: 0.35 }}
              animate={{ strokeOpacity: active ? [0.95, 0.35, 0.95] : 0.35 }}
              transition={active ? { duration: 1.6, repeat: Infinity } : { duration: 0.4 }}
            />
          </g>
        );
      })}

      {/* glass partitions */}
      <g stroke="#7dd3fc" strokeOpacity={0.25} strokeWidth={3}>
        <line x1={325} y1={30} x2={325} y2={240} />
        <line x1={675} y1={30} x2={675} y2={240} />
      </g>

      {/* entrance door (left wall) */}
      <rect x={2} y={548} width={14} height={56} fill="#111a2e" />
      <path d="M16 548 a56 56 0 0 1 56 56" fill="none" stroke="#475569" strokeDasharray="4 4" />
      <text x={22} y={624} fontSize={10} fill="#64748b" fontFamily={LABEL_FONT}>ENTRANCE</text>

      {/* front glass (where the user stands) */}
      <rect x={540} y={622} width={220} height={12} rx={3} fill="url(#glass)" stroke="#7dd3fc" strokeOpacity={0.6} />
      <text x={650} y={616} textAnchor="middle" fontSize={10} fontWeight={600} letterSpacing={1.5} fill="#7dd3fc" opacity={0.8} fontFamily={LABEL_FONT}>
        FRONT GLASS · YOU
      </text>

      {/* ---------- FRD Analysis Desk ---------- */}
      <rect x={42} y={70} width={30} height={62} rx={3} fill="#475569" />
      {[80, 98, 116].map((y) => <rect key={y} x={46} y={y} width={22} height={12} rx={2} fill="#64748b" />)}
      <rect x={205} y={42} width={95} height={14} rx={3} fill="#3f3f46" />
      {[210, 221, 230, 241, 255, 266, 277, 288].map((x, i) => (
        <rect key={x} x={x} y={44 - (i % 3)} width={9} height={12 + (i % 3)} rx={1} fill={["#a78bfa", "#f472b6", "#38bdf8", "#fbbf24"][i % 4]} opacity={0.85} />
      ))}
      <Desk x={85} y={126} w={160} h={48} />
      <rect x={110} y={133} width={30} height={22} rx={2} fill="#f8fafc" opacity={0.9} transform="rotate(-8 125 144)" />
      <rect x={200} y={128} width={4} height={20} fill="#94a3b8" />
      <path d="M192 128 h20 l-6 -10 h-8z" fill="#fde68a" />
      <Plant x={278} y={262} s={0.9} />

      {/* ---------- Browser Lab ---------- */}
      {[360, 615].map((x) => (
        <g key={x}>
          <rect x={x} y={72} width={28} height={78} rx={3} fill="#1e293b" stroke="#334155" />
          {[82, 94, 106, 118, 130].map((y, i) => (
            <motion.circle key={y} cx={x + 7} cy={y} r={2} fill={i % 2 ? "#22c55e" : "#38bdf8"}
              initial={{ opacity: 1 }} animate={{ opacity: [1, 0.2, 1] }} transition={{ duration: 0.8 + i * 0.3, repeat: Infinity }} />
          ))}
        </g>
      ))}
      <Desk x={405} y={128} w={190} h={46} />
      <Monitor x={412} y={86} w={48} h={34} />
      <Monitor x={540} y={86} w={48} h={34} />
      <Monitor x={458} y={62} w={84} h={56}>
        <rect x={462} y={66} width={76} height={8} rx={2} fill="#1e293b" />
        <circle cx={466} cy={70} r={1.6} fill="#f87171" />
        <circle cx={471} cy={70} r={1.6} fill="#fbbf24" />
        <circle cx={476} cy={70} r={1.6} fill="#4ade80" />
        <text x={481} y={72.5} fontSize={5.5} fill="#94a3b8" fontFamily="ui-monospace, monospace">
          {host.length > 22 ? host.slice(0, 21) + "…" : host}
        </text>
      </Monitor>
      <rect x={470} y={150} width={60} height={10} rx={2} fill="#1e293b" />

      {/* ---------- QA Review Desk ---------- */}
      <rect x={745} y={66} width={170} height={50} rx={6} fill="#f8fafc" opacity={0.92} />
      {[0, 1, 2].map((c) => (
        <rect key={c} x={753 + c * 55} y={72} width={48} height={8} rx={2} fill={["#fde68a", "#bfdbfe", "#bbf7d0"][c]} />
      ))}
      <Desk x={755} y={126} w={160} h={48} />
      <rect x={775} y={132} width={26} height={32} rx={2} fill="#a16207" />
      <rect x={779} y={137} width={18} height={24} rx={1} fill="#f8fafc" />
      <rect x={850} y={134} width={40} height={24} rx={3} fill="#0f172a" stroke="#475569" />
      <Plant x={945} y={262} s={0.9} />

      {/* ---------- Lounge ---------- */}
      <rect x={232} y={302} width={108} height={30} rx={10} fill="#334155" />
      <rect x={232} y={296} width={108} height={14} rx={7} fill="#475569" />
      <rect x={348} y={300} width={16} height={26} rx={3} fill="#1f2937" />
      <rect x={351} y={304} width={10} height={6} rx={1} fill="#f87171" opacity={0.7} />
      <text x={295} y={372} textAnchor="middle" fontSize={10} fill="#64748b" fontFamily={LABEL_FONT}>Lounge</text>

      {/* ---------- Playwright Dev Desk ---------- */}
      <Desk x={410} y={384} w={180} h={46} />
      <Monitor x={424} y={340} w={70} h={42}>
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={430 + (i % 2) * 6} y={346 + i * 7} width={20 + ((i * 13) % 30)} height={3} rx={1} fill={["#4ade80", "#38bdf8", "#c084fc", "#fbbf24", "#94a3b8"][i]} />
        ))}
      </Monitor>
      <Monitor x={506} y={340} w={70} h={42}>
        {[0, 1, 2, 3, 4].map((i) => (
          <rect key={i} x={512 + (i % 3) * 5} y={346 + i * 7} width={16 + ((i * 17) % 34)} height={3} rx={1} fill={["#94a3b8", "#4ade80", "#f472b6", "#38bdf8", "#4ade80"][i]} />
        ))}
      </Monitor>
      <rect x={465} y={404} width={70} height={10} rx={2} fill="#1e293b" />
      <Plant x={600} y={515} s={0.8} />

      {/* ---------- Reception ---------- */}
      <path d="M70 450 h160 v40 q-80 22 -160 0z" fill="#0f766e" stroke="#134e4a" strokeWidth={2} />
      <rect x={70} y={446} width={160} height={10} rx={5} fill="#14b8a6" />
      <rect x={185} y={428} width={30} height={20} rx={3} fill="#0f172a" stroke="#475569" />
      <circle cx={100} cy={444} r={6} fill="#fbbf24" />
      <rect x={97} y={444} width={6} height={3} fill="#b45309" />
      <Plant x={262} y={598} s={1} />
      <Plant x={52} y={440} s={0.85} />

      {/* ---------- Regression / QA Ops ---------- */}
      <Desk x={770} y={452} w={160} h={46} />
      <Monitor x={800} y={402} w={100} h={46} />
      <rect x={846} y={474} width={40} height={10} rx={2} fill="#1e293b" />
    </g>
  );
}

export { ZoneLabel };
