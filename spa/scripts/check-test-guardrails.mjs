#!/usr/bin/env node
import { readFileSync } from "node:fs";

const FORBIDDEN = [
  {
    id: "no-wait-for-timeout",
    regex: /\bwaitForTimeout\s*\(/,
    msg: "Fixed waitForTimeout() is banned; use web-first assertions, conditional waits with timeout, or waitForResponse().",
  },
  {
    id: "no-xpath-selector",
    regex: /(?:\blocator|(?<![\w$])\$\$?)\s*\(\s*['"`]\s*(?:xpath=|\/\/|\(\/\/)/,
    msg: "XPath selectors are banned; use getByRole/getByLabel/getByTestId in a Page Object.",
  },
  {
    id: "no-to-be-defined",
    regex: /\.toBeDefined\s*\(\s*\)/,
    msg: "Hollow toBeDefined() is banned; assert concrete values, status codes, or format patterns (e.g. UUID regex).",
  },
  {
    id: "no-bare-to-throw",
    regex: /\.toThrow\s*\(\s*\)/,
    msg: "Bare toThrow() is banned; specify an error class or message.",
  },
];

const TEST_FILE = /(\.(spec|test|pw)\.(ts|tsx|js|jsx)|\/(e2e|e2e-redmine)\/.*\.(ts|tsx|js|jsx))$/;

function checkContent(filePath, content) {
  if (!TEST_FILE.test(filePath.replace(/\\/g, "/"))) return [];
  const violations = [];
  for (const rule of FORBIDDEN) {
    if (rule.regex.test(content)) {
      violations.push(`[${rule.id}] ${filePath}: ${rule.msg}`);
    }
  }
  return violations;
}

const args = process.argv.slice(2);
let violations = [];

if (args.length > 0) {
  for (const file of args) {
    try {
      violations.push(...checkContent(file, readFileSync(file, "utf8")));
    } catch {
      // Ignore deleted or unreadable files
    }
  }
} else {
  const raw = readFileSync(0, "utf8").trim();
  if (raw) {
    const payload = JSON.parse(raw);
    const input = payload.tool_input ?? {};
    const filePath = input.file_path ?? input.path ?? "";
    const content = input.content ?? input.new_string ?? "";
    violations = checkContent(filePath, content);
  }
}

if (violations.length > 0) {
  console.error("Blocked by test guardrails:\n" + violations.join("\n"));
  process.exit(2);
}
