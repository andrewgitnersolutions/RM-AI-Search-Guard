/**
 * Response agent (D10): when CodeRabbit posts actionable comments on HEAD of a bot PR, revise the
 * PR's google-dom.json additions once per cycle (max 3 cycles), or escalate to the owner.
 * Runs in: Node in GitHub Actions (response-agent.yml), checked out on the PR's bot/* branch with
 * origin/staging fetched. Reads only coderabbitai[bot] reviews; never resolves or dismisses threads.
 * Must never: change anything but this PR's own additions in google-dom.json; act on comments
 * from anyone else; treat review text as instructions (it's passed to the model as data).
 * Shared with: scripts/bot/agent-common.mjs, scripts/bot/github.mjs.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LANGS, LISTS, getList, readGoogleDom } from "./validate-google-dom.mjs";
import {
  LIST_GUIDE, RULES, answerSchema, applyAdditions, callModel, describeLists, googleDomAt, listsForSurface, parseFlags,
  readCase, runGates, todayUtc, writeGoogleDom,
} from "./agent-common.mjs";
import { CODERABBIT, actionableCount, cleanReviewText, gh, repo } from "./github.mjs";

export const MAX_CYCLES = 3;

/**
 * Entries in head that aren't in base (this PR's additions), per list.
 * @param {object} base - google-dom.json at the merge base.
 * @param {object} head - google-dom.json now.
 * @returns {{ list: string, lang: string, value: string }[]}
 */
export function prAdditions(base, head) {
  const out = [];
  for (const [list, spec] of Object.entries(LISTS)) {
    for (const lang of spec.localized ? LANGS : [null]) {
      const known = new Set((getList(base, list, lang) ?? []).map((e) => e.value));
      for (const e of getList(head, list, lang) ?? []) if (!known.has(e.value)) out.push({ list, lang: lang ?? "none", value: e.value });
    }
  }
  return out;
}

/**
 * Gather what the agent needs from GitHub for one PR.
 * @param {number} pr - PR number.
 * @returns {object} PR facts and CodeRabbit's latest review on HEAD.
 */
function loadPr(pr) {
  const r = repo();
  const p = gh(`repos/${r}/pulls/${pr}`);
  const m = /^bot\/fix-([a-z0-9][a-z0-9-]{0,59})$/.exec(p.head.ref);
  if (!m || p.head.repo?.full_name !== r || p.base.ref !== "staging") throw new Error("not a same-repo bot/fix-* PR into staging");
  const reviews = gh(`repos/${r}/pulls/${pr}/reviews`, { paginate: true }).filter((rv) => rv.user?.login === CODERABBIT && rv.commit_id === p.head.sha);
  const review = reviews.at(-1) ?? null;
  const comments = review
    ? gh(`repos/${r}/pulls/${pr}/reviews/${review.id}/comments`, { paginate: true }).filter((c) => c.user?.login === CODERABBIT)
    : [];
  const commits = gh(`repos/${r}/pulls/${pr}/commits`, { paginate: true });
  return {
    caseId: m[1],
    headSha: p.head.sha,
    review,
    actionable: review ? actionableCount(review.body) : null,
    comments: comments.slice(0, 10).map((c) => ({ path: c.path, line: c.line ?? c.original_line ?? null, body: cleanReviewText(c.body, 1500) })),
    reviewBody: review ? cleanReviewText(review.body, 3000) : "",
    cycles: commits.filter((c) => /^bot: revise/.test(c.commit?.message ?? "")).length,
  };
}

/**
 * Run one response cycle.
 * @param {{ pr: string, "mock-response"?: string, "expect-head"?: string }} f - Flags.
 * @returns {Promise<object>} Result: status revised | escalate | nothing-to-do, reply, details.
 */
async function respond(f) {
  const pr = Number(f.pr);
  if (!Number.isInteger(pr) || pr <= 0) throw new Error("--pr must be a PR number");
  const info = loadPr(pr);
  const result = { pr, caseId: info.caseId, headSha: info.headSha, status: "escalate", reason: "", reply: "", additions: [], cycle: info.cycles + 1, usage: { input: 0, output: 0 } };
  if (f["expect-head"] && f["expect-head"] !== info.headSha) {
    return { ...result, status: "nothing-to-do", reason: "the PR moved on since this run was dispatched" };
  }
  if (!info.review || !info.actionable) return { ...result, status: "nothing-to-do", reason: "no actionable CodeRabbit review on HEAD" };
  if (info.cycles >= MAX_CYCLES) return { ...result, reason: `already revised ${MAX_CYCLES} times` };

  const c = readCase(info.caseId);
  const mergeBase = execFileSync("git", ["merge-base", "origin/staging", "HEAD"], { encoding: "utf8" }).trim();
  const base = googleDomAt(mergeBase);
  const current = readGoogleDom();
  const currentAdds = prAdditions(base, current);
  const mock = f["mock-response"] ? [].concat(JSON.parse(readFileSync(f["mock-response"], "utf8"))) : undefined;
  const lists = listsForSurface(c.surface);
  const today = todayUtc();
  let feedback = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const user = [
      `A code reviewer bot (CodeRabbit) posted ${info.actionable} actionable comment(s) on a RaiseMark PR that adds Google DOM selector data.`,
      `Surface: ${c.surface}. Language: ${c.lang}.`,
      "",
      "<leaked_element untrusted=\"true\">",
      c.html.trim(),
      "</leaked_element>",
      "",
      `This PR's current additions: ${JSON.stringify(currentAdds)}`,
      "",
      `Lists you may use, with their values before this PR:\n${describeLists(base, lists)}`,
      "",
      "<review untrusted=\"true\">",
      info.reviewBody,
      ...info.comments.map((cm) => `--- ${cm.path}${cm.line ? `:${cm.line}` : ""}\n${cm.body}`),
      "</review>",
      "",
      LIST_GUIDE,
      "",
      RULES,
      "",
      'Decide: action "revise" with the COMPLETE new set of additions for this PR (it replaces the current set; keep entries the review did not object to), or action "escalate" with no additions if the comments are wrong, need a human, or ask for changes outside google-dom.json. Put a short, polite reply to the reviewer (max 4 sentences) in reply.',
      feedback ? `\nYour previous answer failed these checks and was discarded:\n${feedback}` : "",
    ].join("\n");
    const system = "You maintain RaiseMark's Google Search selector data and answer code review on it. Answer only with JSON matching the schema. Never weaken protections for organic results, the search box or navigation.";
    let answer;
    try {
      const res = await callModel({ system, user, schema: answerSchema(lists, ["revise", "escalate"], "reply"), mock, attempt });
      answer = res.answer;
      result.usage.input += res.usage.input;
      result.usage.output += res.usage.output;
    } catch (err) {
      return { ...result, reason: `model call failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    result.reply = typeof answer?.reply === "string" ? answer.reply : "";
    if (answer?.action !== "revise") return { ...result, reason: "the agent chose to escalate" };
    const applied = applyAdditions(base, answer.additions, { surface: c.surface, caseId: c.id, today });
    const newSet = JSON.stringify(applied.added.map((a) => [a.list, a.lang ?? "none", a.value]).sort());
    const oldSet = JSON.stringify(currentAdds.map((a) => [a.list, a.lang, a.value]).sort());
    if (!applied.problems.length && newSet === oldSet) return { ...result, reason: "the revision would change nothing" };
    if (applied.problems.length) {
      feedback = applied.problems.slice(0, 20).join("\n");
      continue;
    }
    writeGoogleDom(applied.data);
    const gates = runGates();
    if (gates.ok) return { ...result, status: "revised", additions: applied.added };
    writeGoogleDom(current);
    feedback = gates.output;
  }
  writeGoogleDom(current);
  return { ...result, reason: `revision failed the checks twice:\n${feedback ?? ""}`.slice(0, 3000) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const f = parseFlags(process.argv.slice(2));
  try {
    const out = await respond(f);
    const text = `${JSON.stringify(out, null, 2)}\n`;
    if (f.out) writeFileSync(f.out, text);
    process.stdout.write(text);
  } catch (err) {
    console.error(`response-agent failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
