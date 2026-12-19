#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_TIMEOUT_MS = 300_000;

function parsePositiveInt(raw, fallback) {
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

function clipOutput(text, maxChars = 2000) {
  if (!text || text.length <= maxChars) return text || "";
  const marker = "\n...[truncated]...\n";
  const half = Math.floor((maxChars - marker.length) / 2);
  return `${text.slice(0, half)}${marker}${text.slice(-half)}`;
}

function parseCommand(raw) {
  const tokens = [];
  let current = "";
  let quote = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: node verification/verify-cli.mjs [--help]

Runs configured verification steps against verification/feature-map.json
from the repository root and emits a structured JSON report to stdout.
Exits 0 only if feature-map.json is valid, at least one check runs, and all checks pass.

Environment variables (at least one VERIFY_*_CMD is required):
  VERIFY_TYPECHECK_CMD     Static type-check command (e.g., "npm run typecheck")
  VERIFY_LINT_CMD          Lint & boundary check command (e.g., "npm run lint")
  VERIFY_TEST_CMD          Unit/integration test command (e.g., "npm test")
  VERIFY_E2E_CMD           Optional runtime/E2E command (e.g., "npm run test:e2e")
  VERIFY_FAIL_FAST=1       Stop executing remaining steps after the first failure
  VERIFY_STEP_TIMEOUT_MS   Per-step timeout in ms (default: ${DEFAULT_TIMEOUT_MS})

Commands are executed directly without a shell; wrap compound commands in a package script or Makefile target.
`);
  process.exit(0);
}

const startAll = Date.now();
const featureMapPath = path.resolve("verification/feature-map.json");
const stepTimeoutMs = parsePositiveInt(process.env.VERIFY_STEP_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);

const steps = [
  { name: "typecheck", cmd: process.env.VERIFY_TYPECHECK_CMD || "" },
  { name: "lint-and-boundaries", cmd: process.env.VERIFY_LINT_CMD || "" },
  { name: "unit-and-integration", cmd: process.env.VERIFY_TEST_CMD || "" },
  { name: "runtime-e2e", cmd: process.env.VERIFY_E2E_CMD || "" }
].filter((step) => step.cmd.trim().length > 0);

const results = [];
let overallStatus = "passed";

if (!fs.existsSync(featureMapPath)) {
  overallStatus = "failed";
  results.push({
    name: "feature-map-check",
    status: "failed",
    durationMs: 0,
    error: "Missing verification/feature-map.json"
  });
} else {
  const mapStart = Date.now();
  try {
    const raw = fs.readFileSync(featureMapPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.features) || parsed.features.length === 0) {
      overallStatus = "failed";
      results.push({
        name: "feature-map-check",
        status: "failed",
        durationMs: Date.now() - mapStart,
        error: "Invalid verification/feature-map.json: expected an object with a non-empty 'features' array"
      });
    } else {
      const invalidFeature = parsed.features.find(
        (f) => !f || typeof f !== "object" || typeof f.id !== "string" || !f.id.trim() || typeof f.entryPoint !== "string" || !f.entryPoint.trim()
      );
      if (invalidFeature) {
        overallStatus = "failed";
        results.push({
          name: "feature-map-check",
          status: "failed",
          durationMs: Date.now() - mapStart,
          error: "Invalid verification/feature-map.json: each feature must define non-empty 'id' and 'entryPoint' strings"
        });
      }
    }
  } catch (err) {
    overallStatus = "failed";
    results.push({
      name: "feature-map-check",
      status: "failed",
      durationMs: Date.now() - mapStart,
      error: `Invalid JSON in verification/feature-map.json: ${err instanceof Error ? err.message : String(err)}`
    });
  }
}

if (steps.length === 0) {
  overallStatus = "failed";
  results.push({
    name: "configured-checks",
    status: "failed",
    durationMs: 0,
    error: "No verification commands configured (set at least one VERIFY_*_CMD)"
  });
}

for (const step of steps) {
  const stepStart = Date.now();
  const [bin, ...args] = parseCommand(step.cmd);
  const proc = spawnSync(bin, args, {
    shell: false,
    encoding: "utf-8",
    env: process.env,
    timeout: stepTimeoutMs
  });
  const durationMs = Date.now() - stepStart;
  const passed = !proc.error && proc.status === 0;

  if (!passed) {
    overallStatus = "failed";
  }

  const checkResult = {
    name: step.name,
    command: step.cmd,
    status: passed ? "passed" : "failed",
    exitCode: proc.status ?? 1,
    durationMs,
    stdoutTail: clipOutput(proc.stdout),
    stderrTail: clipOutput(proc.stderr)
  };

  if (proc.error) {
    checkResult.spawnError = proc.error.message;
    if (proc.error.code === "ETIMEDOUT") {
      checkResult.timedOut = true;
    }
  }

  results.push(checkResult);

  if (!passed && process.env.VERIFY_FAIL_FAST === "1") {
    break;
  }
}

const report = {
  status: overallStatus,
  totalDurationMs: Date.now() - startAll,
  timestamp: new Date().toISOString(),
  checks: results
};

console.log(JSON.stringify(report, null, 2));
process.exit(overallStatus === "passed" ? 0 : 1);
