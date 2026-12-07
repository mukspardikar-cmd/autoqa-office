# AutoQA Office

**An office of AI robot agents that turns a requirements document into a self-healing Playwright test suite, with a human approving every step that matters.**

![AutoQA Office demo](docs/autoqa-office-demo.gif)

AutoQA Office is a website-agnostic test-automation platform. You upload a Functional Requirement Document (FRD) and a target URL. The app then:

- extracts requirements with AI
- explores the live site in a real browser
- drafts traceable test cases for your review
- after you approve them, generates and runs a Page Object Model Playwright suite

When the site changes, Regression Mode compares the live UI with the saved baseline, heals broken locators safely, and asks you to approve every locator patch.

The whole pipeline is shown live as an animated office, where each agent is a robot walking between desks.

## How it works

```
FRD (PDF · DOCX · MD · TXT · pasted)
  → AI requirement extraction (REQ-01, REQ-02 …)
  → Playwright exploration of the live site (Accessibility Tree + DOM)
  → AI test cases: positive, negative, boundary, validation, navigation, workflow
  → Human review: edit · add · delete · filter · export to Excel / CSV · approve
  → Page Object Model classes + Playwright specs + locator registry
  → Run Suite: live results + Playwright HTML report
  → Regression Mode: baseline diff, impacted tests first, self-healing, human approval of patches
```

## Meet the office

| Robot | Role | Desk |
|---|---|---|
| **Rexi** | Reception: checks in the FRD, URL and (server-only) credentials | Reception Desk |
| **Ana** | Analyst: parses the FRD and extracts requirements, flows, rules and edge cases | FRD Analysis Desk |
| **Scout** | Explorer: crawls the site in headless Chromium and maps the UI to requirements | Browser Lab |
| **Quinn** | QA Lead: writes traceable test cases and slides the sheet to you for review | QA Review Desk |
| **Dev** | Automation Engineer: generates POM classes, specs and the locator registry, then runs the suite | Playwright Dev Desk |
| **Medic** | Self-Healer: regression scans, locator healing and patch proposals | Regression / QA Ops |

Speech bubbles show the agents' real log messages, streamed from the server with Server-Sent Events.

## Key features

- **Real AI, honestly labelled:** Gemini, OpenAI or Anthropic return schema-validated JSON. Without a key, a rule-based fallback runs, and its output is always labelled "Demo fallback · not AI".
- **Requirement traceability:** every test case references a `REQ-ID` and elements the Explorer actually observed. Generated specs are tagged `@REQ-xx`, `@TC-xxx` and `@regression`.
- **Website-agnostic exploration:**
  - logs in with credentials or a `storageState.json`
  - crawls the same site only, never submitting forms or clicking logout, delete or pay
  - detects CAPTCHA and MFA and never bypasses them
- **Human approval gate:** scripts are generated only from the cases you approve.
- **Semantic locators:** priority is `getByTestId` > `getByRole` > `getByLabel` > `getByPlaceholder` > `getByText` > semantic CSS. There is no XPath, and dynamic class names are never used.
- **Locator registry:** `locators/registry.json` stores each element's primary locator, fallbacks and a semantic fingerprint (role, accessible name, tag, landmark, test id …).
- **Self-healing that doesn't hide bugs:** when a locator breaks, the fixture ranks live elements by similarity.
  - It retries only when the match is confident and clearly better than the alternatives, and never onto destructive controls.
  - Every patch waits for your approval before the registry changes.
  - Each failure gets exactly one category: broken locator, application bug, auth/session, network/environment, test data or test script.
- **Regression Mode:**
  - compares the semantic UI of every explored page with the saved baseline
  - ignores elements that are merely hidden, such as a closed menu
  - runs impacted tests first, then the rest
  - shows changed elements, healing proposals and genuine failures side by side
- **Generated code viewer:** a syntax-highlighted file tree, a requirement → test → result traceability view, and a ZIP download of the project.
- **Excel and CSV exports** of the reviewed test cases (SheetJS).

## Tech stack

| Layer | Technology |
|---|---|
| UI | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion |
| Real-time | Next.js Route Handlers + Server-Sent Events (with `Last-Event-ID` replay) |
| Browser automation | Playwright 1.65 (`ariaSnapshot` Accessibility Tree + DOM inspection), Playwright Test for generated suites |
| Documents | `pdfjs-dist` (PDF), `mammoth` (DOCX), Markdown / text |
| AI | Provider-independent REST client for Gemini, OpenAI and Anthropic; JSON-schema validation, retries, fallback model |
| Export | SheetJS (`xlsx`), RFC 4180 CSV, a built-in ZIP writer |

## Setup (Windows)

Requires **Node.js 20.9+** (Node 22 LTS recommended) and Git.

```powershell
git clone <your-repo-url> autoqa-office
cd autoqa-office
npm install
npx playwright install chromium
copy .env.example .env.local
```

Edit `.env.local` and set your AI provider, for example:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-key-here
GEMINI_MODEL=gemini-3.5-flash-lite
```

Then start the app:

```powershell
npm run dev
```

Open http://localhost:3000.

1. Click **Load SauceDemo sample**.
2. Enter the login credentials SauceDemo shows on its own login page.
3. Click **Start AutoQA Pipeline**.

### Try a flight booking flow (like Yatra.com)

AutoQA Office is website-agnostic, so you can point it at any site with an FRD and a URL. For a travel-booking demo, use **BlazeDemo**, a public practice site with a flight search flow.

1. Click **Load Flight booking sample**. It loads [`demo/sample_blazedemo_frd.md`](demo/sample_blazedemo_frd.md) and sets the target URL to `https://blazedemo.com`, with no credentials.
2. Click **Start AutoQA Pipeline**, review the test cases, approve them and click **Run Suite**.

A sample run extracted 8 requirements, explored 6 pages, generated 6 test cases and passed 5 of 6. The Explorer never submits forms, so the flight results and purchase pages show up as coverage gaps in the mapping.

**Why not Yatra.com directly?** An FRD for the Yatra.com flight search is included in [`demo/sample_yatra_frd.md`](demo/sample_yatra_frd.md), and requirement extraction works on it. But Yatra.com blocks automated (headless) browsers, so exploration stops with `net::ERR_HTTP`. AutoQA Office does not bypass bot protection, so live travel sites like this cannot be explored.

## Tests

| Command | What it runs |
|---|---|
| `npm run verify` | Typecheck, lint and production build |
| `npm test` | Unit and integration tests. Integration tests drive real Chromium against a local fixture shop that can simulate a new release; no internet needed. |
| `npm run test:unit` / `npm run test:integration` | Each suite on its own |
| `npm run test:e2e` | Dashboard end-to-end, from intake to regression and patch approval. AI is disabled. |
| `npm run test:live` | Real SauceDemo exploration, plus a Gemini smoke test if a key is configured. Needs internet and may use API quota. |

The full requirement traceability audit, with evidence for every requirement, is in **[docs/AUDIT.md](docs/AUDIT.md)**.

## Security

- **API keys:** read only on the server from `.env.local`, which is git-ignored. They are never sent to the browser, SSE events, logs, exports or generated code.
- **Login credentials and `storageState`:**
  - kept only in server memory and wiped after a time limit
  - never logged, streamed or written to disk
  - passed to the test process only as environment variables, and scrubbed from its output
- **Generated tests:** they read credentials from `AUTOQA_USERNAME` / `AUTOQA_PASSWORD` at run time and fill them without writing the values into reports.
- **No arbitrary code execution:** AI output is structured data validated against the observed UI. Code is rendered only from fixed templates. Generated files are hash-checked before every run, and modified projects are refused.
- **Controlled browser execution:**
  - one suite at a time, with a hard timeout
  - an allow-listed child-process environment with no API keys
  - safe crawling rules
- **Run artefacts:** stored in the git-ignored `runs/` folder; the report endpoint blocks path traversal.

## Documentation

- [docs/AUDIT.md](docs/AUDIT.md): requirement traceability audit (Pass / Partial / Fail with evidence)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): structure, event contract, security rules, dependencies
- [docs/DEVELOPMENT_CHECKLIST.md](docs/DEVELOPMENT_CHECKLIST.md): what was built and verified
- [AUTOQA_REQUIREMENTS.md](AUTOQA_REQUIREMENTS.md): original specification

## Author

**Mukta Pardikar**
