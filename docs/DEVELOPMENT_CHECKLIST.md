# Development Checklist

## Phase 1 — Scaffold, animated office, mock SSE, intake ✅ (verified locally with `npm run verify`)

- [x] Next.js App Router, React, TypeScript, Tailwind v4, Framer Motion
- [x] Animated office: 6 stations, 6 robots, choreography, speech bubbles, station effects
- [x] SSE endpoint with replay and Last-Event-ID; intake form; 4 workspace tabs; demo FRD

## Phase 2 — Real AI + Playwright ✅ implemented (awaiting your local verification)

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
- [x] Run artefacts persisted to `runs/<runId>/` (incl. aria baseline for Phase 3)
- [x] Unit tests (44), integration tests (5, real Chromium), live SauceDemo/AI tests, dashboard E2E (4)
- [ ] **On your machine:** `npm install`, `npx playwright install chromium`, `npm run verify`, `npm test`, `npm run test:live`, `npm run test:e2e`

## Phase 3 — Code generation, self-healing, regression

- [ ] Locator strategy: getByTestId > getByRole > getByLabel > getByPlaceholder > getByText > semantic CSS (Explorer already records the best locator per element; SauceDemo needs `testIdAttribute: "data-test"`)
- [ ] POM generator (`pages/*.page.ts`) and spec generator (`tests/*.spec.ts`, `@REQ-xx` `@regression`)
- [ ] `locators/registry.json` with primary, fallbacks and fingerprint
- [ ] Self-healing fixture (TimeoutError → semantic match → retry → patch for approval)
- [ ] Run Suite with live results and HTML report; record Actual Result and Execution Status
- [ ] Regression: diff against `runs/<id>/snapshots/baseline.json`, impacted tests first, healed-vs-bug classification
- [ ] ZIP download
