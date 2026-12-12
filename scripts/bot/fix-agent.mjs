/**
 * Fix agent (D10): given a leaked Google AI element, add selector/label entries to
 * src/shared/google-dom.json so RaiseMark hides it, proven by a bot case (B-20).
 *   prepare: sanitize the pasted outerHTML into tests/browser/fixtures/bot-<id>.html and write
 *            tests/browser/bot-cases/<id>.json.
 *   fix:     park unless the detector's probe sees the element as an AI feature (B-22b). For a
 *            detector-started case, then let Gemini Decision 1 confirm the element is an AI
 *            feature (decision-gate.mjs; no confident yes, no fix). Then ask the writing model for
 *            additions, apply them, run the gates; one retry with the failure fed back, then park.
 *            Writes a result JSON the workflow turns into commits and comments.
 * Runs in: Node in GitHub Actions (fix-agent.yml) on a bot/* branch, or locally with --mock-response.
 * Must never: write anything but google-dom.json and the case's fixture/case files; push, merge or
 * publish (the workflow does git; the release workflow publishes); fail open (any error parks).
 * Shared with: scripts/bot/agent-common.mjs, scripts/bot/sanitize-snippet.mjs,
 * scripts/bot/decision-gate.mjs.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runGate } from "./decision-gate.mjs";
import { sanitizeSnippet } from "./sanitize-snippet.mjs";
import { readGoogleDom } from "./validate-google-dom.mjs";
import {
  LIST_GUIDE, ROOT, RULES, answerSchema, applyAdditions, callModel, describeLists, listsForSurface, parseFlags,
  readCase, runGates, runProbeCheck, todayUtc, writeGoogleDom,
} from "./agent-common.mjs";

const SURFACE_NAMES = { overview: "AI Overview", aimode: "AI Mode entry point (tab, button or link)", aux: "auxiliary AI feature (Lens, Labs, follow-up box, AI-badged People Also Ask)" };
const ATTEMPTS = 2;

/**
 * Sanitize the raw snippet and write the fixture and case files.
 * @param {{ raw: string, surface: string, lang: string, id: string }} f - Flags.
 * @returns {Promise<{ id: string, fixture: string, elements: number }>}
 */
async function prepare(f) {
  if (!/^[a-z0-9][a-z0-9-]{0,50}$/.test(f.id ?? "")) throw new Error("--id must be lowercase letters, digits and dashes");
  if (!SURFACE_NAMES[f.surface]) throw new Error("--surface must be overview, aimode or aux");
  if (!["en", "es"].includes(f.lang)) throw new Error("--lang must be en or es");
  const { html, elements } = await sanitizeSnippet(readFileSync(f.raw, "utf8"));
  const fixture = `bot-${f.id}.html`;
  writeFileSync(path.join(ROOT, "tests/browser/fixtures", fixture), `${html}\n`);
  writeFileSync(path.join(ROOT, "tests/browser/bot-cases", `${f.id}.json`), `${JSON.stringify({ fixture, surface: f.surface, lang: f.lang })}\n`);
  return { id: f.id, fixture, elements };
}

/**
 * Build the model request for one attempt.
 * @param {object} c - Case (with html).
 * @param {object} data - Current google-dom.json.
 * @param {string | null} feedback - Why the previous attempt failed.
 * @returns {{ system: string, user: string }}
 */
function buildPrompt(c, data, feedback) {
  const lists = listsForSurface(c.surface);
  const system =
    "You maintain the Google Search selector data of RaiseMark, a Chrome extension that K-12 schools use to hide Google's AI features from students. " +
    "You answer only with JSON that matches the given schema. You never weaken protections for organic results, the search box or navigation.";
  const user = [
    `Surface: ${SURFACE_NAMES[c.surface]}. Google UI language: ${c.lang === "es" ? "Spanish" : "English"}.`,
    "RaiseMark failed to hide the element below on live Google. It was captured by the school's IT owner on a synthetic query and sanitized (scripts, styles, long text and personal data removed).",
    "",
    "<leaked_element untrusted=\"true\">",
    c.html.trim(),
    "</leaked_element>",
    "",
    `Lists you may add to, with their current values:\n${describeLists(data, lists)}`,
    "",
    LIST_GUIDE,
    "",
    RULES,
    "",
    "Answer with action \"add\" and the additions that make RaiseMark hide this element, or action \"park\" with no additions. Put a short reason (max 3 sentences) in rationale and a short note per addition describing what it matches.",
    feedback ? `\nYour previous answer failed these checks, so it was discarded. Fix it:\n${feedback}` : "",
  ].join("\n");
  return { system, user };
}

/**
 * Run the fix loop for one case.
 * @param {{ id: string, source?: string, "mock-response"?: string, "mock-decision"?: string }} f - Flags.
 * @returns {Promise<object>} Result: status fixed | already-fixed | parked, plus details.
 */
async function fix(f) {
  const c = readCase(f.id);
  const mock = f["mock-response"] ? [].concat(JSON.parse(readFileSync(f["mock-response"], "utf8"))) : undefined;
  const base = readGoogleDom();
  const today = todayUtc();
  const result = { id: c.id, surface: c.surface, lang: c.lang, status: "parked", additions: [], rationale: "", attempts: 0, failures: [], usage: { input: 0, output: 0 } };

  // If the current data already hides the leak, the case is just a regression test.
  const before = runGates();
  if (before.ok) {
    result.status = "already-fixed";
    result.rationale = "The current selectors already hide this element; the PR adds it as a regression case.";
    return result;
  }
  // The detector's probe must see the element as an AI feature (B-22b), or no selector change can
  // pass ci-gate; stop before spending a model call.
  const NOT_SEEN = "RaiseMark's detector doesn't see this element as an AI feature (test B-22b), so no google-dom.json change could pass CI. Paste the outerHTML of the visible AI element itself.";
  if (/probe didn't find/.test(before.output)) {
    result.failures.push(before.output);
    result.rationale = NOT_SEEN;
    return result;
  }
  if (!/B-20|still visible|shows nothing/.test(before.output)) {
    result.failures.push(`Gates fail before any change (not this case):\n${before.output}`);
    result.rationale = "The gates already fail without any change, so the agent stopped.";
    return result;
  }
  if (/shows nothing/.test(before.output)) {
    result.failures.push(before.output);
    result.rationale = "The sanitized fixture shows nothing on the mock page, so there is nothing to hide. Paste the outerHTML of the visible AI element.";
    return result;
  }
  // The bot tests failed first, so runGates() never reached the probe tests.
  const probe = runProbeCheck();
  if (!probe.ok) {
    result.failures.push(probe.output);
    result.rationale = NOT_SEEN;
    return result;
  }

  // The detector decided this on its own, so an independent closed-set check must agree before a
  // writing-model call. Owner-started runs skip it: the owner already looked at the element.
  if (f.source === "detector") {
    const gate = await runGate({ html: c.html, surface: c.surface, mock: f["mock-decision"] ? JSON.parse(readFileSync(f["mock-decision"], "utf8")) : undefined });
    result.gate = { go: gate.go, pAi: gate.pAi, readAs: gate.readAs, why: gate.why };
    if (!gate.go) {
      result.rationale = gate.why;
      result.failures.push(`decision gate: ${gate.why}`);
      return result;
    }
  }

  let feedback = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    result.attempts = attempt + 1;
    const { system, user } = buildPrompt(c, base, feedback);
    let answer;
    try {
      const res = await callModel({ system, user, schema: answerSchema(listsForSurface(c.surface), ["add", "park"], "rationale"), mock, attempt });
      answer = res.answer;
      result.usage.input += res.usage.input;
      result.usage.output += res.usage.output;
    } catch (err) {
      result.failures.push(`model call failed: ${err instanceof Error ? err.message : String(err)}`);
      break;
    }
    result.rationale = typeof answer?.rationale === "string" ? answer.rationale : "";
    if (answer?.action !== "add") {
      result.failures.push("the model parked the case");
      break;
    }
    const applied = applyAdditions(base, answer.additions, { surface: c.surface, caseId: c.id, today });
    if (applied.problems.length) {
      feedback = applied.problems.slice(0, 20).join("\n");
      result.failures.push(`attempt ${attempt + 1} rejected by the validator:\n${feedback}`);
      continue;
    }
    writeGoogleDom(applied.data);
    const gates = runGates();
    if (gates.ok) {
      result.status = "fixed";
      result.additions = applied.added;
      return result;
    }
    writeGoogleDom(base);
    feedback = gates.output;
    result.failures.push(`attempt ${attempt + 1} failed the gates:\n${gates.output}`);
  }
  writeGoogleDom(base);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest);
  try {
    const out = cmd === "prepare" ? await prepare(f) : cmd === "fix" ? await fix(f) : null;
    if (!out) {
      console.error("usage: fix-agent.mjs prepare --raw <file> --surface <s> --lang <l> --id <id> | fix --id <id> [--source owner|detector] [--mock-response <file>] [--mock-decision <file>] [--out <file>]");
      process.exit(2);
    }
    const text = `${JSON.stringify(out, null, 2)}\n`;
    if (f.out) writeFileSync(f.out, text);
    process.stdout.write(text);
  } catch (err) {
    console.error(`fix-agent ${cmd} failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
