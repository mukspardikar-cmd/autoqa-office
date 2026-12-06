import type { ReactNode } from "react";

/**
 * Tiny dependency-free syntax highlighter for TypeScript and JSON.
 * Markdown is shown as plain text.
 */
const TS_RULES: [RegExp, string][] = [
  [/^\/\/.*/, "text-slate-500 italic"],
  [/^\/\*[\s\S]*?\*\//, "text-slate-500 italic"],
  [/^(["'`])(?:\\.|(?!\1)[^\\\n])*\1/, "text-amber-300"],
  [/^\/(?![*/])(?:\\.|[^/\n\\])+\/[gimsuy]*(?=[,;)\s])/, "text-rose-300"],
  [/^\b(?:import|from|export|class|readonly|constructor|async|await|const|let|return|new|this|type|interface|extends|if|else|for|of|in|function|true|false|null|undefined)\b/, "text-violet-300"],
  [/^\b\d+(?:\.\d+)?\b/, "text-orange-300"],
  [/^@[\w-]+/, "text-emerald-300"],
  [/^\b[A-Z][A-Za-z0-9_]*\b/, "text-sky-300"],
  [/^\b[a-z_$][\w$]*(?=\s*\()/, "text-emerald-300"],
];

const JSON_RULES: [RegExp, string][] = [
  [/^"(?:\\.|[^"\\])*"(?=\s*:)/, "text-sky-300"],
  [/^"(?:\\.|[^"\\])*"/, "text-amber-300"],
  [/^\b(?:true|false|null)\b/, "text-violet-300"],
  [/^-?\d+(?:\.\d+)?/, "text-orange-300"],
];

export function highlight(code: string, language: "typescript" | "json" | "markdown"): ReactNode[] {
  if (language === "markdown") return [code];
  const rules = language === "json" ? JSON_RULES : TS_RULES;
  const out: ReactNode[] = [];
  let plain = "";
  let i = 0;
  let key = 0;
  while (i < code.length) {
    const rest = code.slice(i);
    let matched = false;
    // only try rules at token boundaries
    const prev = i > 0 ? code[i - 1] : " ";
    if (!/[\w$]/.test(prev) || rest[0] === '"' || rest[0] === "'") {
      for (const [re, cls] of rules) {
        const m = re.exec(rest);
        if (m && m[0].length) {
          if (plain) {
            out.push(plain);
            plain = "";
          }
          out.push(
            <span key={key++} className={cls}>
              {m[0]}
            </span>,
          );
          i += m[0].length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      plain += code[i];
      i += 1;
    }
  }
  if (plain) out.push(plain);
  return out;
}
