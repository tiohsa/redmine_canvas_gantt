# AGENTS.md — Redmine Canvas Gantt

Repository operating instructions for AI coding agents and developers. Keep this file concise (<100 lines); detailed invariants and non-linted rules live in `agents/rules/`.

## 1. Architecture & Directory Map

- **Mode:** `BROWNFIELD_RATCHET` (Redmine 6.0 / 6.1 / 7.0 plugin + React 19 / TS 5.9 SPA + VitePress manual)
- **Dependency Rule (`->` = may import from):**
  - SPA: `components/renderers -> stores/services/api/scheduling/utils -> domain -> types` (ratcheted via `spa/.dependency-cruiser.cjs`; external imports into `*/internal/*` are forbidden)
  - Backend: `app/controllers -> lib/redmine_canvas_gantt`
- **Key Paths:**
  - `spa/src/domain/`: Pure domain logic (only imports `src/domain/` or `src/types/`).
  - `spa/src/{stores,services,api,scheduling,utils}/`: State, async mutation/read boundaries, date-only utils, and `spa/src/utils/logger.ts`.
  - `spa/src/{components,renderers}/`: React UI and Canvas renderers.
  - `app/`, `lib/redmine_canvas_gantt/`, `spec/`: Redmine Rails controllers, views, calendar/mutation services, and RSpec suite.
  - `sgconfig.yml`, `rules/`, `rule-tests/`: Cross-language `ast-grep` YAML rules and tests (TS + Ruby).
  - `verification/`: `feature-map.json` and `verify-cli.mjs` for Playwright E2E harness.
  - `docs/` & `website/`: Development specs (`docs/specifications/`) and public user manual (`website/{ja,en}/`).
- **Feature Reference:** Before adding a new pure domain module or test, inspect `spa/src/domain/timer/` and follow its structure.

## 2. Active Rules (`agents/rules/`)

- `agents/rules/project-invariants.md` — Read before modifying task persistence, async boundaries, date-only logic, scheduling, baselines, calendars, workload, i18n, `assets/build/`, or docs.
- `agents/rules/testing-anti-patterns.md` — Read when writing or modifying Vitest, RSpec, or Playwright tests.
- `agents/rules/logging-and-secrets.md` — Read when adding logging, external I/O, or config/secret handling.

## 3. Standard Development & Testing Workflow

1. **Confirm Acceptance Criteria First:** Check `docs/specifications/` and task/issue acceptance criteria and boundary cases before editing code.
2. **Implement Within Boundaries:** Preserve existing framework roots and store/service boundaries (`spa/scripts/check-async-contract.mjs`). Prefer `ast-grep run` for syntax-aware search and `ast-grep scan` to check rules. Never add file-level suppression directives (`eslint-disable`, `@ts-ignore`, `@ts-nocheck`, `# rubocop:disable`); rule-scoped inline suppressions require a reason comment and are allowed only on external-SDK/generated boundaries. Never edit `assets/build/` by hand.
3. **Write Behavior-Driven Tests (`agents/rules/testing-anti-patterns.md`):**
   - Follow Red-Green-Refactor (`test-driven-development` for unit/integration, `e2e-testing` for E2E): expand acceptance criteria into a test list first and finish with `npm run verify`.
   - Test public entry points (`index.*`, store actions, controller endpoints), never `*/internal/*` details.
   - Mock only external I/O boundaries (never `allow_any_instance_of` or internal modules).
   - Assert concrete values, state transitions, and specific error classes/messages. Static guardrails (`ast-grep` / `spa/scripts/check-test-guardrails.mjs`) block fixed `waitForTimeout()`, XPath selectors, `toBeDefined()`, bare `toThrow()`, and bare `.to raise_error`.
   - Cover boundary/failure cases (timezone/DST, permissions, empty/invalid inputs) alongside happy paths.
4. **Run Single Verification Command:** Update `verification/feature-map.json` when E2E features/selectors change, then run:
   ```bash
   npm run verify
   ```
   For Playwright E2E JSON report verification, run `node verification/verify-cli.mjs --help` for `VERIFY_*_CMD` usage (`npm run verify:e2e`). See `agents/rules/project-invariants.md` for Ruby Docker RSpec, Redmine E2E, and `website/` checks.

## 4. Continuous Hardening (Three-Strike Rule)

- If a review or verification failure repeats **3 or more times**, promote it into ESLint, `spa/.dependency-cruiser.cjs`, an `ast-grep` rule (`rules/*.yml` + `rule-tests/*-test.yml`), or a safe wrapper in `spa/src/utils/` / `lib/`.
- Never modify `spa/eslint.config.js`, `spa/.dependency-cruiser*`, `sgconfig.yml`, `rules/`, `rule-tests/`, `agents/rules/`, `verification/`, or `spa/scripts/check-*.mjs` to weaken checks without explicit human approval.
