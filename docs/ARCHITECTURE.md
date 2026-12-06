# AutoQA Office — Architecture & Plan (all three phases)

Authoritative spec: [`AUTOQA_REQUIREMENTS.md`](../AUTOQA_REQUIREMENTS.md). The platform is website-agnostic; SauceDemo is only the demo target.

## Folder structure

Legend: **[P1]** Phase 1 · **[P2]** Phase 2 (built) · **[P3]** planned.

```
autoqa-office/
├─ demo/sample_saucedemo_frd.md                [P1] sample FRD → https://www.saucedemo.com
├─ e2e/phase1.spec.ts                          [P1+P2] dashboard E2E (playwright.e2e.config.ts)
├─ tests/                                      [P2] playwright.config.ts projects
│  ├─ unit/        llm · frd-parser · agents · export · orchestrator
│  ├─ integration/ explorer.spec.ts            real Chromium vs local fixture shop
│  ├─ live/        saucedemo.spec.ts           real SauceDemo (+ AI when a key is configured)
│  └─ fixtures/    shop-site.ts · exploration.ts · FRD PDF/DOCX + corrupted files
├─ src/
│  ├─ app/api/
│  │  ├─ runs/route.ts                         [P2] multipart intake → runId (FRD bytes + server-only secrets)
│  │  ├─ runs/[id]/events/route.ts             [P1] SSE (replay + Last-Event-ID)
│  │  ├─ runs/[id]/approve/route.ts            [P2] validated, reviewed cases → Phase 3 preview
│  │  ├─ runs/[id]/run · regression            [P1 preview → P3]
│  │  ├─ export/route.ts                       [P2] POST → .xlsx (SheetJS) or .csv
│  │  ├─ status/route.ts                       [P2] AI provider status (no key material)
│  │  └─ demo/frd/route.ts                     [P1]
│  ├─ components/ office/* · workspace/* (TestCasesTab = editable grid + coverage report) · ui/*
│  ├─ hooks/usePipeline.ts                     SSE client + reducer (ai-status, browser, exploration, mapping…)
│  └─ lib/
│     ├─ llm/ config · schema · providers (Gemini/OpenAI/Anthropic REST) · client (validate + retry)   [P2]
│     ├─ parsers/frd-parser.ts                 [P2] pdfjs-dist · mammoth · md/txt/pasted
│     ├─ explorer/explorer.ts                  [P2] Playwright: aria snapshot + DOM, login, safe crawl
│     ├─ agents/ analyst · mapper · qa-lead    [P2] AI + labelled fallbacks
│     ├─ export/ columns · csv · xlsx          [P2]
│     ├─ pipeline/ orchestrator · run-store · persistence · testcase-validation · types · agents (choreography)
│     │           mock-pipeline.ts             Phase 3 preview only (scripts / run / regression)
│     ├─ codegen/ · healing/                   [P3]
│     └─ validation.ts
└─ runs/<runId>/                               [P2] requirements.json · exploration.json · snapshots/baseline.json · testcases.*.json
```

## Event contract (stable across phases)

`src/lib/pipeline/types.ts` defines `PipelineEvent`, streamed as SSE `event: pipeline` with monotonically increasing `id`. The browser reconnects with `Last-Event-ID` and the server replays only missed events. Phase 1 drives the contract from `mock-pipeline.ts`; Phases 2–3 replace the producer only, so the office animation and tabs don't change.

Stages: `idle → intake → analyzing → exploring → generating → review (human gate) → scripting → ready → executing → complete`, plus `regression → healing → complete`, and `error`.

Phase 2 events: `ai-status` (AI vs fallback, with the reason), `browser` (the page the Explorer is on), `requirements` / `mapping` / `testcases` (each with `source: ai | fallback`) and `exploration` (a trimmed summary with no aria YAML and no secrets).

## Honesty & security rules (Phase 2)

- **AI vs fallback.** No key, or a failed AI call, switches the run to a rule-based fallback. It is announced over SSE, labelled on every artefact ("Demo fallback · not AI"), and recorded in exports.
- **Traceability.** The mapper discards element refs the Explorer didn't observe. The QA Lead rejects cases for unknown or unmapped requirements, or with no observed element. Reviewer-added cases are labelled `manual`.
- **Secrets.** API keys are read from `process.env` on the server only and sent only in request headers; errors are redacted. Credentials and storageState live in `run.secrets` (never emitted), are scrubbed from every string the Explorer returns, and are dropped after exploration.
- **Safe exploration.** Same-origin only, bounded by pages, depth and time. The Explorer never submits forms (except the optional login), never clicks logout, delete, pay or add-to-cart, and stops at CAPTCHA/MFA.

## Dependencies

| Package | Phase | Purpose |
|---|---|---|
| `next` 16, `react` / `react-dom` 19.2 | P1 | App Router UI + Route Handlers (API, SSE) |
| `typescript` 5.9, `@types/*` | P1 | Strict typing |
| `tailwindcss` 4 + `@tailwindcss/postcss` | P1 | Styling (CSS-first config in `globals.css`) |
| `framer-motion` 12 | P1 | Robot walking, poses, station effects, speech bubbles |
| `clsx` | P1 | Conditional class names |
| `eslint` 9 + `eslint-config-next` 16 | P1 | Linting (flat config) |
| `@playwright/test` ≥ 1.63 | P1 | Dashboard E2E tests; P3 runs generated suites |
| `playwright` 1.65 | P2 | Explorer: real Chromium, `ariaSnapshot()` / `ariaSnapshotJSON()` + DOM attributes |
| `pdfjs-dist` 6 | P2 | PDF text extraction (Mozilla, maintained; chosen over `pdf-parse`, which wraps it) |
| `mammoth` 1.11 | P2 | DOCX text extraction |
| `xlsx` 0.20.3 (SheetJS, official CDN tarball) | P2 | Excel export (the npm registry copy is stale at 0.18.5) |
| — | P2 | LLM providers via plain `fetch` (no SDKs); JSON-schema validation built in (`lib/llm/schema.ts`), so no `zod` |
| `jszip` | P3 | ZIP download of the generated project |
| `shiki` (optional) | P3 | Richer syntax highlighting than the built-in highlighter |

### Spec note — accessibility API

The spec mentions `page.accessibility.snapshot()`. That API has been **removed** from current Playwright (verified against Playwright 1.63 type definitions). To honour both the spec's intent and the "no deprecated APIs" rule, Phase 2 uses `page.ariaSnapshot({ mode: "ai" })` and `page.ariaSnapshotJSON()`, which return the same accessibility tree (roles, accessible names, states) plus DOM attribute inspection for `data-testid` / `data-test`.

SauceDemo uses `data-test` attributes, so generated suites set `testIdAttribute` per site from what the Explorer observes rather than hard-coding a site.

## External keys & permissions

| Item | Needed from | Notes |
|---|---|---|
| `GEMINI_API_KEY` (or `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) + `LLM_PROVIDER` | Phase 2 | Only the selected provider's key is required. `.env.local` (git-ignored). |
| Chromium for Playwright | Phase 2 | `npx playwright install chromium` (one-time download). |
| Outbound network to target sites | Phase 2 | The server must reach the URL under test. |
| Target-site credentials / `storageState.json` | Optional | Only for sites behind login; never logged or streamed over SSE. |
