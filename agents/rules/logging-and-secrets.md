---
title: Enforce Structured Logging & Secret Protection
impact: CRITICAL
tags:
  - logging
  - security
  - secrets
  - observability
---

# Enforce Structured Logging & Secret Protection

Raw `console.log` / `puts` / `p` calls bypass structured keys and secret redaction, while leaked credentials, API tokens, or `.env*` inspection cause security incidents. Route new operational logs through the centralized logging wrapper and keep secrets out of logs and agent context.

## 1. Structured Logging Rules

1. **Ban Raw Console / Stdout Output in Product Code:** Never call `console.log` in `spa/src/` outside `spa/src/utils/logger.ts` (enforced by ESLint `no-console`), and never call `puts` or `p` in `app/` or `lib/` (enforced by `rules/ruby-no-raw-puts.yml`). For new frontend logging, use `logger` in `spa/src/utils/logger.ts`; for Ruby backend logging, use `Rails.logger`.
2. **Wrap External I/O & Failure Boundaries Only:** Log external Redmine API, calendar reload, and persistence failure boundaries; do not add noisy logs inside pure `spa/src/domain/` or `spa/src/scheduling/` functions.
3. **Log and Rethrow Errors:** When catching an operational error to log it, always rethrow or return an explicit failure/conflict state—never swallow errors into a false success.
4. **Log Summaries, Not Full Payloads:** Record entity IDs (`projectId`, `issueId`) and metrics (`ms`, `status`), never entire issue descriptions, custom fields, or user objects (see `agents/rules/project-invariants.md` Workload and security).
5. **Standard Structured Keys:** Include `name` (`<domain>.<action>`), `projectId` / `issueId` (when applicable), `ms`, and normalized error summary (`{ name, message }`).

**Incorrect:**
```ts
console.log('loaded issues', projectId, issuesPayload);
```

**Correct:**
```ts
import { logger } from '../utils/logger';

logger.info('gantt.issuesLoaded', {
  projectId,
  issueCount: issuesPayload.length,
});
```

## 2. Zero Secrets or Raw PII in Logs & Agent Context

- **Never Log Sensitive Values:** Redmine API keys, CSRF tokens, passwords, session cookies, and raw PII (full email, login credentials) must never appear in any log level or test capture.
- **Lock Down `.env*` Access:** `.gitignore` already excludes `.env*` and private keys (`*.pem`, etc. must not be committed). Configure agent tool deny rules for `.env*` and secret files where supported by the harness.

Reference: `spa/src/utils/logger.ts`
