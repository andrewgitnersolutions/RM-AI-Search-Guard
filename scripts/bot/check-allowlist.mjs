/**
 * Bot change allowlist (D10): a bot PR may only append entries to src/shared/google-dom.json and
 * add new sanitized fixtures (tests/browser/fixtures/bot-*.html) and bot cases
 * (tests/browser/bot-cases/*.json). Everything that gates a bot (tests, scripts, workflows,
 * known-failures, static-guard.css, the rest of src/) is outside its reach.
 * Runs in: Node in CI (ci-gate on bot/* branches) and inside the fix/response agents. Reads git
 * through execFileSync only; no network.
 * Must never: accept a deletion, rename, mode change or edit of an existing entry.
 * Shared with: scripts/bot/validate-google-dom.mjs (shape + value rules), test U-27.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LISTS, LANGS, getList, validateGoogleDom } from "./validate-google-dom.mjs";

export const GOOGLE_DOM_REL = "src/shared/google-dom.json";
const FIXTURE_RE = /^tests\/browser\/fixtures\/bot-[a-z0-9][a-z0-9-]{0,59}\.html$/;
const CASE_RE = /^tests\/browser\/bot-cases\/[a-z0-9][a-z0-9-]{0,59}\.json$/;
const MAX_FIXTURE_BYTES = 20 * 1024;
const MAX_NEW_FILES = 6;
const SURFACES = ["overview", "aimode", "aux"];

/**
 * Check that head's google-dom.json only appends entries to base's lists.
 * @param {string} baseText - google-dom.json at the base commit.
 * @param {string} headText - google-dom.json at the head commit.
 * @param {{ today?: string }} [opts] - Passed to validateGoogleDom.
 * @returns {string[]} Problems; empty when head = base + appended, valid entries. Never throws.
 */
export function googleDomProblems(baseText, headText, opts = {}) {
  let base;
  let head;
  try {
    base = JSON.parse(baseText);
    head = JSON.parse(headText);
  } catch (err) {
    return [`google-dom.json does not parse: ${err instanceof Error ? err.message : String(err)}`];
  }
  const problems = validateGoogleDom(head, opts).map((p) => `head ${p}`);
  if (base.$comment !== head.$comment || base.schemaVersion !== head.schemaVersion) problems.push("google-dom.json $comment and schemaVersion must not change");
  for (const [list, spec] of Object.entries(LISTS)) {
    for (const lang of spec.localized ? LANGS : [null]) {
      const where = lang ? `${list}.${lang}` : list;
      const b = getList(base, list, lang) ?? [];
      const h = getList(head, list, lang);
      if (!Array.isArray(h)) continue;
      // Existing entries are frozen (value and note, same order); new ones may only be appended.
      if (h.length < b.length || JSON.stringify(h.slice(0, b.length)) !== JSON.stringify(b)) {
        problems.push(`${where}: existing entries were changed, removed or reordered (only appending is allowed)`);
      }
    }
  }
  return problems;
}

/**
 * Check a bot case file's shape. The runner (B-20) decides what to assert; a case only says
 * which fixture to load, in which language, for which surface.
 * @param {string} rel - Case path.
 * @param {string} text - File contents.
 * @param {(rel: string) => boolean} fixtureExists - Whether a fixture exists at head.
 * @returns {string[]} Problems.
 */
export function caseProblems(rel, text, fixtureExists) {
  let c;
  try {
    c = JSON.parse(text);
  } catch {
    return [`${rel} does not parse`];
  }
  const problems = [];
  if (!c || typeof c !== "object" || JSON.stringify(Object.keys(c)) !== '["fixture","surface","lang"]') {
    return [`${rel} must be exactly { "fixture", "surface", "lang" }`];
  }
  if (typeof c.fixture !== "string" || !FIXTURE_RE.test(`tests/browser/fixtures/${c.fixture}`)) problems.push(`${rel}: fixture must be a bot-*.html file name`);
  else if (!fixtureExists(`tests/browser/fixtures/${c.fixture}`)) problems.push(`${rel}: fixture ${c.fixture} does not exist`);
  if (!SURFACES.includes(c.surface)) problems.push(`${rel}: surface must be one of ${SURFACES.join(", ")}`);
  if (!LANGS.includes(c.lang)) problems.push(`${rel}: lang must be en or es`);
  return problems;
}

/**
 * Apply the allowlist to a list of changes.
 * @param {{ status: string, path: string, oldMode?: string, newMode?: string }[]} changes - From
 * `git diff --raw --no-renames` (status A/M/D/T...; modes as six-digit octal strings).
 * @param {{ readBase: (rel: string) => string, readHead: (rel: string) => string,
 *   headHas: (rel: string) => boolean, today?: string }} io - File access at base and head.
 * @returns {string[]} Problems; empty when every change is allowed. Never throws on bad input.
 */
export function checkChanges(changes, io) {
  const problems = [];
  if (changes.length === 0) problems.push("the PR changes nothing");
  let added = 0;
  for (const ch of changes) {
    const rel = ch.path;
    if (ch.newMode && ch.newMode !== "100644") problems.push(`${rel}: only regular non-executable files are allowed (mode ${ch.newMode})`);
    if (rel === GOOGLE_DOM_REL) {
      if (ch.status !== "M") {
        problems.push(`${rel}: may only be modified (status ${ch.status})`);
        continue;
      }
      try {
        problems.push(...googleDomProblems(io.readBase(rel), io.readHead(rel), { today: io.today }));
      } catch (err) {
        problems.push(`${rel}: ${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }
    if (FIXTURE_RE.test(rel) || CASE_RE.test(rel)) {
      if (ch.status !== "A") {
        problems.push(`${rel}: bot fixtures and cases may only be added, never changed or deleted (status ${ch.status})`);
        continue;
      }
      added += 1;
      let text;
      try {
        text = io.readHead(rel);
      } catch (err) {
        problems.push(`${rel}: unreadable (${err instanceof Error ? err.message : String(err)})`);
        continue;
      }
      if (FIXTURE_RE.test(rel)) {
        if (Buffer.byteLength(text, "utf8") > MAX_FIXTURE_BYTES) problems.push(`${rel}: larger than ${MAX_FIXTURE_BYTES} bytes`);
        if (/<script|<iframe|<object|<embed|<link|<meta|<base|\son[a-z]+\s*=|javascript:/i.test(text)) problems.push(`${rel}: contains markup the sanitizer removes (script, iframe, handlers...)`);
      } else {
        problems.push(...caseProblems(rel, text, io.headHas));
      }
      continue;
    }
    problems.push(`${rel}: outside the bot allowlist (only ${GOOGLE_DOM_REL}, tests/browser/fixtures/bot-*.html and tests/browser/bot-cases/*.json)`);
  }
  if (added > MAX_NEW_FILES) problems.push(`more than ${MAX_NEW_FILES} new fixture/case files in one PR`);
  return problems;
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
 * Run the allowlist against two git refs in the current repository.
 * @param {string} base - Base ref (merge base is used, like a PR diff).
 * @param {string} head - Head ref.
 * @returns {string[]} Problems.
 */
export function checkRefs(base, head) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const mergeBase = git("merge-base", base, head).trim();
  const changes = parseRawDiff(git("diff", "--raw", "--no-renames", "-z", mergeBase, head));
  const show = (ref, rel) => git("show", `${ref}:${rel}`);
  return checkChanges(changes, {
    readBase: (rel) => show(mergeBase, rel),
    readHead: (rel) => show(head, rel),
    headHas: (rel) => {
      try {
        git("cat-file", "-e", `${head}:${rel}`);
        return true;
      } catch {
        return false;
      }
    },
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base = "origin/staging", head = "HEAD"] = process.argv.slice(2);
  let problems;
  try {
    problems = checkRefs(base, head);
  } catch (err) {
    problems = [`git failed: ${err instanceof Error ? err.message : String(err)}`];
  }
  if (problems.length) {
    console.error(`Bot allowlist check failed (${base}...${head}):\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log(`Bot allowlist check passed (${base}...${head}).`);
}
