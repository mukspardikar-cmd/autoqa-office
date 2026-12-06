import clsx from "clsx";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-sky-500 text-white hover:bg-sky-400 focus-visible:ring-sky-300 shadow-sm shadow-sky-900/40",
  secondary: "bg-slate-800 text-slate-100 hover:bg-slate-700 border border-slate-700 focus-visible:ring-slate-400",
  ghost: "text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:ring-slate-500",
  danger: "bg-rose-600 text-white hover:bg-rose-500 focus-visible:ring-rose-300",
  success: "bg-emerald-500 text-emerald-950 hover:bg-emerald-400 focus-visible:ring-emerald-300 shadow-sm shadow-emerald-900/40",
};

export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button
      type="button"
      {...rest}
      className={clsx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "px-3 py-1.5 text-xs" : "px-4 py-2 text-sm",
        VARIANTS[variant],
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Badge({ children, tone = "slate", className }: { children: ReactNode; tone?: "slate" | "sky" | "emerald" | "amber" | "rose" | "violet"; className?: string }) {
  const tones = {
    slate: "bg-slate-800 text-slate-300 ring-slate-700",
    sky: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
    emerald: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    amber: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    rose: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    violet: "bg-violet-500/15 text-violet-300 ring-violet-500/30",
  } as const;
  return (
    <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset", tones[tone], className)}>
      {children}
    </span>
  );
}

export function PhaseNote({ phase, children }: { phase: 2 | 3; children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-dashed border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
      <Badge tone="violet" className="shrink-0 whitespace-nowrap">Phase {phase}</Badge>
      <span>{children}</span>
    </p>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-700 px-6 py-14 text-center">
      <div className="text-4xl" aria-hidden>
        {icon}
      </div>
      <h3 className="text-base font-semibold text-slate-200">{title}</h3>
      {children && <div className="max-w-sm text-sm text-slate-400">{children}</div>}
    </div>
  );
}
