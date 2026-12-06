"use client";

import { AnimatePresence, motion } from "framer-motion";

const W = 270;
const H = 120;

/** Speech bubble rendered via foreignObject so long log lines wrap naturally. */
export function SpeechBubble({ text, color, shift }: { text: string; color: string; shift: number }) {
  return (
    <foreignObject x={-W / 2 + shift} y={-84 - H} width={W} height={H} style={{ overflow: "visible", pointerEvents: "none" }}>
      <div className="flex h-full w-full items-end justify-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={text}
            initial={{ opacity: 0, y: 8, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 380, damping: 26 }}
            className="relative max-w-full min-w-[210px] rounded-2xl border bg-white px-3 py-2 text-[13px] leading-snug font-medium text-slate-800 shadow-lg"
            style={{ borderColor: color }}
            data-testid="speech-bubble"
          >
            <span className="line-clamp-4 break-words">{text}</span>
            <span
              className="absolute -bottom-[7px] h-3 w-3 rotate-45 border-r border-b bg-white"
              style={{ borderColor: color, left: `calc(50% - 6px - ${shift}px)` }}
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </foreignObject>
  );
}
