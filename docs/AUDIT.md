# AutoQA Office — Requirement Traceability Audit

This audit maps every requirement in [`AUTOQA_REQUIREMENTS.md`](../AUTOQA_REQUIREMENTS.md) to its implementation and to the evidence that it works.

A requirement is **Pass** only when an executed check covers it. Code that merely exists does not count. **Partial** means the feature works but deviates from the wording, or has a known gap.

## Evidence base

| ID | Check | Where it ran | Result |
|---|---|---|---|
| **E1** | `npm run verify` (typecheck, lint, production build) | Windows (developer machine) | Passed |
| **E2** | `npm test` (unit + integration; real Chromium against a local fixture shop) | Windows | 105 passed (3.0 min) |
| **E3** | `npm run test:e2e` (dashboard driven by Playwright; real pipeline, LLM disabled) | Windows | 4 passed (2.1 min); no Framer Motion warnings |
| **E4** | Live run in the app: SauceDemo + Gemini (`gemini-3.5-flash-lite`) | Windows | Approval, 21 generated files (6/6 cases automated), Run Suite (5 passed / 1 failed), Regression completed |
| **E5** | Gemini smoke test (`npm run test:live`) | Windows | `gemini-3.5-flash-lite` responded (2.6 s) |

E1–E3 were run after the fixes found in E4: select-option matching, scanning SPA pages that return 404, failure categories, hidden menu items, and motion warnings. E4 has not been repeated since those fixes.

Test files referenced below:

| Short name | Path |
|---|---|
| `unit/*` | `tests/unit/*.spec.ts` |
| `int/explorer` | `tests/integration/explorer.spec.ts` |
| `int/phase3` | `tests/integration/phase3.spec.ts` (approval → scripts → suite → new release → regression → patch approval) |
| `int/select` | `tests/integration/select-option.spec.ts` |
| `int/scan` | `tests/integration/regression-scan.spec.ts` |
| `e2e` | `e2e/phase1.spec.ts` |

## Summary

| Area | Result |
|---|---|
| Tech stack | 5 Pass · 2 Partial |
| Core workflow (intake → regression) | 9 Pass · 1 Partial |
| Locators & self-healing | 3 Pass |
| Animated office UI | 6 Pass · 1 Partial |
| Phases 1–3 deliverables | 3 Pass |
| **Total** | **26 Pass · 4 Partial · 0 Fail** |

No placeholder or mock features remain. The Phase 3 preview mock (`mock-pipeline.ts`) has been deleted.

---

## 1. Tech stack

| # | Requirement | Implementation | Verification | Result | Evidence | Remaining gaps |
|---|---|---|---|---|---|---|
| T1 | Next.js App Router, React, TypeScript, Tailwind CSS, Framer Motion | `src/app`, `src/components`, `tailwind` v4, `framer-motion` 12 | Build, lint, typecheck | **Pass** | E1 | — |
| T2 | Node.js / Next.js API routes + SSE for real-time agent status | `src/app/api/runs/**`, `src/lib/pipeline/run-store.ts`, `api/runs/[id]/events` (SSE with `Last-Event-ID` replay) | `unit/orchestrator`, `e2e` | **Pass** | E2, E3 | Runs are held in memory (see Future work) |
| T3 | Playwright (TypeScript) using the Accessibility Tree (`page.accessibility.snapshot()`) + DOM inspection | `src/lib/explorer/explorer.ts` (`ariaSnapshot` / `ariaSnapshotJSON` + DOM attributes) | `int/explorer` | **Partial** | E2 | Deliberate deviation: `page.accessibility.snapshot()` was removed from Playwright. The current Accessibility Tree API (`ariaSnapshot`) is used instead. |
| T4 | Parsing `.pdf`, `.docx`, `.md`, `.txt` (`pdf-parse` / `mammoth` / text) | `src/lib/parsers/frd-parser.ts` (`pdfjs-dist`, `mammoth`, text) | `unit/frd-parser` (valid, corrupted, scanned, binary, empty files) | **Pass** | E2 | `pdfjs-dist` replaces `pdf-parse` (maintained, no bundled test files). Scanned PDFs without a text layer are rejected with a clear message (no OCR). |
| T5 | Excel / CSV export with SheetJS | `src/lib/export/{xlsx,csv,columns}.ts`, `api/export` | `unit/export`, `e2e` (CSV contents, `.xlsx` ZIP signature) | **Pass** | E2, E3 | — |
| T6 | Configurable LLM client (OpenAI / Anthropic / Gemini) with structured JSON | `src/lib/llm/{config,providers,client,schema}.ts` | `unit/llm` (mocked HTTP for all 3 providers), live Gemini | **Partial** | E2, E4, E5 | Only Gemini was verified live. OpenAI and Anthropic are covered by mocked tests only. |
| T7 | API keys only from `.env` | `src/lib/llm/config.ts` (server-only; `redactSecrets`) | `unit/llm`, `unit/orchestrator` (key never appears in events or logs) | **Pass** | E2 | — |

## 2. Core workflow (human-in-the-loop)

| # | Requirement | Implementation | Verification | Result | Evidence | Remaining gaps |
|---|---|---|---|---|---|---|
| W1 | **Intake:** upload or paste an FRD, any URL, optional credentials or `storageState.json` | `components/workspace/SetupTab.tsx`, `api/runs/route.ts`, `lib/validation.ts` | `e2e` (validation, paste, credentials) | **Pass** | E3, E4 | — |
| W2 | **Analyst:** requirements, user flows, edge cases, IDs `REQ-01…` | `lib/agents/analyst.ts` (LLM + labelled rule-based fallback) | `unit/agents`, `unit/orchestrator`, live run | **Pass** | E2, E4 | The fallback is clearly labelled "DEMO FALLBACK, not AI" and is never reported as AI output |
| W3 | **Explorer:** headless Playwright, interactive elements via Accessibility Tree + DOM, map to requirements, flag gaps | `lib/explorer/explorer.ts`, `lib/agents/mapper.ts`, Coverage report UI | `int/explorer` (login, safe crawl, SPA anchors, CAPTCHA detection, errors), `e2e` (REQ-05 flagged unmapped) | **Pass** | E2, E3, E4 | CAPTCHA and MFA are detected, never bypassed (use `storageState.json`). Dropdown options are not recorded (Future work). |
| W4 | **QA Lead:** positive, negative, boundary cases mapped to REQ-IDs | `lib/agents/qa-lead.ts` (schema + traceability check; rejects cases that reference unobserved UI) | `unit/agents`, live run | **Pass** | E2, E4 | — |
| W5 | Editable review table: edit / delete / add / approve | `components/workspace/TestCasesTab.tsx` (cards) | `e2e` (edit, filter, search, add, delete, exclude, incomplete-case guard) | **Pass** | E3 | — |
| W6 | Export `.xlsx` / `.csv` of the reviewed cases | `TestCasesTab.tsx` → `api/export` | `e2e` (only selected, edited rows exported) | **Pass** | E3 | — |
| W7 | Pause for human review; scripts only after **"Approve & Generate Scripts"** | `api/runs/[id]/approve` (409 unless the run is in the review stage), `lib/pipeline/phase3.ts:runScripting` | `int/phase3` (unapproved case not generated), `e2e` | **Pass** | E2, E3, E4 | Scripts can be generated once per run (re-approve is Future work) |
| W8 | **Automation Engineer:** POM classes `pages/*.page.ts`, specs `tests/*.spec.ts` tagged `@REQ-ID` + `@regression`, `locators/registry.json` | `lib/codegen/{planner,registry,render,templates,generate}.ts` | `unit/phase3` (structure, tags, every generated TS file parses, model text cannot become code), `int/phase3` | **Pass** | E2, E4 | Without an LLM, the rule-based planner marks more cases as `test.fixme` (with the reason) instead of guessing |
| W9 | **Run Suite:** execute; live results + Playwright HTML report | `lib/runner/runner.ts` (child process, allow-listed env), `api/runs/[id]/{run,report}`, `CodeTab.tsx`, `ResultsPanel.tsx` | `int/phase3`, `int/select`, `e2e` (report served with HTTP 200) | **Pass** | E2, E3, E4 | — |
| W10 | **Run Regression** (optional note): diff the Accessibility Tree vs. baseline, impacted tests first, heal broken locators, side-by-side healed vs. genuine bugs | `lib/regression/scan.ts`, `phase3.ts:runRegression`, `RegressionTab.tsx` | `int/phase3` (impacted first, healing, genuine failure, SPA 404 pages, categories), `int/scan` (hidden menu items not "removed"; a real removal still reported), `e2e` | **Partial** | E2, E3, E4 | Fixes from the live run are verified by E1–E3 but not by a repeat live SauceDemo run. The diff compares semantic element fingerprints (from the Accessibility Tree + DOM), not raw aria YAML. |

## 3. Dynamic locators & self-healing

| # | Requirement | Implementation | Verification | Result | Evidence | Remaining gaps |
|---|---|---|---|---|---|---|
| L1 | Priority `getByTestId` > `getByRole` > `getByLabel` > `getByPlaceholder` > `getByText` > semantic CSS; no XPath or dynamic class names | **One module:** `lib/healing/scoring.ts` (`locatorFor`, `locatorCandidates`, `toPlaywrightLocator`, `looksDynamic`), used by the Explorer, registry, regression scan and the generated fixture | `unit/phase3` (priority order, no XPath, dynamic ids skipped, Explorer locators equal registry primaries) | **Pass** | E2 | — |
| L2 | Fallback fingerprint per element in `locators/registry.json` (accessible name, role, tag, landmark, text) | `lib/codegen/registry.ts` (+ test id, input type, placeholder, label, href, id) | `unit/phase3`, `int/phase3` | **Pass** | E2 | — |
| L3 | Fixture catches `TimeoutError`, finds the best semantic match in the live DOM/Accessibility Tree, retries, logs the proposed patch for approval | Generated `fixtures/self-healing.ts` (from `templates.ts`) + `fixtures/healing-scoring.ts`; approval via `api/runs/[id]/proposals/[pid]` | `int/phase3` (fallback heal, semantic heal, removed element → application bug, approval writes registry with history), `int/select` (resolved element never healed) | **Pass** | E2, E3 | — |

Self-healing safeguards:

- It retries only when the match is confident and clearly better than the runner-up, and never onto a destructive control (Delete, Pay, Log out …).
- Password fields only match password fields.
- `registry.json` changes only when a human clicks **Approve**. The old locator is kept as a fallback and the change is recorded in `history`.
- Every failure gets exactly one category: broken locator, application bug, auth/session, network/environment, test data, test script, or unclassified.

## 4. Animated office UI

| # | Requirement | Implementation | Verification | Result | Evidence | Remaining gaps |
|---|---|---|---|---|---|---|
| U1 | Office floorplan with 6 labelled stations | `components/office/Floorplan.tsx` | `e2e` (six `data-station` elements) | **Pass** | E3 | — |
| U2 | Robots move between stations, driven by SSE | `components/office/{OfficeFloor,OfficeRobot}.tsx`, `lib/pipeline/agents.ts` (`sceneFor`) | `e2e` (`data-stage` follows the real pipeline), unit reducer tests | **Pass** | E3 | Animation quality is checked by eye, not by automated visual tests |
| U3 | Idle/intake: reception robot waves with a speech bubble | `OfficeRobot`, `SpeechBubble` | `e2e` (`data-pose="wave"`, bubble asks for the FRD) | **Pass** | E3 | — |
| U4 | Analyzing / Exploring / Handoff (sheet slides through glass, coffee wait) | `StationEffects.tsx` | `e2e` (stage order from the activity log) | **Pass** | E3 | — |
| U5 | Scripting & regression: dev robot sprints, code particles, celebrates or red alert + wrench | `StationEffects.tsx`, `RobotSprite.tsx` | `e2e` (stages `ready` / `complete`) | **Partial** | E3 | Fast stages (for example `scripting` without an LLM) can pass in under a second, so their animation is only briefly visible. The E2E test checks their order from the activity log. |
| U6 | Live speech bubbles show real agent logs | `SpeechBubble.tsx`, `usePipeline.ts` | `e2e` | **Pass** | E3 | — |
| U7 | Tabs: Setup · Test Cases (grid + Excel) · Generated Code (highlighted tree + ZIP) · Regression & Healing Diffs | `components/workspace/*` | `e2e` (code view, traceability, ZIP `PK` signature, proposals approve) | **Pass** | E3 | Syntax highlighting is a lightweight built-in highlighter, not Shiki |

## 5. Phase deliverables

| # | Requirement | Result | Evidence |
|---|---|---|---|
| P1 | Scaffold, animated office, SSE state transitions, intake form | **Pass** | E1, E3 |
| P2 | FRD parser, Accessibility Tree crawler, LLM test generator, editable grid, Excel export | **Pass** | E2, E3, E4, E5 |
| P3 | POM + spec generator, locator registry, self-healing wrapper, Regression Mode | **Pass** | E2, E3, E4 |

---

## Security review

| Control | Implementation | Verified by |
|---|---|---|
| API keys never reach the browser, SSE, logs or generated code | Server-only config, `redactSecrets`, `/api/status` exposes provider and model only | `unit/llm`, `unit/orchestrator` |
| Credentials never logged, streamed or written to disk | Kept only in server memory and wiped after `AUTOQA_SECRET_TTL_MS` (default 4 h) or when the run is evicted. Passed only to the test process as environment variables, and scrubbed from its output. Generated code reads `AUTOQA_USERNAME` / `AUTOQA_PASSWORD` at run time. | `int/phase3` (no secrets in files, events or report), `unit/phase3` |
| Sensitive form values hidden from reports | Credentials are filled via `fillSecret` (no value in step titles); traces are off | Report inspected for the fixture password (not found) |
| No arbitrary code execution | LLM output is structured data validated against observed UI. Code comes only from fixed templates using `JSON.stringify`. Generated files are hash-checked before every run; modified projects are refused. | `unit/phase3`, `int/phase3` |
| Controlled browser execution | One suite at a time, hard timeout, allow-listed child environment (no API keys), safe crawl (no logout, delete or submit), CAPTCHA/MFA never bypassed | `int/explorer`, `int/phase3` |
| Uploaded files protected | Size and type validation, parsed in memory; artefacts only in the git-ignored `runs/` folder; report route blocks path traversal | `unit/frd-parser`, review |

## Findings fixed during the audit

| Finding | Fix |
|---|---|
| Locator-priority logic was implemented twice (Explorer `bestLocator` vs. `scoring.ts`), and locator construction three times (Explorer, regression scan, generated fixture) | All of them now use `lib/healing/scoring.ts` (`locatorFor`, `fingerprintOf`, `toPlaywrightLocator`) |
| `scoring.ts` was read from `src/` at run time, which breaks standalone deployments | Embedded at build time as `scoring-source.generated.ts` (`scripts/embed-scoring.mjs`, runs before `dev`, `build` and `test`); a unit test fails if it is out of date |
| Closed-menu links reported as "removed" on an unchanged site | Diff matches present-but-hidden elements as unchanged (`int/scan`) |
| `selectOption("az")` timed out and was classified as a broken locator | Options are matched by value or label; a missing option fails fast as test data, without healing (`int/select`) |
| Regression scanned only the login page on SauceDemo (deep links return HTTP 404) | Pages that render despite 4xx are scanned; every explored page is covered |
| A failed test could be missing from every summary category | `byCategory` sums to the failed count; shown in the summary and UI |
| Generated fixture had a syntax error after an edit | Unit test now parses every generated TypeScript file |
| Framer Motion "animate … from undefined" warnings | Initial values added (E3: warning gone) |
| Turbopack "Dynamic filesystem access" build warnings | `turbopackIgnore` markers on the run-time paths, and the source read removed. Status on Windows not yet reported. |

## Future work

1. **Persist runs:** runs, generated projects and reports survive a server restart (currently in memory; reports are served only for live runs).
2. **Re-approve:** edit cases after scripts exist and regenerate.
3. **Dropdown options in the Explorer:** record `<select>` options so plans use real values.
4. **More live verification:** repeat the SauceDemo + Gemini run after the fixes; run OpenAI and Anthropic live once.
5. **Stronger isolation:** run generated suites in a container or sandbox (currently a separate process with an allow-listed environment).
6. **Visual regression checks** for the office animation.
7. **Shiki-based syntax highlighting** in the code viewer.
