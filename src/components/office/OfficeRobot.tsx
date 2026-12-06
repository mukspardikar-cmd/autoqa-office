"use client";

import { animate, motion, useMotionValue, type AnimationPlaybackControls } from "framer-motion";
import { useEffect, useState } from "react";
import { AGENTS, STATIONS, type AgentScene } from "@/lib/pipeline/agents";
import type { AgentId } from "@/lib/pipeline/types";
import { RobotSprite } from "./RobotSprite";
import { SpeechBubble } from "./SpeechBubble";

const ROBOT_SCALE = 0.62;
const WALK_UNITS_PER_SEC = 230;

interface Props {
  agent: AgentId;
  scene: AgentScene;
  active: boolean;
  bubble: string | null;
}

/**
 * Positions a robot on the floorplan and walks it through the scene's
 * waypoints. Position lives in motion values (no React re-render per frame).
 */
export function OfficeRobot({ agent, scene, active, bubble }: Props) {
  const profile = AGENTS[agent];
  const home = STATIONS[profile.home].spot;
  const x = useMotionValue(home.x);
  const y = useMotionValue(home.y);
  const face = useMotionValue(1);

  const pathKey = scene.path.join(">");
  const [arrivedKey, setArrivedKey] = useState(pathKey);
  const walking = arrivedKey !== pathKey;

  useEffect(() => {
    let cancelled = false;
    let current: AnimationPlaybackControls[] = [];
    const speed = WALK_UNITS_PER_SEC * (scene.speed ?? 1);

    (async () => {
      for (const stationId of pathKey.split(">")) {
        const target = STATIONS[stationId as keyof typeof STATIONS].spot;
        const dx = target.x - x.get();
        const dy = target.y - y.get();
        const dist = Math.hypot(dx, dy);
        if (dist < 1) continue;
        if (Math.abs(dx) > 2) face.set(dx < 0 ? -1 : 1);
        const duration = Math.max(0.35, dist / speed);
        current = [
          animate(x, target.x, { duration, ease: "easeInOut" }),
          animate(y, target.y, { duration, ease: "easeInOut" }),
        ];
        await Promise.all(current);
        if (cancelled) return;
      }
      if (!cancelled) {
        face.set(1);
        setArrivedKey(pathKey);
      }
    })();

    return () => {
      cancelled = true;
      current.forEach((c) => c.stop());
    };
  }, [pathKey, scene.speed, x, y, face]);

  // While walking to the front glass the QA robot carries the sheet, then holds coffee.
  const prop = walking && scene.pose === "wait" ? "sheet" : walking || scene.pose !== "scan" ? scene.prop : null;
  const pose = walking ? "idle" : scene.pose;

  // keep bubbles inside the floor
  const finalX = STATIONS[scene.path[scene.path.length - 1]].spot.x;
  const bubbleShift = finalX < 180 ? 95 : finalX > 820 ? -95 : 0;

  return (
    <motion.g style={{ x, y }} data-agent={agent} data-pose={pose} data-walking={walking}>
      {active && (
        <motion.ellipse
          cx={0}
          cy={-2}
          rx={36}
          ry={9}
          fill="none"
          stroke={profile.color}
          strokeWidth={2.5}
          initial={{ opacity: 0 }}
          animate={{ opacity: [0.9, 0.3, 0.9], rx: [32, 40, 32] }}
          transition={{ duration: 1.6, repeat: Infinity }}
        />
      )}
      <motion.g style={{ scaleX: face }}>
        <g transform={`translate(${-50 * ROBOT_SCALE} ${-118 * ROBOT_SCALE}) scale(${ROBOT_SCALE})`}>
          <RobotSprite color={profile.color} visor={profile.visor} pose={pose} walking={walking} prop={prop} />
        </g>
      </motion.g>
      <text
        y={16}
        textAnchor="middle"
        fontSize={12}
        fontWeight={600}
        fill={active ? profile.color : "#94a3b8"}
        style={{ paintOrder: "stroke", stroke: "#0b1220", strokeWidth: 3 }}
      >
        {profile.name}
      </text>
      {active && bubble && <SpeechBubble text={bubble} color={profile.color} shift={bubbleShift} />}
    </motion.g>
  );
}
