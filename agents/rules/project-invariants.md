---
title: Redmine Canvas Gantt Project Invariants & Documentation Policy
impact: CRITICAL
tags:
  - invariants
  - documentation
  - redmine
  - scheduling
---

# Redmine Canvas Gantt Project Invariants & Documentation Policy

## 1. Project Context & Approach

- Redmine plugin: Ruby/Rails backend (`app/`, `lib/`, `spec/`), React 19 + TypeScript 5.9 + Vite 8 + Zustand 5 SPA (`spa/`), and static user manual (`website/`). Support Redmine 6.0, 6.1, and 7.0.
- Node.js runtime: `spa/` requires `^22.12.0 || ^24.0.0 || >=26.0.0`; `website/` requires `>=22`.
- Follow existing code and tests. Read documentation only for the affected area; make the smallest coherent change and preserve unrelated work, public contracts, compatibility, and existing UX.
- For complex or cross-boundary work, identify invariants and regression scenarios first.

## 2. Domain & Contract Invariants

- **Task persistence:** Use the existing `ServerSnapshot` / `LocalPatch` / `MutationOperation` model in `spa/src/stores/TaskStore.ts`, `spa/src/stores/EditMetaStore.ts`, and `spa/src/stores/taskStore/`. Preserve auto-save, sequential manual-save settlement, draft intents, conflict recovery, and atomic mutations. Do not add competing dirty-state or save pipelines.
- **Async boundaries:** Preserve request generation, view context, and revision guards: stale or superseded responses must not overwrite current task state, baselines, or edits. Route reads/writes through existing store, service, and API layers; obey `spa/scripts/check-async-contract.mjs`.
- **Date-only:** Redmine `YYYY-MM-DD` values are calendar dates, not instants. `spa/src/utils/dateOnly.ts` represents them as UTC midnight for timezone-independent calculation, **not** as a local timestamp. Use its conversions; never parse via `new Date('YYYY-MM-DD')` or serialize date-only values with `toISOString()`. Use local dates only at explicit display/today boundaries. Check timezone and DST edge cases.
- **Relations and scheduling:** Preserve Redmine issue visibility, permissions, supported relation types, manual relation drafts, atomic schedule updates, optimistic revisions, and conflict recovery. Keep derived parent issue dates server-owned (Redmine calculates parent dates from children; do not synthesize client-side parent mutations). For dependency calculations, use the successor issue's project calendar where required.
- **Baselines:** Preserve baseline snapshot lifecycle and comparison models. Enforce the `manage_canvas_gantt_baseline` permission on creation and deletion; route baseline updates through `useBaselineStore` and the existing API contracts.
- **Calendars:** Keep Ruby loader/repository/resolver, API, and SPA consistent. YAML supports inheritance, project mapping, and working-day overrides. Root `holiday.csv` uses one shared `global` calendar; CSV and YAML may not coexist in that directory. Invalid reloads must not replace the last valid snapshot. When changing CSV parsing, cover headered/headerless cases as applicable, invalid/duplicate dates, and first-row data loss; do not describe proposed behavior as already implemented.
- **Workload and security:** Enforce Redmine project, issue, and time-entry visibility server-side. Keep planned and actual issue scopes consistent unless specified otherwise; aggregate large datasets server-side. Do not expose restricted data in API responses or logs.
- **UI and localization:** Preserve established interactions, dialog viewport containment, and accessibility. Keep added i18n keys aligned across `config/locales/*.yml`, `app/controllers/canvas_gantts_controller.rb` (`I18N_LABELS`), and the SPA payload (`i18n.t` and `tr` calls), validated by `npm --prefix spa run check:i18n-contract`.
- **Generated files:** Never edit `assets/build/` by hand. Regenerate through `spa` build scripts and include the manifest and its referenced assets when required. `check:build-artifacts` compares files with `HEAD`; its archive check belongs after the necessary artifacts are committed or in CI.

## 3. Documentation Ownership & Maintenance

- **Canonical development specifications:** `docs/README.md` indexes the feature specifications in `docs/specifications/`. Write new and updated development specifications in English, preserving code identifiers and exact UI labels where quoted (also applies to `docs/README.md` and maintained architecture docs under `docs/`; archived Japanese manuals and compatibility notices retain their existing language and paths). Update affected specifications alongside feature or contract changes, verify against code and tests, distinguish observed implementation from unresolved limitations and proposed behavior, record reviewed commit/date, and keep development HEAD separate from released manual versions. Do not recreate dated instructions, planning notes, or review reports in `docs/` as competing specifications.
- **Canonical manual:** `website/ja/` and `website/en/` are the sole maintained public user manual (static VitePress site with dependencies isolated from `spa/`). Include affected Japanese and English pages in the same change when user-observable behavior, UI, workflows, permissions, configuration, installation, or supported versions change. Keep locale structure, navigation, links, and major warnings aligned, and flag unfinished translations explicitly.
- **README & legacy references:** `README.md` and `README_ja.md` hold product intro, feature overview, demo, requirements, minimal installation/Quick Start, and links only to manual homepages and developer guides. Preserve `docs/manual_ja.md` and `QUERY_PARAMETERS*.md` paths and migration notices.
- **Grounding, assets, and deployment:** The manual currently covers v0.21.0 (see `website/MAINTENANCE.md`). Never describe development HEAD features as released, invent labels/screenshots/defaults/outputs, or depict generated mockups as screenshots. Prefer captures via `website/scripts/` (`capture-core.mjs`, `capture-panels.mjs`, `capture-display.mjs`, `encode-recordings.mjs`, `manual-demo.rb`) with sanitized data. Keep `/redmine_canvas_gantt/` Pages base, minimal Actions permissions, and static manual scope (no backend APIs/DB/auth/analytics).

## 4. Extended Verification Matrix & Safety

| Scope | Commands / checks (from `spa/` unless noted) |
| --- | --- |
| Full static + unit gate | `npm run verify` (repo root) or `npm --prefix spa run verify` |
| Focused frontend test | `npm run test -- --run src/utils/businessCalendar.test.ts` |
| Frontend bundling / artifacts | `npm run build && npm run check:build-artifacts` |
| Supply chain / security | `npm run security:supply-chain` |
| Performance / benchmark | `npm run benchmark:critical-path` or `npm run benchmark:ci:run` |
| Timezone DST coverage | `TZ=Asia/Tokyo npm run test -- --run src/domain/timer/timerDomain.timezone.test.ts` (and `America/Los_Angeles`) |
| Mock E2E (no Docker) | `npx playwright test tests/e2e/gantt-conflicts.pw.ts` |
| Ruby backend (Docker) | `docker compose exec -T redmine env -u BUNDLE_WITHOUT bundle exec rspec plugins/redmine_canvas_gantt/spec` (from repo root) |
| Redmine UI E2E (disposable stack) | `npx playwright test -c playwright.redmine.config.ts tests/e2e-redmine/business-calendar.pw.ts` |
| Documentation website | From `website/`: `npm ci && npm run check && npm run docs:build && npm run test:smoke` |

- Never reset shared databases, load destructive fixtures, remove Docker volumes, or run `docker compose down -v` unless the environment is explicitly disposable and authorized.
- Distinguish newly introduced failures from pre-existing failures; report checks not run or blocked rather than implying they passed.
- Do not commit, amend, merge, rebase, reset, push, open PRs, delete data, or modify external systems without explicit authorization. Preserve unrelated working-tree changes.
