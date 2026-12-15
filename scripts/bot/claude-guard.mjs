/**
 * Claude change guard (D12): decides what a Claude fix session's branch may change before the
 * bridge copies it from the private work repo into this repository, and again in ci-gate on
 * claude/* PRs. A Claude session reads untrusted web pages, so this is a mechanical boundary in
 * front of the owner's review, not a judge of whether the fix is right.
 * - blocked: never imported (workflows, scripts, the manifest, policy schema, test gates, bot
 *   files, anything outside src/, dist/, tests/ and docs). ci-gate fails on these.
 * - escalate: imported, but labelled needs-human, so the router won't merge until the owner
 *   removes the label (AGENTS.md hard-rule areas: the safety guard, outbound network or dynamic
 *   code, redirect rules, privacy text, links to unknown hosts, deleted tests).
 * - notes: shown to the owner in the PR (edited tests, large diffs).
 * Pattern checks catch accidents and lazy attacks; a determined attacker can get past any
 * denylist, which is why every Claude change still needs the owner's approval on its exact commit.
 * Runs in: Node in GitHub Actions (claude-bridge.yml before import, ci-gate.yml on claude/*
 * branches). Reads git through execFileSync only; no network.
 * Must never: run code from the branch it checks, or pass a change it can't read (fail closed).
 * Shared with: scripts/bot/claude-bridge.mjs, test U-36.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_FILES = 40;
const MAX_FILE_BYTES = 200 * 1024;
const LARGE_DIFF_LINES = 400;

/** Paths a Claude branch may never touch: they gate, build, publish or describe the pipeline. */
const BLOCKED = [
  [/^\.github\//, "workflows and repository settings"],
  [/^scripts\//, "pipeline, release and build scripts"],
  [/^\.claude\//, "Claude's own playbook and agents"],
  [/^(AGENTS|CLAUDE)\.md$/, "agent instructions"],
  [/^(package(-lock)?\.json|tsconfig\.json|\.npmrc|\.nvmrc|\.gitignore|\.gitattributes|LICENSE)$/, "build and repository configuration"],
  [/^src\/manifest\.json$/, "the manifest (permissions, CSP, minimum Chrome version)"],
  [/^src\/schema\.json$/, "the managed policy schema"],
  [/^src\/shared\/google-dom\.json$/, "the bot's selector data (D10 lane)"],
  [/^src\/icons\//, "icons"],
  [/^tests\/(static|helpers)\//, "static checks and test helpers"],
  [/^tests\/(known-failures\.json|record-known-failures\.mjs|README\.md)$/, "test gate files"],
  [/^tests\/unit\/(pipeline|claude-pipeline)\.test\.mjs$/, "pipeline tests"],
  [/^tests\/browser\/(bot-cases\/|fixtures\/bot-|bot-template\.html$|bot\.test\.mjs$|detector\.test\.mjs$)/, "bot and detector tests"],
  [/^docs\/08-RELEASE-PIPELINE\.md$/, "the pipeline description"],
  [/^(archive|local-cws|build|baseline-dist|node_modules)\//, "reference, local or generated folders"],
];

/** Paths a Claude branch may change, once they pass the BLOCKED list. */
const ALLOWED = [/^src\//, /^dist\//, /^tests\/(unit|browser)\//, /^docs\/[\w.-]+\.md$/, /^README\.md$/, /^PRIVACY\.md$/];

/** Added-line patterns in src/ that always need the owner (AGENTS.md hard rules). */
export const SRC_PATTERNS = [
  [/\bfetch\s*\(|XMLHttpRequest|sendBeacon|\bWebSocket\b|\bEventSource\b|RTCPeerConnection|importScripts/, "outbound network call"],
  [/new\s+Image\b|\bImage\s*\(|\.(src|href|action|srcset|poster)\s*=(?!=)|setAttribute\(\s*["'`](src|href|action|srcset|poster|data|formaction)["'`]/, "sets a URL that can send a request"],
  [/\blocation\s*(\.href)?\s*=(?!=)|location\.(assign|replace)\s*\(|window\.open\s*\(|\.submit\s*\(/, "navigates the page"],
  [/url\s*\(|@import/, "CSS that loads a resource"],
  [/\beval\s*\(|new\s+Function\b|set(Timeout|Interval)\s*\(\s*["'`]|innerHTML|outerHTML\s*=|insertAdjacentHTML|document\.write|createContextualFragment/, "dynamic code or HTML injection"],
  [/atob\s*\(|btoa\s*\(|String\.fromCharCode|\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}/, "encoded or obfuscated strings"],
  [/document\.cookie|localStorage|sessionStorage|indexedDB|navigator\.(clipboard|geolocation|credentials)|chrome\.storage\.sync/, "reads or stores data outside the extension's local storage"],
  [/chrome\.(scripting|identity|cookies|history|tabs|downloads|management|webRequest|runtime\.connectNative|runtime\.sendNativeMessage)|onMessageExternal|postMessage/, "a browser API RaiseMark doesn't use"],
];

/** Hosts a Claude change may link to or name in src/ and docs without the owner's attention. */
const KNOWN_HOSTS = /^(([\w-]+\.)*google\.com|chromeenterprise\.google|([\w-]+\.)*chromium\.org|chromestatus\.com|developer\.chrome\.com|([\w-]+\.)*googleblog\.com|blog\.google|raisemarkai\.com|github\.com)$/i;
const URL_RE = /https?:\/\/([^\s/"'`)>\]]+)(\/[^\s"'`)>\]]*)?/g;

/**
 * Classify one path.
 * @param {string} rel - Repository-relative path.
 * @returns {{ kind: "blocked"|"allowed", reason?: string }} Anything not explicitly allowed is
 *   blocked (fail closed).
 */
export function classifyPath(rel) {
  if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.split("/").includes("..")) return { kind: "blocked", reason: "unreadable path" };
  for (const [re, reason] of BLOCKED) if (re.test(rel)) return { kind: "blocked", reason };
  return ALLOWED.some((re) => re.test(rel)) ? { kind: "allowed" } : { kind: "blocked", reason: "outside src/, dist/, tests/unit, tests/browser and docs" };
}

/**
 * Find a named function or object property block and return its text, so a change to it shows.
 * @param {string} text - Source file.
 * @param {RegExp} start - Matches the declaration up to (not including) its opening brace.
 * @returns {string|null} The block from the declaration to its matching brace, or null if absent.
 */
export function extractBlock(text, start) {
  const m = start.exec(text);
  if (!m) return null;
  const open = text.indexOf("{", m.index + m[0].length);
  if (open < 0) return null;
  let depth = 0;
  let quote = "";
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = "";
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "/" && text[i + 1] === "/") i = text.indexOf("\n", i) < 0 ? text.length : text.indexOf("\n", i);
    else if (c === "/" && text[i + 1] === "*") i = text.indexOf("*/", i + 2) < 0 ? text.length : text.indexOf("*/", i + 2) + 1;
    else if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return text.slice(m.index, i + 1);
  }
  return null;
}

/** Strip comments and whitespace so a comment-only edit to the guard doesn't count as a change. */
function codeOnly(s) {
  return String(s ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").replace(/\s+/g, "");
}

/** The Organic Results Safety Guard (AGENTS.md: never weaken it), by file. */
export const SAFETY_REGIONS = {
  "src/content/dom-engine.ts": [/export function isUnsafeToHide\s*\(/, /export function createSafetyGuardCache\s*\(/],
  "src/shared/selectors.ts": [/\bsafetyGuard\s*:/],
};

/**
 * Check one src/ file pair for changes to the safety guard.
 * @param {string} rel - Path.
 * @param {string|null} before - Base text (null when added).
 * @param {string|null} after - Head text (null when deleted).
 * @returns {string[]} Escalations.
 */
export function safetyProblems(rel, before, after) {
  const out = [];
  for (const re of SAFETY_REGIONS[rel] ?? []) {
    const a = before === null ? null : extractBlock(before, new RegExp(re.source));
    const b = after === null ? null : extractBlock(after, new RegExp(re.source));
    if (codeOnly(a) !== codeOnly(b)) out.push(`${rel}: changes the Organic Results Safety Guard (${re.source.replace(/\\s\*|\\\(|\\b/g, "")})`);
  }
  return out;
}

/** Count isUnsafeToHide( calls, so removing one at a call site shows even outside the function. */
export function guardCalls(text) {
  return (String(text ?? "").match(/\bisUnsafeToHide\s*\(/g) ?? []).length;
}

/**
 * Hosts in added lines that aren't on the known list.
 * @param {string[]} lines - Added lines.
 * @returns {string[]} Unknown hosts, deduplicated.
 */
export function unknownHosts(lines) {
  const hosts = new Set();
  for (const l of lines) for (const m of l.matchAll(URL_RE)) if (!KNOWN_HOSTS.test(m[1].replace(/:\d+$/, ""))) hosts.add(m[1]);
  return [...hosts];
}

/**
 * Apply the guard to a list of changes.
 * @param {{ status: string, path: string, newMode?: string }[]} changes - From git diff --raw.
 * @param {{ readBase: (rel: string) => string|null, readHead: (rel: string) => string|null,
 *   added: (rel: string) => string[], removedCount: (rel: string) => number }} io - File access.
 * @returns {{ blocked: string[], escalate: string[], notes: string[] }} Never throws: a read
 *   error blocks the change (fail closed).
 */
export function checkClaudeChanges(changes, io) {
  const blocked = [];
  const escalate = [];
  const notes = [];
  if (!changes.length) blocked.push("the branch changes nothing");
  if (changes.length > MAX_FILES) blocked.push(`${changes.length} files changed (at most ${MAX_FILES})`);
  let srcGuardBefore = 0;
  let srcGuardAfter = 0;
  let changedLines = 0;
  for (const ch of changes) {
    const rel = ch.path;
    const c = classifyPath(rel);
    if (c.kind === "blocked") {
      blocked.push(`${rel}: ${c.reason}`);
      continue;
    }
    if (ch.status !== "D" && ch.newMode && ch.newMode !== "100644") {
      blocked.push(`${rel}: only regular non-executable files (mode ${ch.newMode})`);
      continue;
    }
    let before;
    let after;
    let added;
    try {
      before = ch.status === "A" ? null : io.readBase(rel);
      after = ch.status === "D" ? null : io.readHead(rel);
      added = ch.status === "D" ? [] : io.added(rel);
      changedLines += added.length + io.removedCount(rel);
    } catch (err) {
      blocked.push(`${rel}: unreadable (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }
    if (after !== null && (Buffer.byteLength(after, "utf8") > MAX_FILE_BYTES || after.includes("\0")) && !rel.startsWith("dist/")) {
      blocked.push(`${rel}: binary or larger than ${MAX_FILE_BYTES} bytes`);
      continue;
    }
    if (rel.startsWith("src/")) {
      srcGuardBefore += guardCalls(before);
      srcGuardAfter += guardCalls(after);
      escalate.push(...safetyProblems(rel, before, after));
      if (rel === "src/background/dnr-rules.ts") escalate.push(`${rel}: changes where students' searches are redirected`);
      for (const [re, what] of SRC_PATTERNS) {
        const hit = added.find((l) => re.test(l));
        if (hit) escalate.push(`${rel}: ${what}: \`${hit.trim().slice(0, 120).replace(/`/g, "'")}\``);
      }
    }
    if (rel.startsWith("src/") || rel.startsWith("docs/") || rel === "README.md" || rel === "PRIVACY.md") {
      const hosts = unknownHosts(added);
      if (hosts.length) escalate.push(`${rel}: links to hosts not on the known list: ${hosts.slice(0, 5).join(", ")}`);
    }
    if (rel === "PRIVACY.md") escalate.push(`${rel}: changes the privacy policy`);
    if (rel.startsWith("tests/") && ch.status === "D") escalate.push(`${rel}: deletes a test file`);
    else if (rel.startsWith("tests/") && ch.status !== "A") notes.push(`${rel}: edits an existing test; check that it still tests what it did`);
  }
  if (srcGuardAfter < srcGuardBefore) escalate.push(`src/: ${srcGuardBefore - srcGuardAfter} fewer isUnsafeToHide() calls`);
  if (changedLines > LARGE_DIFF_LINES) notes.push(`${changedLines} changed lines; a Chrome-side fix is usually much smaller`);
  return { blocked, escalate: [...new Set(escalate)], notes };
}

/**
 * Parse `git diff --raw --no-renames -z` output.
 * @param {string} raw - NUL-separated raw diff.
 * @returns {{ status: string, path: string, oldMode: string, newMode: string }[]}
 */
export function parseRawDiff(raw) {
  const parts = raw.split("\0").filter((p) => p.length > 0);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i].replace(/^:/, "").split(" ");
    out.push({ oldMode: meta[0], newMode: meta[1], status: meta[4]?.[0] ?? "?", path: parts[i + 1] });
  }
  return out;
}

/**
 * Run the guard between two commits in a repository.
 * @param {string} base - Base commit or ref; its merge base with head is used, like a PR diff.
 * @param {string} head - Head commit or ref.
 * @param {string} [cwd] - Repository.
 * @returns {{ blocked: string[], escalate: string[], notes: string[] }}
 */
export function checkClaudeRefs(base, head, cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const mergeBase = git("merge-base", base, head).trim();
  const changes = parseRawDiff(git("diff", "--raw", "--no-renames", "-z", mergeBase, head));
  const show = (ref, rel) => git("show", `${ref}:${rel}`);
  const lines = (rel, sign) =>
    git("diff", "-U0", "--no-renames", "--no-color", mergeBase, head, "--", rel)
      .split("\n")
      .filter((l) => l.startsWith(sign) && !l.startsWith(`${sign}${sign}${sign}`))
      .map((l) => l.slice(1));
  return checkClaudeChanges(changes, {
    readBase: (rel) => show(mergeBase, rel),
    readHead: (rel) => show(head, rel),
    added: (rel) => lines(rel, "+"),
    removedCount: (rel) => lines(rel, "-").length,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base = "origin/main", head = "HEAD"] = process.argv.slice(2);
  let r;
  try {
    r = checkClaudeRefs(base, head);
  } catch (err) {
    r = { blocked: [`git failed: ${err instanceof Error ? err.message : String(err)}`], escalate: [], notes: [] };
  }
  for (const e of r.escalate) console.log(`::warning::needs the owner: ${e}`);
  for (const n of r.notes) console.log(`note: ${n}`);
  if (r.blocked.length) {
    console.error(`Claude change guard: blocked (${base}...${head}):\n- ${r.blocked.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`Claude change guard passed (${base}...${head}); ${r.escalate.length} item(s) need the owner.`);
}
