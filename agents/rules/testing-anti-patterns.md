---
title: Prevent AI Coding Agent Test Anti-Patterns
impact: CRITICAL
tags:
  - testing
  - quality
  - anti-patterns
---

# Prevent AI Coding Agent Test Anti-Patterns

Tests must verify observable behavior against `SPEC.md` (if used) or task/issue acceptance criteria rather than mirroring implementation details or relying on hollow assertions, excessive mocks, or bloated copy-paste blocks. `ast-grep` rules (`rules/ts-no-hollow-assertions.yml`, `rules/ruby-rspec-anti-patterns.yml`, `rules/no-wait-for-timeout.yml`, `rules/no-xpath-selector.yml`), `spa/scripts/check-test-guardrails.mjs` (optional pre-write/pre-commit fallback), and `dependency-cruiser` (`spa/.dependency-cruiser.cjs`) enforce statically checkable rules; boundary-case coverage and semantic judgment are enforced via acceptance-criteria traceability and code review.

## 1. No Tautological Tests or Private Internal Imports

Test through the feature's public entrypoint (`index.*`, `public/*`, store actions, or controller endpoints), never by importing `*/internal/*` or duplicating internal formulas to compute expected values.

**Incorrect:**
```ts
import { calculateDiscountInternal } from '../internal/pricing';

test('calculates discount', () => {
  const price = 1000;
  expect(calculateDiscountInternal(price, 0.1)).toBe(price * (1 - 0.1));
});
```

**Correct:**
```ts
import { createTimerSession } from './timerDomain';

test('creates an active timer session with normalized initial segment', () => {
  const session = createTimerSession({ issueId: 10, subject: 'Task', minutes: 25, autoStop: false, now: 1_000 });
  expect(session).toMatchObject({ issueId: 10, intervalMinutes: 25, status: 'running' });
});
```

## 2. No Excessive Mocking of Internal Modules

Only mock or stub external I/O boundaries (`spa/src/api/client.ts`, `localStorage`, browser APIs, clock, or Redmine external I/O). Never mock internal domain/scheduling/calculation modules or use RSpec `allow_any_instance_of` just to assert `toHaveBeenCalledWith`.

**Incorrect:**
```ts
vi.mock('../domain/timer/timerDomain');
test('ticks timer', () => {
  tickTimer();
  expect(computeTick).toHaveBeenCalled();
});
```

**Correct:**
```ts
test('advances timer state using deterministic fake clock input', () => {
  const resolved = resolveTimerTick(session, 1_000 + 60_000);
  expect(resolved.phase).toBe('running');
});
```

## 3. No Hollow Assertions (`toBeDefined` / Bare `toThrow` / Bare `.to raise_error`) & E2E Guardrails

Always assert concrete domain values, state transitions, and specific error classes or messages. (`rules/ts-no-hollow-assertions.yml` warns on legacy TS/E2E tests during brownfield ratchet; `rules/ruby-rspec-anti-patterns.yml` blocks bare `.to raise_error` in RSpec while allowing `.not_to raise_error`.)

For Playwright E2E tests (`spa/tests/e2e/**/*.ts`, `spa/tests/e2e-redmine/**/*.ts`, `website/tests/**/*.spec.ts`), fixed `waitForTimeout()` calls and XPath selectors (`xpath=`, `//`, `(//`) are blocked as errors by `rules/no-wait-for-timeout.yml` and `rules/no-xpath-selector.yml` (existing debt files are listed in rule `ignores` for brownfield ratchet). Prefer web-first assertions (`toBeVisible()`, `toBeHidden({ timeout })`), `waitForResponse()`, and accessible locators (`getByRole`, `getByLabel`, `getByText`, `data-testid`).

**Incorrect:**
```ts
test('parses date', () => {
  const res = parseDateOnly('2026-01-01');
  expect(res).toBeDefined();
  expect(() => parseDateOnly('bad')).toThrow();
});
```

**Correct:**
```ts
test('parses YYYY-MM-DD as UTC midnight and rejects invalid format', () => {
  expect(parseDateOnly('2026-01-01')).toBe(Date.UTC(2026, 0, 1));
  expect(() => parseDateOnly('bad')).toThrow(/Invalid date/);
});
```

## 4. Cover Boundary & Failure Cases (Not Only Happy Paths)

Every feature test suite must trace to `docs/specifications/` or task/issue acceptance criteria and cover boundary/edge cases (empty collections, zero/negative boundaries, unauthorized access, Redmine permission checks, timezone/DST/month-end edges) alongside happy paths.

## 5. No Copy-Paste Test Bloat

Keep each test case focused on a single behavior (<= 5 assertions and <= 40 lines per test block). Extract shared setup into factories or fixtures, and follow `spa/src/domain/timer/` test structure rather than expanding monolithic test files.

**Incorrect:**
```ts
test('handles full lifecycle', async () => {
  // 80 lines mixing creation, update, conflict, and deletion assertions
});
```

**Correct:**
```ts
test('marks operation conflicted when server lock_version advances', () => {
  const state = applyConflictResponse(initialSnapshot, stalePatch);
  expect(state.taskConflicts['task-1']).toMatchObject({ reason: 'stale_revision' });
});
```

Reference: `spa/src/domain/timer/`
