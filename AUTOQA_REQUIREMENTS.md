# Role & Objective
Act as a Principal Full-Stack & QA Automation Architect. Build **AutoQA Office**—a full-stack, website-agnostic AI self-scripting automation platform. It ingests a user's Functional Requirement Document (FRD) and target URL, autonomously explores the live application, generates a reviewable test case suite, and—upon human approval—outputs production-grade Playwright (TypeScript) automation scripts with self-healing locators and regression testing.

# Tech Stack
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS, Framer Motion (for the interactive corporate office robot animations).
- **Backend:** Node.js / Express (or Next.js API routes + WebSockets/SSE for real-time agent status streaming).
- **Browser Automation:** Playwright (TypeScript) using the Accessibility Tree (`page.accessibility.snapshot()`) + DOM inspection for website exploration and execution.
- **Document Parsing:** `pdf-parse` / `mammoth` / plain text parser for `.pdf`, `.docx`, `.md`, and `.txt` FRDs.
- **Export:** `xlsx` (SheetJS) for downloadable Excel/CSV test case sheets.
- **LLM Integration:** Configurable LLM client (support OpenAI / Anthropic / Gemini via `.env` API keys) with structured JSON outputs.

# Core Workflow (Human-in-the-Loop)
1. **Intake:** User uploads an FRD file (or pastes requirements), enters any target URL, and optionally provides login credentials or `storageState.json`.
2. **FRD Analysis:** The **Analyst Agent** extracts structured functional requirements, user flows, edge cases, and assigns unique Requirement IDs (`REQ-01`, `REQ-02`, etc.).
3. **Live Site Exploration:** The **Explorer Agent** launches headless Playwright, navigates the target URL, captures interactive elements via the Accessibility Tree and DOM attributes, and maps UI states to the FRD requirements (flagging any FRD-to-UI gaps).
4. **Test Case Generation & Review:** The **QA Lead Agent** generates positive, negative, and boundary test cases mapped to `REQ-IDs`. Display them in an interactive, editable table in the UI and allow export to `.xlsx`/`.csv`. Pause execution here for human review (user can edit, delete, add, or approve rows).
5. **Playwright Script Generation:** Once the user clicks **"Approve & Generate Scripts"**, the **Automation Engineer Agent** generates:
   - Modular **Page Object Model (POM)** classes (`pages/*.page.ts`)
   - Clean **Playwright TypeScript specs** (`tests/*.spec.ts`) tagged with `@REQ-ID` and `@regression`
   - A **Locator Registry** (`locators/registry.json`) storing primary and fallback locators.
6. **Execution & Regression Mode:**
   - User can click **"Run Suite"** to execute scripts and view live results + Playwright HTML report.
   - User can click **"Run Regression"** (with an optional note describing website changes). The **Self-Healer Agent** diffs the current Accessibility Tree against the saved baseline, runs impacted tests first, automatically heals broken dynamic locators, and presents a side-by-side diff of healed locators vs. genuine application bugs.

# Dynamic Locator & Self-Healing Architecture
- Enforce strict Playwright locator priority: `getByTestId` > `getByRole` > `getByLabel` > `getByPlaceholder` > `getByText` > semantic CSS. Avoid brittle absolute XPaths or auto-generated dynamic class names (e.g., `css-1a2b3c`).
- Store a fallback fingerprint for every element in `locators/registry.json` (accessible name, ARIA role, tag, parent landmark, text content).
- Implement a custom Playwright fixture/wrapper that catches `TimeoutError` on locator actions, queries the live DOM/Accessibility Tree via the Self-Healer Agent to find the best semantic match, retries the action, and logs the proposed locator patch for user approval.

# Frontend UI: Animated Corporate Office Experience
Build a split-screen dashboard:
- **Top/Left Panel — The Animated Corporate Office (SVG + Framer Motion):**
  - Design a stylized 2D corporate office floorplan with labeled stations: **Reception Desk**, **FRD Analysis Desk**, **Browser Lab**, **QA Review Desk**, **Playwright Dev Desk**, and **Regression/QA Ops Station**.
  - Animate cute, expressive robot agent avatars physically moving between stations as the real backend pipeline progresses via Server-Sent Events (SSE):
    1. *Idle/Intake:* Reception Robot waves and holds a speech bubble asking for the FRD and URL.
    2. *Analyzing:* Robot grabs the uploaded FRD folder, runs to the Analysis Desk, and displays a scanning/typing animation.
    3. *Exploring:* Explorer Robot moves to the Browser Lab with a mini-monitor pulsing as Playwright crawls pages.
    4. *Handoff:* QA Robot walks to the front glass and slides the Test Case Sheet over to the user, waiting with a coffee cup until the user approves.
    5. *Scripting & Regression:* Dev Robot sprints to the Playwright Desk, codes with flying code particles, and celebrates (or triggers a red alert + wrench animation for self-healing) during test runs.
  - Display live speech bubbles above the active robot showing real-time agent logs (e.g., *"Found dynamic checkout button — mapping fallback ARIA role..."*).
- **Bottom/Right Panel — Workspace & Artifacts:**
  - Tabbed view: **1. Setup (FRD + URL)**, **2. Test Cases (Editable Grid + Excel Export)**, **3. Generated Code (Syntax-highlighted POM & Spec Tree + ZIP Download)**, **4. Regression & Healing Diffs**.

# Deliverables & Implementation Plan
Build this cleanly in 3 sequential phases so I can test as we go:
- **Phase 1:** Project scaffold, Corporate Office animated UI with mock SSE state transitions, and FRD/URL intake form.
- **Phase 2:** Real backend pipeline (FRD parser, Playwright Accessibility Tree crawler, LLM test case generator, editable review grid, and Excel export).
- **Phase 3:** Playwright POM + Spec code generator, dynamic locator registry, self-healing wrapper, and Regression Mode.

Include a `demo/` folder with a sample FRD (`sample_saucedemo_frd.md`) targeting `https://www.saucedemo.com` so I can immediately test and demonstrate the end-to-end flow. Start by outlining the folder structure and implementing Phase 1.