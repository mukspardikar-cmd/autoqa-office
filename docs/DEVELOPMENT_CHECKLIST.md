# Development Checklist

## Phase 1 — Scaffold, animated office, mock SSE, intake ✅ (verified locally with `npm run verify`)

- [x] Next.js App Router, React, TypeScript, Tailwind v4, Framer Motion
- [x] Animated office: 6 stations, 6 robots, choreography, speech bubbles, station effects
- [x] SSE endpoint with replay and Last-Event-ID; intake form; 4 workspace tabs; demo FRD

## Phase 2 — Real AI + Playwright ✅ (verified locally)

- [x] FRD parser: PDF (pdfjs-dist, per-page progress), DOCX (mammoth), MD, TXT, pasted; empty, corrupted, encrypted, image-only and unsupported files handled
- [x] Provider-independent LLM layer (Gemini / OpenAI / Anthropic over REST), server-only keys, JSON-schema structured output, validation, retries with feedback, redacted errors
- [x] Gemini as the configured provider via `LLM_PROVIDER=gemini` (default model `gemini-3.5-flash-lite` via `GEMINI_MODEL`, overridable; optional `LLM_FALLBACK_MODEL`)
- [x] Analyst Agent: requirements, user flows, business rules, edge cases, acceptance criteria, `REQ-xx` IDs
- [x] Labelled fallback (rule-based, "not AI") when the key is missing or a call fails; reason shown in UI and logs
- [x] Explorer Agent: real Chromium, title/URL, aria snapshot (YAML + JSON), DOM attributes, forms, navigation graph, safe same-origin crawl, credentials or storageState login, CAPTCHA/MFA detection, timeouts, crashes, invalid URLs, HTTP errors
- [x] Requirement ↔ UI mapping (AI with invented refs discarded; keyword fallback) and gap report
- [x] QA Lead: positive / negative / boundary / validation / navigation / workflow cases with traceability (reqId + element refs), Actual Result blank, status "Not Run"
- [x] Editable review grid: edit title/priority/type/steps/expected, include/exclude, add, delete, filter (REQ / priority / type), search, validation before approval, approve selected
- [x] Excel (SheetJS: headers, column widths, autofilter, About sheet) and CSV (RFC 4180 escaping, BOM, formula-injection guard) exports of selected cases
- [x] Office UI driven by real events: Browser Lab monitor shows the live URL; AI/fallback badges; error banner; SSE disconnect handling
- [x] Run artefacts persisted to `runs/<runId>/` (incl. the aria baseline used by Regression Mode)
- [x] Unit tests (44), integration tests (5, real Chromium), live SauceDemo/AI tests, dashboard E2E (4)
- [x] Verified on Windows: `npm run verify`, `npm test`, `npm run test:live` (Gemini), `npm run test:e2e`

## Phase 3 — Code generation, self-healing, regression ✅ (verified locally: `npm run verify`, `npm test` 105 passed, `npm run test:e2e` 4 passed)

- [x] Human approval gate: scripts only from cases approved with **Approve & Generate Scripts**
- [x] Automation Engineer Agent: structured action plans (AI, validated against observed UI; labelled rule-based fallback); non-automatable cases become `test.fixme` with the reason
- [x] Locator strategy: getByTestId > getByRole > getByLabel > getByPlaceholder > getByText > semantic CSS, one shared module (`lib/healing/scoring.ts`); no XPath or dynamic classes
- [x] POM generator (`pages/*.page.ts`) and spec generator (`tests/*.spec.ts`, tagged `@REQ-xx` `@TC-xxx` `@regression`), test data and runtime credentials kept out of the code
- [x] `locators/registry.json` with primary, fallbacks, semantic fingerprint and change history
- [x] Self-healing fixture: missing element → registry fallbacks → semantic ranking → retry only when confident and non-destructive; every patch logged for human approval; failures classified (broken locator, application bug, auth, environment, test data, test script)
- [x] Run Suite in a controlled Playwright process: live results, duration, errors, requirement traceability, Playwright HTML report
- [x] Regression Mode: baseline diff of every explored page (hidden elements ignored), impacted tests first, healing proposals with approve/reject, genuine failures by category
- [x] Generated Code tab: syntax-highlighted file tree, traceability view, ZIP download
- [x] Security: credentials in memory only (TTL), scrubbed output, allow-listed child environment, hash-checked generated files, report path-traversal guard
- [x] Tests: unit (scoring, planner, renderer, manifest, proposals, summary, ZIP, generated-code syntax), integration (full approval → suite → regression → patch flow, select options, regression scan), dashboard E2E through regression
- [x] Requirement traceability audit: [`docs/AUDIT.md`](AUDIT.md)

## Future work

See the "Future work" section in [`docs/AUDIT.md`](AUDIT.md): persisted runs, re-approval, dropdown options in the Explorer, more live provider runs, sandboxed execution.
