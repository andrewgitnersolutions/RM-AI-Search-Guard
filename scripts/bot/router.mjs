/**
 * Bot PR router: for each open bot-fix PR into staging, decide whether to merge it, start the
 * response agent, flag it for the owner, or wait. Runs on CI completion, CodeRabbit reviews, a
 * 20-minute schedule and manual dispatch (bot-router.yml).
 * Runs in: Node in GitHub Actions with the bot App token (merges by GITHUB_TOKEN wouldn't trigger
 * the release workflow). Network: GitHub API via gh only.
 * Must never: merge without a green ci-gate on HEAD and a clean CodeRabbit result on HEAD; merge
 * pipeline-test, parked, draft or needs-human PRs; use GitHub auto-merge; read non-CodeRabbit comments.
 * Shared with: scripts/bot/github.mjs, scripts/bot/response-agent.mjs (MAX_CYCLES), test U-30.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODERABBIT, actionableCount, gh, ghCli, repo } from "./github.mjs";

export const MAX_CYCLES = 3;
const CI_CHECK = "ci-gate";
const CODERABBIT_CHECK = "CodeRabbit";
// CodeRabbit marks its check done slightly before its review lands; wait this long before treating
// "check done, no review" as "nothing to report".
const REVIEW_SETTLE_MINUTES = 5;
const REVIEW_TIMEOUT_HOURS = 6;
const DRAFT_TIMEOUT_HOURS = 2;
const PARKED_TIMEOUT_DAYS = 3;
const DISPATCH_MARK = "rm-response-dispatched";
const FLAG_MARK = "rm-needs-human";

/**
 * Decide what to do with one PR. Pure, so U-30 can test every branch.
 * @param {{ draft: boolean, labels: string[], hoursSincePush: number, daysOpen: number,
 *   ci: "success"|"failure"|"pending"|"missing", crCheck: { conclusion: string|null, minutesAgo: number }|null,
 *   crActionableOnHead: number|null, cycles: number, dispatchedForHead: boolean }} s - PR state.
 * @returns {{ action: "wait"|"merge"|"would-merge"|"respond"|"flag", reason: string }}
 */
export function decide(s) {
  const has = (l) => s.labels.includes(l);
  if (has("needs-human")) return { action: "wait", reason: "waiting for the owner" };
  if (has("parked-upstream-change")) {
    return s.daysOpen >= PARKED_TIMEOUT_DAYS ? { action: "flag", reason: `parked for ${PARKED_TIMEOUT_DAYS}+ days` } : { action: "wait", reason: "parked" };
  }
  if (s.draft) {
    return s.hoursSincePush >= DRAFT_TIMEOUT_HOURS ? { action: "flag", reason: "the fix agent never marked the PR ready" } : { action: "wait", reason: "draft" };
  }
  if (s.ci === "failure") return { action: "flag", reason: "ci-gate failed on HEAD" };
  if (s.ci !== "success") {
    return s.hoursSincePush >= REVIEW_TIMEOUT_HOURS ? { action: "flag", reason: "ci-gate has not finished on HEAD" } : { action: "wait", reason: "ci-gate pending" };
  }
  if (s.crActionableOnHead !== null && s.crActionableOnHead > 0) {
    if (s.cycles >= MAX_CYCLES) return { action: "flag", reason: `CodeRabbit still has comments after ${MAX_CYCLES} revisions` };
    if (s.dispatchedForHead) return { action: "wait", reason: "response agent already started for HEAD" };
    return { action: "respond", reason: `CodeRabbit posted ${s.crActionableOnHead} actionable comment(s) on HEAD` };
  }
  const clean =
    s.crActionableOnHead === 0 ||
    (s.crActionableOnHead === null && s.crCheck?.conclusion === "success" && s.crCheck.minutesAgo >= REVIEW_SETTLE_MINUTES);
  if (clean) return has("pipeline-test") ? { action: "would-merge", reason: "pipeline test: all gates passed" } : { action: "merge", reason: "ci-gate green and CodeRabbit clean on HEAD" };
  if (s.hoursSincePush >= REVIEW_TIMEOUT_HOURS) return { action: "flag", reason: `CodeRabbit has not reviewed HEAD within ${REVIEW_TIMEOUT_HOURS} hours` };
  return { action: "wait", reason: "waiting for CodeRabbit" };
}

/**
 * Collect the state decide() needs for one PR.
 * @param {object} p - PR from the list API.
 * @returns {object} State plus head sha and comment bodies.
 */
function stateFor(p) {
  const r = repo();
  const sha = p.head.sha;
  const runs = gh(`repos/${r}/commits/${sha}/check-runs?per_page=100`).check_runs ?? [];
  const latest = (name) => runs.filter((c) => c.name === name).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0] ?? null;
  const ciRun = latest(CI_CHECK);
  const crRun = runs.filter((c) => c.name === CODERABBIT_CHECK && c.app?.slug === "coderabbitai").sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0] ?? null;
  const ci = !ciRun ? "missing" : ciRun.status !== "completed" ? "pending" : ciRun.conclusion === "success" ? "success" : "failure";
  const reviews = gh(`repos/${r}/pulls/${p.number}/reviews`, { paginate: true }).filter((rv) => rv.user?.login === CODERABBIT && rv.commit_id === sha);
  const counts = reviews.map((rv) => actionableCount(rv.body)).filter((n) => n !== null);
  const commits = gh(`repos/${r}/pulls/${p.number}/commits`, { paginate: true });
  const headCommit = commits.at(-1);
  const comments = gh(`repos/${r}/issues/${p.number}/comments`, { paginate: true });
  const now = Date.now();
  return {
    sha,
    comments,
    state: {
      draft: p.draft,
      labels: p.labels.map((l) => l.name),
      hoursSincePush: (now - Date.parse(headCommit?.commit?.committer?.date ?? p.updated_at)) / 3.6e6,
      daysOpen: (now - Date.parse(p.created_at)) / 8.64e7,
      ci,
      crCheck: crRun && crRun.status === "completed" ? { conclusion: crRun.conclusion, minutesAgo: (now - Date.parse(crRun.completed_at)) / 6e4 } : null,
      crActionableOnHead: counts.length ? counts.at(-1) : null,
      cycles: commits.filter((c) => /^bot: revise/.test(c.commit?.message ?? "")).length,
      dispatchedForHead: comments.some((c) => (c.body ?? "").includes(`<!-- ${DISPATCH_MARK}:${sha} -->`)),
    },
  };
}

/**
 * Comment on a PR, mentioning the owner so GitHub emails them.
 * @param {number} pr - PR number.
 * @param {string} text - Markdown.
 * @param {string} [marker] - Hidden marker for de-duplication.
 */
function notify(pr, text, marker = "") {
  const owner = process.env.NOTIFY_USER;
  const mention = owner && /^[A-Za-z0-9-]{1,39}$/.test(owner) ? `@${owner} ` : "";
  ghCli(["pr", "comment", String(pr), "--repo", repo(), "--body", `${mention}${text}${marker ? `\n\n<!-- ${marker} -->` : ""}`]);
}

/**
 * Route every open bot PR once.
 * @returns {object[]} What was decided per PR (printed to the job log).
 */
export function routeAll() {
  const r = repo();
  const prs = gh(`repos/${r}/pulls?state=open&base=staging&per_page=100`).filter(
    (p) => /^bot\/fix-/.test(p.head.ref) && p.head.repo?.full_name === r && p.labels.some((l) => l.name === "bot-fix"),
  );
  const log = [];
  for (const p of prs) {
    const { sha, comments, state } = stateFor(p);
    const d = decide(state);
    log.push({ pr: p.number, sha: sha.slice(0, 7), ...d });
    if (d.action === "merge") {
      ghCli(["pr", "merge", String(p.number), "--repo", r, "--squash", "--delete-branch", "--match-head-commit", sha]);
      notify(p.number, `merged into \`staging\` (${d.reason}). The release workflow builds, tests and publishes it next.`);
    } else if (d.action === "would-merge") {
      if (!comments.some((c) => (c.body ?? "").includes(`<!-- rm-would-merge:${sha} -->`))) {
        notify(p.number, `pipeline test passed every gate on \`${sha.slice(0, 7)}\`. It would merge now; \`pipeline-test\` PRs never merge, so close it when you're done.`, `rm-would-merge:${sha}`);
      }
    } else if (d.action === "respond") {
      // Dispatched with GITHUB_TOKEN (workflow_dispatch is the one event it may trigger), so the
      // bot App needs no Actions write permission.
      ghCli(["workflow", "run", "response-agent.yml", "--repo", r, "--ref", process.env.ROUTER_REF || "main", "-f", `pr=${p.number}`, "-f", `head_sha=${sha}`], process.env.DISPATCH_TOKEN);
      notify(p.number, `the response agent started (cycle ${state.cycles + 1} of ${MAX_CYCLES}) to answer CodeRabbit on \`${sha.slice(0, 7)}\`.`, `${DISPATCH_MARK}:${sha}`);
    } else if (d.action === "flag") {
      ghCli(["pr", "edit", String(p.number), "--repo", r, "--add-label", "needs-human"]);
      notify(p.number, `this bot PR needs you: ${d.reason}. Nothing will merge until you remove the \`needs-human\` label or close the PR.`, FLAG_MARK);
    }
  }
  return log;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(routeAll(), null, 2));
  } catch (err) {
    console.error(`router failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
