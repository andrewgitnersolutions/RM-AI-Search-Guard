/**
 * Deterministic rules for src/shared/google-dom.json, the only src/ file the fix and response
 * agents may change (D10). Every entry, old or new, must pass before a bot change can merge.
 * Runs in: Node (CI gate, fix/response agents, test U-26). No network.
 * Must never: be loosened by a bot PR (scripts/ is outside the bot allowlist), or accept
 * selectors that could hide core search UI. Chromium-side checks (parse + not over-broad) are B-19.
 * Shared with: scripts/bot/fix-agent.mjs, scripts/bot/response-agent.mjs, scripts/bot/check-allowlist.mjs.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const GOOGLE_DOM_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "shared", "google-dom.json");

/** List kinds: what a list holds decides which value rules apply. */
const SEL = "selector";
const LABEL = "label";
const MARKER = "marker";

/**
 * Fixed shape of google-dom.json: group -> list -> kind, and whether the list is split by language.
 * Bots can add entries but never new groups, lists or languages (D5: English and Spanish only).
 */
export const LISTS = {
  "aiOverviews.directSelectors": { kind: SEL, localized: false },
  "aiOverviews.localizedDirectSelectors": { kind: SEL, localized: true },
  "aiOverviews.headingTexts": { kind: LABEL, localized: true },
  "aiOverviews.tier2": { kind: SEL, localized: false },
  "aiModeUi.exactTexts": { kind: LABEL, localized: true },
  "aiModeUi.tier2": { kind: SEL, localized: false },
  "auxiliaryAi.directSelectors": { kind: SEL, localized: false },
  "auxiliaryAi.localizedDirectSelectors": { kind: SEL, localized: true },
  "auxiliaryAi.aiAttributionMarkers": { kind: MARKER, localized: true },
  "auxiliaryAi.tier2": { kind: SEL, localized: false },
};

/** Which surface (fix-agent input) may touch which lists. */
export const SURFACE_GROUP = { overview: "aiOverviews", aimode: "aiModeUi", aux: "auxiliaryAi" };

export const LANGS = ["en", "es"];
const MAX_ENTRIES_PER_LIST = 40;
const MAX_SELECTOR_LENGTH = 200;

// Pseudo-classes Chrome 134 supports that can't reach outside the matched element's own subtree
// the way :root/:scope/:host can. Anything else (including every ::pseudo-element) is refused.
const ALLOWED_PSEUDO = new Set([
  "not", "is", "where", "has",
  "nth-child", "nth-last-child", "nth-of-type", "nth-last-of-type",
  "first-child", "last-child", "only-child", "first-of-type", "last-of-type", "only-of-type", "empty",
]);

// Mirrors SELECTORS.safetyGuard in shared/selectors.ts plus the search input: a bot selector may
// mention these only inside :not(...). Kept here (not imported) so this file stays plain Node.
// Structural patterns (ids, tags) run with quoted values emptied, so label text like
// [aria-label="sign-up form"] can't trip them; attribute patterns run on the selector as written.
const PROTECTED_STRUCTURAL = [
  /#main(?![\w-])/, /#cnt(?![\w-])/, /#rcnt(?![\w-])/, /#center_col(?![\w-])/, /#search/, /#rso(?![\w-])/,
  /#botstuff(?![\w-])/, /#top_nav(?![\w-])/,
  /(^|[\s>+~(])(html|body|head|main|h3|textarea|input|form)(?=$|[\s>+~.#[:)])/,
];
const PROTECTED_ATTRIBUTES = [/\[\s*role\s*[~|^$*]?=\s*["']?\s*search/, /\[\s*name(?![\w-])/];

// Google labels that are not AI features. A label rule matching one of these would hide core UI
// (the All / Images / News tabs, search buttons), so they're refused even though they'd pass the
// "mentions AI" check in a contrived phrase.
const DENIED_LABELS = new Set([
  "all", "images", "videos", "news", "shopping", "maps", "books", "flights", "finance", "web", "more", "tools",
  "search", "google search", "sign in", "settings", "feedback",
  "todo", "imágenes", "vídeos", "videos", "noticias", "compras", "libros", "vuelos", "finanzas", "más", "herramientas",
  "buscar", "buscar con google", "iniciar sesión", "configuración", "comentarios",
]);

const FRAGILE_RE = /^google-dom, last verified (\d{4}-\d{2}-\d{2}|NONE)(, see tests [A-Z0-9\-/]+)?: (.{3,220})$/;

/**
 * Remove the arguments of every :not(...) so protected-landmark checks only look at what the
 * selector can match. Nested functional pseudo-classes inside :not() are refused separately,
 * so the first ")" closes it.
 * @param {string} sel - Selector already checked for balanced quotes and parentheses.
 * @returns {string} Selector with :not() arguments emptied. Pure.
 */
function withoutNotArguments(sel) {
  return sel.replace(/:not\([^()]*\)/gi, ":not()");
}

/**
 * Remove quoted strings so structural checks don't trip on characters inside attribute values.
 * @param {string} sel - Selector.
 * @returns {{ text: string, error: string | null }} Selector with each quoted string replaced by "".
 */
function stripQuoted(sel) {
  let out = "";
  let quote = null;
  for (const ch of sel) {
    if (quote) {
      if (ch === quote) {
        quote = null;
        out += '""';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    out += ch;
  }
  return { text: out, error: quote ? "unbalanced quotes" : null };
}

/**
 * Check one CSS selector from google-dom.json.
 * @param {string} sel - Selector.
 * @returns {string[]} Problems; empty when the selector is acceptable. Pure; never throws.
 * Fails closed: anything the rules can't positively accept is refused.
 */
export function selectorProblems(sel) {
  if (typeof sel !== "string") return ["selector must be a string"];
  const problems = [];
  if (sel.length === 0 || sel.length > MAX_SELECTOR_LENGTH) problems.push(`selector must be 1-${MAX_SELECTOR_LENGTH} characters`);
  if (sel !== sel.trim()) problems.push("selector has leading or trailing whitespace");
  // Escapes, comments, at-rules, blocks and markup could hide what a selector really matches.
  if (/[\\{};@<\u0000-\u001f\u007f]|\/\*/.test(sel)) problems.push("selector contains a forbidden character (\\ { } ; @ < control, or a comment)");
  const { text, error } = stripQuoted(sel);
  if (error) return [...problems, error];
  let depth = 0;
  let bracket = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "[") bracket += 1;
    if (ch === "]") bracket -= 1;
    if (depth < 0 || bracket < 0 || bracket > 1) {
      problems.push("unbalanced parentheses or brackets");
      break;
    }
    // A comma would add a second, unchecked selector to the joined querySelectorAll list.
    if (ch === ",") problems.push("selector contains a comma; add separate entries instead");
    // "*" is only allowed as part of the *= attribute operator.
    if (ch === "*" && !(bracket === 1 && text[i + 1] === "=")) problems.push("universal selector * is not allowed");
  }
  if (depth !== 0 || bracket !== 0) problems.push("unbalanced parentheses or brackets");
  if (/::/.test(text)) problems.push("pseudo-elements are not allowed");
  const outsideBrackets = text.replace(/\[[^\]]*\]/g, "[]");
  for (const m of outsideBrackets.matchAll(/:([a-zA-Z-]+)/g)) {
    if (!ALLOWED_PSEUDO.has(m[1].toLowerCase())) problems.push(`pseudo-class :${m[1]} is not allowed`);
  }
  for (const m of outsideBrackets.matchAll(/:not\(([^)]*)/gi)) {
    if (m[1].includes("(")) problems.push(":not() may not contain another functional pseudo-class");
  }
  const positive = withoutNotArguments(text).toLowerCase();
  const positiveAsWritten = withoutNotArguments(sel).toLowerCase();
  for (const re of PROTECTED_STRUCTURAL) {
    if (re.test(positive)) problems.push(`selector targets a protected landmark or core UI element (${re.source})`);
  }
  for (const re of PROTECTED_ATTRIBUTES) {
    if (re.test(positiveAsWritten)) problems.push(`selector targets a protected landmark or core UI element (${re.source})`);
  }
  // Needs a Google-specific hook (id, class or attribute) outside :not(): no bare tags or tag chains.
  if (!/[#.[]/.test(positive.replace(/:not\(\)/g, ""))) problems.push("selector needs an id, class or attribute outside :not() (no bare tags)");
  return [...new Set(problems)];
}

/**
 * Check one lowercase label (heading text, AI Mode text or attribution marker).
 * @param {string} label - Label.
 * @param {"label"|"marker"} kind - Markers need at least 6 characters.
 * @param {"en"|"es"} lang - Language list the label is in.
 * @returns {string[]} Problems; empty when acceptable. Pure; never throws.
 */
export function labelProblems(label, kind, lang) {
  if (typeof label !== "string") return ["label must be a string"];
  const problems = [];
  const min = kind === MARKER ? 6 : 3;
  if (label.length < min || label.length > 60) problems.push(`label must be ${min}-60 characters`);
  if (label !== label.toLowerCase()) problems.push("label must be lowercase");
  if (label !== label.trim() || /\s{2,}|[\t\n\r]/.test(label)) problems.push("label must be trimmed with single spaces");
  if (/[<>"\\@\u0000-\u001f\u007f]/.test(label)) problems.push("label contains a forbidden character");
  if (DENIED_LABELS.has(label)) problems.push("label is core Google UI, not an AI feature");
  // Every AI label Google ships says "AI" (en) or "IA" (es); requiring it keeps a bot from
  // hiding unrelated buttons and tabs by exact text.
  const aiWord = lang === "es" ? /(^|[^\p{L}\p{N}])(ia|ai)([^\p{L}\p{N}]|$)/u : /(^|[^\p{L}\p{N}])ai([^\p{L}\p{N}]|$)/u;
  if (!aiWord.test(label)) problems.push(`label must contain the word ${lang === "es" ? '"ia"' : '"ai"'}`);
  return problems;
}

/**
 * Check a fragile provenance note.
 * @param {string} note - Note text.
 * @param {string} today - YYYY-MM-DD used to refuse future dates.
 * @returns {string[]} Problems. Pure.
 */
export function fragileProblems(note, today) {
  if (typeof note !== "string") return ["fragile note must be a string"];
  const m = FRAGILE_RE.exec(note);
  if (!m) return ['fragile note must look like "google-dom, last verified YYYY-MM-DD: <what it matches>"'];
  if (m[1] !== "NONE") {
    const d = new Date(`${m[1]}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[1]) return ["fragile note has an invalid date"];
    // One day of slack for time zones between the runner and the person who verified it.
    const limit = new Date(`${today}T00:00:00Z`);
    limit.setUTCDate(limit.getUTCDate() + 1);
    if (d > limit) return ["fragile note date is in the future"];
  }
  if (/[\n\r<@]/.test(note)) return ["fragile note contains a forbidden character"];
  return [];
}

/**
 * Read the entry array at a list path (and language) from parsed google-dom.json.
 * @param {object} data - Parsed JSON.
 * @param {string} list - Key of LISTS.
 * @param {"en"|"es"|null} lang - Language for localized lists.
 * @returns {unknown} The array, or undefined when missing.
 */
export function getList(data, list, lang) {
  const [group, key] = list.split(".");
  const node = data?.[group]?.[key];
  return LISTS[list]?.localized ? node?.[lang] : node;
}

/**
 * Validate the whole parsed google-dom.json.
 * @param {object} data - Parsed JSON.
 * @param {{ today?: string }} [opts] - today: YYYY-MM-DD (defaults to the current UTC date).
 * @returns {string[]} Problems, each prefixed with its location; empty when valid. Never throws.
 */
export function validateGoogleDom(data, opts = {}) {
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const problems = [];
  if (!data || typeof data !== "object" || Array.isArray(data)) return ["google-dom.json must be a JSON object"];
  const expectedTop = ["$comment", "schemaVersion", "aiOverviews", "aiModeUi", "auxiliaryAi"];
  const top = Object.keys(data);
  if (JSON.stringify(top) !== JSON.stringify(expectedTop)) problems.push(`top-level keys must be exactly ${expectedTop.join(", ")} in that order`);
  if (data.schemaVersion !== 1) problems.push("schemaVersion must be 1");
  const expectedKeys = {};
  for (const list of Object.keys(LISTS)) {
    const [group, key] = list.split(".");
    (expectedKeys[group] ??= []).push(key);
  }
  for (const [group, keys] of Object.entries(expectedKeys)) {
    const actual = data[group] && typeof data[group] === "object" ? Object.keys(data[group]) : [];
    if (JSON.stringify(actual) !== JSON.stringify(keys)) problems.push(`${group} must have exactly ${keys.join(", ")} in that order`);
  }
  for (const [list, spec] of Object.entries(LISTS)) {
    const [group, key] = list.split(".");
    if (spec.localized) {
      const node = data[group]?.[key];
      const langs = node && typeof node === "object" && !Array.isArray(node) ? Object.keys(node) : [];
      if (JSON.stringify(langs) !== JSON.stringify(LANGS)) problems.push(`${list} must have exactly en, es`);
    }
    for (const lang of spec.localized ? LANGS : [null]) {
      const where = lang ? `${list}.${lang}` : list;
      const entries = getList(data, list, lang);
      if (!Array.isArray(entries)) {
        problems.push(`${where} must be an array`);
        continue;
      }
      if (entries.length > MAX_ENTRIES_PER_LIST) problems.push(`${where} has more than ${MAX_ENTRIES_PER_LIST} entries`);
      const seen = new Set();
      entries.forEach((entry, i) => {
        const at = `${where}[${i}]`;
        if (!entry || typeof entry !== "object" || Array.isArray(entry) || JSON.stringify(Object.keys(entry)) !== '["value","fragile"]') {
          problems.push(`${at} must be { "value", "fragile" } with no other keys`);
          return;
        }
        if (seen.has(entry.value)) problems.push(`${at} duplicates an earlier entry`);
        seen.add(entry.value);
        const valueProblems = spec.kind === SEL ? selectorProblems(entry.value) : labelProblems(entry.value, spec.kind, lang ?? "en");
        for (const p of valueProblems) problems.push(`${at} ${JSON.stringify(entry.value)}: ${p}`);
        for (const p of fragileProblems(entry.fragile, today)) problems.push(`${at}: ${p}`);
      });
    }
  }
  return problems;
}

/**
 * Every selector in google-dom.json with its location, for the Chromium checks (B-19).
 * @param {object} data - Parsed JSON.
 * @returns {{ where: string, value: string }[]} Selectors in file order.
 */
export function allSelectors(data) {
  const out = [];
  for (const [list, spec] of Object.entries(LISTS)) {
    if (spec.kind !== SEL) continue;
    for (const lang of spec.localized ? LANGS : [null]) {
      for (const entry of getList(data, list, lang) ?? []) out.push({ where: lang ? `${list}.${lang}` : list, value: entry.value });
    }
  }
  return out;
}

/**
 * Read and parse google-dom.json from disk.
 * @param {string} [file] - Path; defaults to src/shared/google-dom.json.
 * @returns {object} Parsed data. Throws on unreadable or invalid JSON.
 */
export function readGoogleDom(file = GOOGLE_DOM_PATH) {
  return JSON.parse(readFileSync(file, "utf8"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ? path.resolve(process.argv[2]) : GOOGLE_DOM_PATH;
  let problems;
  try {
    problems = validateGoogleDom(readGoogleDom(file));
  } catch (err) {
    problems = [`cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`];
  }
  if (problems.length) {
    console.error(`google-dom.json is invalid:\n- ${problems.join("\n- ")}`);
    process.exit(1);
  }
  console.log("google-dom.json is valid.");
}
