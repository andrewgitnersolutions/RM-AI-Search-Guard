/**
 * Bot PR router: for each open bot-fix PR into staging, decide whether to merge it, ask CodeRabbit
 * to review it, start the response agent, flag it for the owner, or wait. Runs on CI completion,
 * CodeRabbit reviews, a 20-minute schedule and manual dispatch (bot-router.yml).
 * CodeRabbit doesn't review this repository on its own (open-source repositories under 10 stars
 * need a request, and the free allowance is about one review an hour), so once ci-gate is green on
 * HEAD the router posts `@coderabbitai review` as the bot, and asks again an hour later while no
 * review of HEAD has finished.
 * Runs in: Node in GitHub Actions with the bot App token (merges by GITHUB_TOKEN wouldn't trigger
 * the release workflow). Network: GitHub API via gh only.
 * Must never: merge without a green ci-gate on HEAD and a finished, clean CodeRabbit review of HEAD
 * (a skipped or rate-limited CodeRabbit check is never a pass); merge pipeline-test, parked, draft or
 * needs-human PRs; use GitHub auto-merge; read any comment text but CodeRabbit's and its own markers.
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
const REVIEW_REQUEST_MARK = "rm-cr-review-requested";
// The title CodeRabbit gives its check once it has finished a review (seen 2026-12-11). Skipped and
// rate-limited runs get other titles, and a rate-limited run can still conclude "success", so only
// this title counts. If CodeRabbit renames it, PRs flag after REVIEW_TIMEOUT_HOURS (fail closed).
const CR_FINISHED_TITLE = "Finished";
// CodeRabbit's allowance here is about one review an hour (rolling), so a request that was skipped
// or rate limited is repeated after a little over an hour; REVIEW_TIMEOUT_HOURS caps the total.
const REVIEW_RETRY_MINUTES = 65;
const MAX_REVIEW_REQUESTS = 6;

/**
 * Decide what to do with one PR. Pure, so U-30 can test every branch.
 * @param {{ draft: boolean, labels: string[], hoursSincePush: number, daysOpen: number,
 *   ci: "success"|"failure"|"pending"|"missing",
 *   crCheck: { conclusion: string|null, title: string, minutesAgo: number }|null, crRunning: boolean,
 *   crActionableOnHead: number|null, cycles: number, dispatchedForHead: boolean,
 *   reviewRequests: { count: number, minutesSinceLast: number|null } }} s - PR state.
 * @returns {{ action: "wait"|"merge"|"would-merge"|"respond"|"request-review"|"flag", reason: string }}
 *   Anything short of a finished, clean review of HEAD is "wait", "request-review" or "flag",
 *   never a merge (fail closed).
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
  const finished = s.crCheck?.conclusion === "success" && s.crCheck.title === CR_FINISHED_TITLE;
  const clean = s.crActionableOnHead === 0 || (s.crActionableOnHead === null && finished && s.crCheck.minutesAgo >= REVIEW_SETTLE_MINUTES);
  if (clean) return has("pipeline-test") ? { action: "would-merge", reason: "pipeline test: all gates passed" } : { action: "merge", reason: "ci-gate green and CodeRabbit finished a clean review of HEAD" };
  const req = s.reviewRequests ?? { count: 0, minutesSinceLast: null };
  if (s.hoursSincePush >= REVIEW_TIMEOUT_HOURS) {
    return { action: "flag", reason: `CodeRabbit has not finished a review of HEAD within ${REVIEW_TIMEOUT_HOURS} hours (asked ${req.count} time${req.count === 1 ? "" : "s"})` };
  }
  if (finished || s.crRunning) return { action: "wait", reason: "waiting for CodeRabbit" };
  if (req.count === 0) return { action: "request-review", reason: "asking CodeRabbit to review HEAD" };
  if (req.count < MAX_REVIEW_REQUESTS && req.minutesSinceLast !== null && req.minutesSinceLast >= REVIEW_RETRY_MINUTES) {
    return { action: "request-review", reason: `no finished CodeRabbit review of HEAD ${REVIEW_RETRY_MINUTES} minutes after asking; asking again` };
  }
  return { action: "wait", reason: "waiting for CodeRabbit" };
}

/**
 * The comment that asks CodeRabbit to review HEAD.
 * @param {string} sha - HEAD commit.
 * @returns {string} Markdown: CodeRabbit only obeys a command alone on its line; the hidden marker
 *   lets later runs count requests for this HEAD. No owner mention, so it sends no email.
 */
export function reviewRequestBody(sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("bad head sha");
  return `@coderabbitai review\n\n<!-- ${REVIEW_REQUEST_MARK}:${sha} -->`;
}

/**
 * Count the bot's own review requests for HEAD.
 * @param {object[]} comments - PR issue comments.
 * @param {(c: object) => boolean} mine - True for comments the bot posted.
 * @param {string} sha - HEAD commit.
 * @param {number} now - Epoch ms.
 * @returns {{ count: number, minutesSinceLast: number|null }}
 */
export function reviewRequestsFor(comments, mine, sha, now) {
  const marker = `<!-- ${REVIEW_REQUEST_MARK}:${sha} -->`;
  const times = comments.filter((c) => mine(c) && (c.body ?? "").includes(marker)).map((c) => Date.parse(c.created_at)).filter((t) => !Number.isNaN(t));
  return { count: times.length, minutesSinceLast: times.length ? (now - Math.max(...times)) / 6e4 : null };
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
  // Markers only count in the bot's own comments, so nobody else can suppress a review request or a
  // response dispatch. BOT_LOGIN comes from the App token step; without it, fall back to any author.
  const botLogin = process.env.BOT_LOGIN;
  const mine = (c) => !botLogin || c.user?.login === botLogin;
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
      crCheck: crRun && crRun.status === "completed" ? { conclusion: crRun.conclusion, title: String(crRun.output?.title ?? ""), minutesAgo: (now - Date.parse(crRun.completed_at)) / 6e4 } : null,
      crRunning: Boolean(crRun && crRun.status !== "completed"),
      crActionableOnHead: counts.length ? counts.at(-1) : null,
      cycles: commits.filter((c) => /^bot: revise/.test(c.commit?.message ?? "")).length,
      dispatchedForHead: comments.some((c) => mine(c) && (c.body ?? "").includes(`<!-- ${DISPATCH_MARK}:${sha} -->`)),
      reviewRequests: reviewRequestsFor(comments, mine, sha, now),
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
    } else if (d.action === "request-review") {
      ghCli(["pr", "comment", String(p.number), "--repo", r, "--body", reviewRequestBody(sha)]);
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
