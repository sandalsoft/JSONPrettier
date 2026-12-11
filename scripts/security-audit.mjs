#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = process.cwd();
const EXT_DIR = path.join(ROOT, "extension");
const violations = [];

function fail(file, message) {
  violations.push(`${file}: ${message}`);
}

// 1. Audit manifest.json
const manifestPath = path.join(EXT_DIR, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

if (manifest.manifest_version !== 3) {
  fail("extension/manifest.json", `Expected manifest_version 3, got ${manifest.manifest_version}`);
}

const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
if (perms.length !== 1 || perms[0] !== "storage") {
  fail("extension/manifest.json", `Unexpected permissions: ${JSON.stringify(perms)} (expected ["storage"])`);
}

if (manifest.background !== undefined) {
  fail("extension/manifest.json", "Unexpected background service worker declared");
}

if (manifest.externally_connectable !== undefined) {
  fail("extension/manifest.json", "Unexpected externally_connectable declared");
}

if (manifest.host_permissions !== undefined) {
  fail("extension/manifest.json", "Unexpected host_permissions declared");
}

// 2. Scan JS and CSS for forbidden sinks, network calls, and external URLs
const FORBIDDEN_PATTERNS = [
  { name: "innerHTML", regex: /\binnerHTML\b/ },
  { name: "outerHTML", regex: /\bouterHTML\b/ },
  { name: "insertAdjacentHTML", regex: /\binsertAdjacentHTML\b/ },
  { name: "document.write", regex: /\bdocument\.write\b/ },
  { name: "eval()", regex: /\beval\s*\(/ },
  { name: "new Function", regex: /\bnew\s+Function\b/ },
  { name: "fetch()", regex: /\bfetch\s*\(/ },
  { name: "XMLHttpRequest", regex: /\bXMLHttpRequest\b/ },
  { name: "WebSocket", regex: /\bWebSocket\b/ },
  { name: "EventSource", regex: /\bEventSource\b/ },
  { name: "sendBeacon", regex: /\bsendBeacon\b/ },
  { name: "external URL", regex: /https?:\/\//i },
];

for (const relFile of ["content.js", "content.css", "manifest.json"]) {
  const fullPath = path.join(EXT_DIR, relFile);
  const content = fs.readFileSync(fullPath, "utf8");
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(content)) {
      fail(`extension/${relFile}`, `Matched forbidden pattern "${rule.name}"`);
    }
  }
}

// 3. Verify every CSS selector in content.css is scoped under html.jp-active, #json-prettier-*, or .jp-*
const cssText = fs.readFileSync(path.join(EXT_DIR, "content.css"), "utf8");
const strippedCss = cssText
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/@media[^{]*\{/g, "");

const selectorRegex = /([^{}]+)\{/g;
let match;
while ((match = selectorRegex.exec(strippedCss)) !== null) {
  const selectorGroup = match[1].trim();
  if (!selectorGroup || selectorGroup.startsWith("@")) {
    continue;
  }
  const selectors = selectorGroup.split(",").map((s) => s.trim()).filter(Boolean);
  for (const sel of selectors) {
    const isScoped =
      sel.startsWith("html.jp-active") ||
      sel.startsWith("#json-prettier-") ||
      sel.startsWith(".jp-");
    if (!isScoped) {
      fail("extension/content.css", `Unscoped CSS selector detected: "${sel}"`);
    }
  }
}

if (violations.length > 0) {
  console.error("Security audit FAILED with violations:");
  for (const v of violations) {
    console.error("  -", v);
  }
  process.exit(1);
}

console.log("Security audit PASSED:");
console.log("  - Manifest V3 with minimal permissions: [\"storage\"]");
console.log("  - Zero unsafe DOM sinks, dynamic code execution, network APIs, or external URLs");
console.log("  - All CSS selectors strictly scoped to html.jp-active / #json-prettier-* / .jp-*");
