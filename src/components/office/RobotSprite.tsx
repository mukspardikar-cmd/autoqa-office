"use client";

import { motion, type Transition } from "framer-motion";
import type { Pose, Prop } from "@/lib/pipeline/agents";

/**
 * A cute robot drawn in a 100 x 120 box, feet at (50, 118).
 * All motion is pose-driven so the parent only decides *what* the robot does.
 */
interface Props {
  color: string;
  visor: string;
  pose: Pose;
  walking: boolean;
  prop: Prop;
}

const loop = (duration: number, extra: Partial<Transition> = {}): Transition => ({
  duration,
  repeat: Infinity,
  ease: "easeInOut",
  ...extra,
});

export function RobotSprite({ color, visor, pose, walking, prop }: Props) {
  const celebrating = pose === "celebrate";
  const fixing = pose === "fix";
  const sleeping = pose === "sleep" && !walking;
  const busy = pose === "type" || pose === "scan";

  // whole-body motion
  const bodyAnim = walking
    ? { y: [0, -4, 0] }
    : celebrating
      ? { y: [0, -16, 0], rotate: [0, -4, 4, 0] }
      : fixing
        ? { x: [0, -1.5, 1.5, 0] }
        : sleeping
          ? { y: [0, 1.5, 0] }
          : { y: [0, -1.2, 0] };
  const bodyT = walking ? loop(0.32) : celebrating ? loop(0.7) : fixing ? loop(0.18) : loop(sleeping ? 2.6 : 2.2);

  // arms
  const leftArm = walking
    ? { rotate: [20, -20, 20] }
    : celebrating
      ? { rotate: [150, 170, 150] }
      : busy
        ? { rotate: [8, 22, 8] }
        : { rotate: [4, 8, 4] };
  const leftT = walking ? loop(0.32) : celebrating ? loop(0.5) : busy ? loop(0.22) : loop(2.2);

  const holding = prop !== null || pose === "carry" || pose === "wait";
  const rightArm = pose === "wave" && !walking
    ? { rotate: [-150, -120, -150] }
    : celebrating
      ? { rotate: [-150, -170, -150] }
      : fixing
        ? { rotate: [-60, -10, -60] }
        : holding
          ? { rotate: -55 }
          : walking
            ? { rotate: [-20, 20, -20] }
            : busy
              ? { rotate: [-22, -8, -22] }
              : { rotate: [-4, -8, -4] };
  const rightT = pose === "wave" ? loop(0.45) : fixing ? loop(0.3) : holding ? { duration: 0.3 } : walking ? loop(0.32) : busy ? loop(0.25, { delay: 0.1 }) : loop(2.2);

  return (
    <g>
      {/* shadow */}
      <motion.ellipse
        cx={50}
        cy={117}
        rx={24}
        ry={4.5}
        fill="#020617"
        opacity={0.35}
        animate={celebrating ? { rx: [24, 16, 24], opacity: [0.35, 0.18, 0.35] } : { rx: 24 }}
        transition={celebrating ? loop(0.7) : { duration: 0.2 }}
      />
      <motion.g animate={bodyAnim} transition={bodyT}>
        {/* legs */}
        <motion.rect x={36} y={92} width={9} height={20} rx={4} fill="#334155"
          animate={walking ? { y: [0, -4, 0] } : { y: 0 }} transition={walking ? loop(0.32) : { duration: 0.2 }} />
        <motion.rect x={55} y={92} width={9} height={20} rx={4} fill="#334155"
          animate={walking ? { y: [-4, 0, -4] } : { y: 0 }} transition={walking ? loop(0.32) : { duration: 0.2 }} />
        <rect x={33} y={109} width={14} height={6} rx={3} fill="#1e293b" />
        <rect x={53} y={109} width={14} height={6} rx={3} fill="#1e293b" />

        {/* left arm (behind body) */}
        <motion.g style={{ originX: 0.5, originY: 0.5 }} animate={leftArm} transition={leftT}>
          {/* invisible box centred on the shoulder so the rotation pivot is the shoulder */}
          <rect x={24.5 - 48} y={66 - 48} width={96} height={96} fill="none" />
          <rect x={20} y={64} width={9} height={26} rx={4.5} fill={color} stroke="#0f172a" strokeOpacity={0.25} />
          <circle cx={24.5} cy={91} r={5} fill="#cbd5e1" />
        </motion.g>

        {/* body */}
        <rect x={28} y={60} width={44} height={36} rx={12} fill={color} stroke="#0f172a" strokeOpacity={0.25} />
        <rect x={36} y={68} width={28} height={17} rx={5} fill="#0f172a" opacity={0.85} />
        <motion.circle cx={43} cy={76.5} r={2.6} fill={visor}
          initial={{ opacity: 0.9 }} animate={{ opacity: busy || fixing ? [1, 0.2, 1] : [0.9, 0.5, 0.9] }} transition={loop(busy || fixing ? 0.4 : 1.8)} />
        <rect x={49} y={74} width={10} height={2} rx={1} fill="#64748b" />
        <rect x={49} y={78} width={7} height={2} rx={1} fill="#64748b" />

        {/* head */}
        <motion.g
          style={{ originX: 0.5, originY: 1 }}
          animate={sleeping ? { rotate: 8 } : busy ? { rotate: [0, -3, 0] } : { rotate: 0 }}
          transition={busy ? loop(0.9) : { duration: 0.6 }}
        >
          {/* antenna */}
          <line x1={50} y1={14} x2={50} y2={5} stroke="#475569" strokeWidth={2.5} strokeLinecap="round" />
          <motion.circle cx={50} cy={5} r={4} fill={fixing ? "#ef4444" : visor}
            initial={{ scale: 1, opacity: 1 }} animate={{ scale: [1, 1.35, 1], opacity: [1, 0.6, 1] }} transition={loop(fixing ? 0.35 : busy ? 0.6 : 1.6)} />
          <rect x={20} y={13} width={60} height={46} rx={18} fill={color} stroke="#0f172a" strokeOpacity={0.25} />
          {/* ear bolts */}
          <rect x={15} y={30} width={6} height={12} rx={3} fill="#94a3b8" />
          <rect x={79} y={30} width={6} height={12} rx={3} fill="#94a3b8" />
          {/* visor */}
          <rect x={27} y={21} width={46} height={30} rx={12} fill="#0f172a" />
          <Face pose={pose} walking={walking} visor={visor} />
          {/* cheeks */}
          <circle cx={31} cy={44} r={3} fill="#fb7185" opacity={0.55} />
          <circle cx={69} cy={44} r={3} fill="#fb7185" opacity={0.55} />
        </motion.g>

        {/* right arm (in front) with prop */}
        <motion.g style={{ originX: 0.5, originY: 0.5 }} animate={rightArm} transition={rightT}>
          <rect x={75.5 - 48} y={66 - 48} width={96} height={96} fill="none" />
          <rect x={71} y={64} width={9} height={26} rx={4.5} fill={color} stroke="#0f172a" strokeOpacity={0.25} />
          <circle cx={75.5} cy={91} r={5} fill="#cbd5e1" />
          <PropArt prop={prop} />
        </motion.g>
      </motion.g>

      {sleeping && <SleepZs />}
    </g>
  );
}

function Face({ pose, walking, visor }: { pose: Pose; walking: boolean; visor: string }) {
  if (pose === "sleep" && !walking) {
    return (
      <g stroke={visor} strokeWidth={2.6} strokeLinecap="round" fill="none">
        <path d="M36 37 q5 3 10 0" />
        <path d="M54 37 q5 3 10 0" />
      </g>
    );
  }
  if (pose === "celebrate") {
    return (
      <g stroke={visor} strokeWidth={3} strokeLinecap="round" fill="none">
        <path d="M36 38 q5 -7 10 0" />
        <path d="M54 38 q5 -7 10 0" />
        <path d="M44 44 q6 5 12 0" strokeWidth={2.4} />
      </g>
    );
  }
  if (pose === "fix") {
    return (
      <g>
        <path d="M35 31 l9 3" stroke={visor} strokeWidth={2.4} strokeLinecap="round" />
        <path d="M65 31 l-9 3" stroke={visor} strokeWidth={2.4} strokeLinecap="round" />
        <rect x={37} y={35} width={6} height={7} rx={2} fill={visor} />
        <rect x={57} y={35} width={6} height={7} rx={2} fill={visor} />
        <path d="M45 46 h10" stroke={visor} strokeWidth={2.4} strokeLinecap="round" />
      </g>
    );
  }
  const focused = pose === "type" || pose === "scan";
  return (
    <g>
      <motion.g
        animate={pose === "scan" ? { x: [-4, 4, -4] } : { x: 0 }}
        transition={pose === "scan" ? loop(1.4) : { duration: 0.3 }}
      >
        {/* blinking eyes */}
        <motion.rect
          x={36} y={focused ? 33 : 30} width={8} height={focused ? 6 : 11} rx={4} fill={visor}
          style={{ originY: 0.5 }}
          animate={{ scaleY: [1, 1, 0.1, 1] }}
          transition={{ duration: 3.6, times: [0, 0.92, 0.96, 1], repeat: Infinity }}
        />
        <motion.rect
          x={56} y={focused ? 33 : 30} width={8} height={focused ? 6 : 11} rx={4} fill={visor}
          style={{ originY: 0.5 }}
          animate={{ scaleY: [1, 1, 0.1, 1] }}
          transition={{ duration: 3.6, times: [0, 0.92, 0.96, 1], repeat: Infinity }}
        />
      </motion.g>
      {pose === "wait" ? (
        <path d="M45 45 h10" stroke={visor} strokeWidth={2.2} strokeLinecap="round" />
      ) : (
        <path d="M44 44 q6 4 12 0" stroke={visor} strokeWidth={2.4} strokeLinecap="round" fill="none" />
      )}
      {walking && <circle cx={50} cy={27} r={1.5} fill={visor} opacity={0.7} />}
    </g>
  );
}

function PropArt({ prop }: { prop: Prop }) {
  switch (prop) {
    case "folder":
      return (
        <g transform="translate(64 88) rotate(55 12 10)">
          <path d="M0 4 h9 l3 -4 h12 v18 h-24z" fill="#f59e0b" />
          <rect x={0} y={4} width={24} height={16} rx={1.5} fill="#fbbf24" stroke="#b45309" strokeWidth={0.8} />
          <rect x={4} y={9} width={14} height={1.6} fill="#92400e" opacity={0.6} />
          <rect x={4} y={13} width={10} height={1.6} fill="#92400e" opacity={0.6} />
        </g>
      );
    case "sheet":
      return (
        <g transform="translate(66 86) rotate(55 10 12)">
          <rect x={0} y={0} width={20} height={26} rx={1.5} fill="#f8fafc" stroke="#94a3b8" strokeWidth={0.8} />
          {[5, 9, 13, 17, 21].map((y) => (
            <rect key={y} x={3} y={y} width={14} height={1.4} fill="#94a3b8" />
          ))}
          <path d="M3 5 l1.5 1.5 l3 -3" stroke="#22c55e" strokeWidth={1.2} fill="none" />
        </g>
      );
    case "coffee":
      return (
        <g transform="translate(66 86) rotate(55 8 8)">
          <rect x={0} y={2} width={13} height={14} rx={2.5} fill="#f1f5f9" stroke="#64748b" strokeWidth={0.8} />
          <path d="M13 5 q5 0 5 4 q0 4 -5 4" stroke="#64748b" strokeWidth={1.4} fill="none" />
          <rect x={0} y={2} width={13} height={3} fill="#78350f" />
        </g>
      );
    case "wrench":
      return (
        <g transform="translate(70 84)">
          {/* framer's CSS transform would override an SVG transform attribute, so rotate an inner group */}
          <motion.g animate={{ rotate: [0, 35, 0] }} transition={loop(0.3)} style={{ originX: 0.5, originY: 1 }}>
            <rect x={4} y={-20} width={5} height={24} rx={2} fill="#94a3b8" />
            <path d="M0 -26 a7 7 0 1 0 13 0 l-3 3 h-7z" fill="#cbd5e1" stroke="#64748b" strokeWidth={0.8} />
          </motion.g>
        </g>
      );
    default:
      return null;
  }
}

function SleepZs() {
  return (
    <g fontFamily="ui-sans-serif, system-ui" fontWeight={700} fill="#94a3b8">
      {[0, 1, 2].map((i) => (
        <motion.text
          key={i}
          fontSize={10 + i * 3}
          initial={{ opacity: 0, x: 78, y: 20 }}
          animate={{ opacity: [0, 1, 0], x: [78, 88 + i * 4], y: [20, -6 - i * 6] }}
          transition={{ duration: 2.4, repeat: Infinity, delay: i * 0.8 }}
        >
          z
        </motion.text>
      ))}
    </g>
  );
}
