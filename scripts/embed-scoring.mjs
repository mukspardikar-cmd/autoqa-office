// Embeds src/lib/healing/scoring.ts as a string module so the server can copy it into generated
// Playwright projects without reading source files at run time (works in standalone deployments).
// Runs automatically before dev, build and test; run manually with `npm run embed:scoring`.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "lib", "healing");
const source = readFileSync(path.join(dir, "scoring.ts"), "utf8").replace(/\r\n/g, "\n");
const out = `// GENERATED from scoring.ts by scripts/embed-scoring.mjs — do not edit by hand.
// A unit test fails if this file is out of date: run \`npm run embed:scoring\`.
export const SCORING_SOURCE: string = ${JSON.stringify(source)};
`;
const target = path.join(dir, "scoring-source.generated.ts");
let current = "";
try {
  current = readFileSync(target, "utf8").replace(/\r\n/g, "\n");
} catch {
  /* first run */
}
if (current !== out) {
  writeFileSync(target, out, "utf8");
  console.log("embed-scoring: updated src/lib/healing/scoring-source.generated.ts");
}
