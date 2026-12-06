import type { AgentId, Stage } from "./types";

/** Office floorplan uses a 1000 x 640 coordinate space. */
export const FLOOR_W = 1000;
export const FLOOR_H = 640;

export type StationId =
  | "reception"
  | "analysis"
  | "browserLab"
  | "qaReview"
  | "devDesk"
  | "regression"
  | "frontGlass"
  | "lounge";

export interface Station {
  id: StationId;
  label: string;
  /** desk centre */
  x: number;
  y: number;
  /** where a robot stands when working at this station */
  spot: { x: number; y: number };
  accent: string;
}

export const STATIONS: Record<StationId, Station> = {
  reception: { id: "reception", label: "Reception Desk", x: 150, y: 470, spot: { x: 150, y: 540 }, accent: "#14b8a6" },
  analysis: { id: "analysis", label: "FRD Analysis Desk", x: 165, y: 150, spot: { x: 165, y: 232 }, accent: "#8b5cf6" },
  browserLab: { id: "browserLab", label: "Browser Lab", x: 500, y: 140, spot: { x: 500, y: 232 }, accent: "#0ea5e9" },
  qaReview: { id: "qaReview", label: "QA Review Desk", x: 835, y: 150, spot: { x: 835, y: 232 }, accent: "#f59e0b" },
  devDesk: { id: "devDesk", label: "Playwright Dev Desk", x: 500, y: 405, spot: { x: 500, y: 482 }, accent: "#22c55e" },
  regression: { id: "regression", label: "Regression / QA Ops", x: 850, y: 470, spot: { x: 850, y: 540 }, accent: "#ef4444" },
  frontGlass: { id: "frontGlass", label: "Front Glass", x: 650, y: 615, spot: { x: 650, y: 574 }, accent: "#94a3b8" },
  lounge: { id: "lounge", label: "Lounge", x: 320, y: 330, spot: { x: 315, y: 345 }, accent: "#64748b" },
};

export const WORK_STATIONS: StationId[] = [
  "reception",
  "analysis",
  "browserLab",
  "qaReview",
  "devDesk",
  "regression",
];

export interface AgentProfile {
  id: AgentId;
  name: string;
  role: string;
  color: string; // body colour
  visor: string; // face screen glow
  home: StationId;
}

export const AGENTS: Record<AgentId, AgentProfile> = {
  reception: { id: "reception", name: "Rexi", role: "Reception Robot", color: "#2dd4bf", visor: "#99f6e4", home: "reception" },
  analyst: { id: "analyst", name: "Ana", role: "Analyst Agent", color: "#a78bfa", visor: "#ddd6fe", home: "analysis" },
  explorer: { id: "explorer", name: "Scout", role: "Explorer Agent", color: "#38bdf8", visor: "#bae6fd", home: "browserLab" },
  qaLead: { id: "qaLead", name: "Quinn", role: "QA Lead Agent", color: "#fbbf24", visor: "#fef3c7", home: "qaReview" },
  engineer: { id: "engineer", name: "Dev", role: "Automation Engineer Agent", color: "#4ade80", visor: "#dcfce7", home: "lounge" },
  healer: { id: "healer", name: "Medic", role: "Self-Healer Agent", color: "#f87171", visor: "#fee2e2", home: "regression" },
};

export type Pose =
  | "idle"
  | "wave"
  | "carry"
  | "scan"
  | "type"
  | "wait"
  | "celebrate"
  | "fix"
  | "sleep";

export type Prop = "folder" | "sheet" | "coffee" | "wrench" | null;

export interface AgentScene {
  /** Waypoints the robot walks through (last one is where it stays). */
  path: StationId[];
  /** Pose once the robot has arrived. */
  pose: Pose;
  /** Prop held while walking / working. */
  prop: Prop;
  /** Speed multiplier – the Dev robot sprints. */
  speed?: number;
}

type Scene = Record<AgentId, AgentScene>;

const rest = (id: AgentId, pose: Pose = "idle"): AgentScene => ({
  path: [AGENTS[id].home],
  pose,
  prop: null,
});

const base = (): Scene => ({
  reception: rest("reception"),
  analyst: rest("analyst"),
  explorer: rest("explorer"),
  qaLead: rest("qaLead"),
  engineer: rest("engineer", "sleep"),
  healer: rest("healer"),
});

/** Choreography: what every robot does in each pipeline stage. */
export function sceneFor(stage: Stage, opts: { celebrating?: boolean; alert?: boolean } = {}): Scene {
  const s = base();
  switch (stage) {
    case "idle":
      s.reception = { path: ["reception"], pose: "wave", prop: null };
      break;
    case "intake":
      s.reception = { path: ["reception"], pose: "carry", prop: "folder" };
      break;
    case "analyzing":
      s.analyst = { path: ["reception", "analysis"], pose: "scan", prop: "folder", speed: 1.3 };
      break;
    case "exploring":
      s.analyst = { path: ["analysis"], pose: "idle", prop: null };
      s.explorer = { path: ["browserLab"], pose: "type", prop: null };
      break;
    case "generating":
      s.qaLead = { path: ["qaReview"], pose: "type", prop: null };
      break;
    case "review":
      s.qaLead = { path: ["qaReview", "frontGlass"], pose: "wait", prop: "coffee" };
      break;
    case "scripting":
      s.qaLead = { path: ["qaReview"], pose: "idle", prop: null };
      s.engineer = { path: ["devDesk"], pose: "type", prop: null, speed: 2 };
      break;
    case "ready":
      s.engineer = { path: ["devDesk"], pose: "idle", prop: null, speed: 2 };
      break;
    case "executing":
      s.engineer = { path: ["devDesk"], pose: opts.celebrating ? "celebrate" : "type", prop: null, speed: 2 };
      break;
    case "complete":
      s.engineer = { path: ["devDesk"], pose: "celebrate", prop: null };
      s.reception = { path: ["reception"], pose: "wave", prop: null };
      break;
    case "regression":
      s.engineer = { path: ["devDesk"], pose: "idle", prop: null };
      s.healer = { path: ["regression"], pose: "scan", prop: null };
      break;
    case "healing":
      s.engineer = { path: ["devDesk"], pose: "idle", prop: null };
      s.healer = { path: ["regression"], pose: opts.alert === false ? "celebrate" : "fix", prop: "wrench" };
      break;
    case "error":
      s.reception = { path: ["reception"], pose: "wait", prop: null };
      break;
  }
  return s;
}

/** Which station lights up as "active" for a stage. */
export const STAGE_STATION: Partial<Record<Stage, StationId>> = {
  idle: "reception",
  intake: "reception",
  analyzing: "analysis",
  exploring: "browserLab",
  generating: "qaReview",
  review: "qaReview",
  scripting: "devDesk",
  ready: "devDesk",
  executing: "devDesk",
  complete: "devDesk",
  regression: "regression",
  healing: "regression",
};

export const STAGE_LABEL: Record<Stage, string> = {
  idle: "Waiting for FRD",
  intake: "Intake",
  analyzing: "FRD Analysis",
  exploring: "Live Exploration",
  generating: "Test Case Generation",
  review: "Human Review",
  scripting: "Script Generation",
  ready: "Scripts Ready",
  executing: "Running Suite",
  complete: "Complete",
  regression: "Regression Scan",
  healing: "Self-Healing",
  error: "Error",
};

/** Main pipeline steps shown in the stepper. */
export const PIPELINE_STEPS: { stage: Stage; label: string }[] = [
  { stage: "intake", label: "Intake" },
  { stage: "analyzing", label: "Analyze" },
  { stage: "exploring", label: "Explore" },
  { stage: "generating", label: "Test Cases" },
  { stage: "review", label: "Review" },
  { stage: "scripting", label: "Scripts" },
  { stage: "executing", label: "Run" },
  { stage: "regression", label: "Regression" },
];
