# AutoQA Office

A website-agnostic AI test-automation platform. Upload a Functional Requirement Document (FRD) and a target URL. An office of animated agent robots then parses the FRD, explores the live site in a real browser, maps requirements to the UI, and drafts traceable test cases for your review. Once you approve them, it generates Playwright scripts (Phase 3).

> **Status: Phase 2 of 3.**
> - **Real:** intake, FRD parsing, AI requirement extraction, Playwright exploration, UI mapping, AI test-case generation, the editable review grid, Excel/CSV export and the approval gate.
> - **Phase 3 preview (mock, clearly labelled):** script generation, suite execution and regression/self-healing.
>
> See [`docs/DEVELOPMENT_CHECKLIST.md`](docs/DEVELOPMENT_CHECKLIST.md).

## Quick start

Requires **Node.js 20.9 or newer** (Node 22 LTS recommended).

```bash
cd autoqa-office
npm install                        # installs the Phase 2 deps: pdfjs-dist, mammoth, xlsx (SheetJS CDN), playwright
npx playwright install chromium    # one-time browser download for the Explorer Agent
npm run dev                        # http://localhost:3000
```

Put your key in `.env.local`: `LLM_PROVIDER=gemini` plus `GEMINI_API_KEY=…`; see `.env.example`. Without a key the app still runs, but every agent output is labelled **"Demo fallback · not AI"**.

Click **Load SauceDemo sample**, then **Start AutoQA Pipeline**.

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run verify` | typecheck + lint + production build |
| `npm test` | Unit + integration tests (integration launches real Chromium against a local fixture shop; no internet needed) |
| `npm run test:unit` / `npm run test:integration` | Each suite on its own |
| `npm run test:live` | Real exploration of https://www.saucedemo.com, plus the AI pipeline if a key is configured (internet needed) |
| `npm run test:e2e` | Dashboard E2E (starts `next dev` with AI disabled; explores a local fixture shop) |

## How a run works

1. **Rexi (Reception)** checks in the FRD and URL. Credentials and `storageState.json` stay on the server and are never logged or streamed.
2. **Ana (Analyst):**
   - Parses PDF (`pdfjs-dist`), DOCX (`mammoth`), Markdown, TXT or pasted text, reporting per-page progress.
   - The LLM extracts requirements, user flows, business rules, edge cases and acceptance criteria as schema-validated JSON, with `REQ-xx` IDs.
3. **Scout (Explorer):**
   - Launches headless Chromium, logs in with credentials or restores `storageState`. It never bypasses CAPTCHA or MFA.
   - Crawls the same origin safely: follows links and navigation-style buttons, and never submits forms or clicks logout, delete, pay or add-to-cart.
   - Reads `page.ariaSnapshot()` / `ariaSnapshotJSON()` plus DOM attributes, then maps the requirements to the observed UI and reports any gaps.
4. **Quinn (QA Lead):** produces positive, negative, boundary, validation, navigation and workflow cases. Every case must reference a real requirement **and** observed elements; anything else is rejected.
5. **You:** edit, add, delete, filter and search the cases, include or exclude them, export to **Excel or CSV**, then **Approve**.
6. **Phase 3 preview:** script generation, running and regression.

Run artefacts are written to `runs/<runId>/`: parsed requirements, exploration, the aria-snapshot baseline, and draft/approved cases.

## Docs

- [`AUTOQA_REQUIREMENTS.md`](AUTOQA_REQUIREMENTS.md): original specification
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): structure, event contract, dependencies, security
- [`docs/DEVELOPMENT_CHECKLIST.md`](docs/DEVELOPMENT_CHECKLIST.md): progress per phase
