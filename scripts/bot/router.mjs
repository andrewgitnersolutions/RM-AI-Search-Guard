/**
 * Bot PR router: for each open bot PR (a fix agent PR or the staging sync PR into staging, or a
 * Claude fix PR the bridge imported into main), decide whether to merge it, flag it for the owner,
 * or wait. Runs on CI completion, commit-status changes, a 20-minute schedule and manual dispatch
 * (bot-router.yml), so an approval merges within 20 minutes. It doesn't run on review events:
 * those run a PR's own copy of the workflow, which must never get the App key.
 * There is no CodeRabbit step: CodeRabbit won't review a PR opened by a bot account that has no
 * CodeRabbit seat, and the owner's plan can't assign one (it refused both the bot's and the owner's
 * request, 2026-12-12). So a bot PR merges once ci-gate is green on its latest commit. The owner is
 * emailed when the fix agent opens the PR and can stop it with `needs-human` or by closing it. Sync
 * PRs merge quietly: ci-gate has checked they bring only what is already on main. Claude fix PRs
 * (D12) also need the owner's approving review on the exact HEAD commit: the Claude session acts on
 * GitHub as the owner but only in the private work repo, so a review here is a step it can't take.
 * Runs in: Node in GitHub Actions with the bot App token (merges by GITHUB_TOKEN wouldn't trigger
 * the release workflow). Network: GitHub API via gh only.
 * Must never: merge without a green ci-gate from GitHub Actions on HEAD; merge a Claude PR without
 * the owner's approval of HEAD; merge pipeline-test, parked, draft or needs-human PRs; use GitHub
 * auto-merge; act on comment text other than the bot's own markers.
 * Shared with: scripts/bot/github.mjs, scripts/bot/claude-bridge.mjs (claude/chrome-<n> branches
 * and the claude-fix label), sync-staging.yml (sync branch and label), test U-30.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gh, ghCli, repo } from "./github.mjs";

const CI_CHECK = "ci-gate";
const CI_TIMEOUT_HOURS = 6;
const DRAFT_TIMEOUT_HOURS = 2;
const PARKED_TIMEOUT_DAYS = 3;
const FLAG_MARK = "rm-needs-human";
const WOULD_MERGE_MARK = "rm-would-merge";
const AWAIT_MARK = "rm-await-approval";
export const SYNC_BRANCH = "sync/staging-from-main";
const CLAUDE_BRANCH = /^claude\/chrome-(\d{1,6})$/;

/**
 * Which kind of bot PR this is, if any. Pure, so U-30 can test it.
 * @param {object} p - PR from the list API.
 * @param {string} repoName - owner/name of this repository.
 * @param {string} [botLogin] - The App's login; when set, sync and Claude PRs must be its own.
 * @returns {"fix"|"sync"|"claude"|null} null for every PR the router must leave alone (fail closed).
 */
export function kindOf(p, repoName, botLogin) {
  if (p.head?.repo?.full_name !== repoName) return null;
  const labels = (p.labels ?? []).map((l) => l.name);
  if (p.base?.ref === "main") {
    // A Claude PR must be one the bridge opened: the bridge only imports branches the guard passed.
    return CLAUDE_BRANCH.test(p.head.ref) && labels.includes("claude-fix") && (!botLogin || p.user?.login === botLogin) ? "claude" : null;
  }
  if (p.base?.ref !== "staging") return null;
  if (/^bot\/fix-/.test(p.head.ref) && labels.includes("bot-fix")) return "fix";
  if (p.head.ref === SYNC_BRANCH && labels.includes("staging-sync") && (!botLogin || p.user?.login === botLogin)) return "sync";
  return null;
}

/**
 * Decide what to do with one PR. Pure, so U-30 can test every branch.
 * @param {{ draft: boolean, labels: string[], hoursSincePush: number, daysOpen: number,
 *   ci: "success"|"failure"|"pending"|"missing", needsApproval?: boolean, approved?: boolean }} s -
 *   PR state. needsApproval is set for Claude PRs; approved means the owner's latest deciding
 *   review approves HEAD's exact commit.
 * @returns {{ action: "wait"|"merge"|"would-merge"|"flag"|"await-approval", reason: string }}
 *   Anything short of a green ci-gate on HEAD (plus, for Claude PRs, the owner's approval of HEAD)
 *   is "wait", "await-approval" or "flag", never a merge (fail closed).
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
    return s.hoursSincePush >= CI_TIMEOUT_HOURS ? { action: "flag", reason: "ci-gate has not finished on HEAD" } : { action: "wait", reason: "ci-gate pending" };
  }
  if (s.needsApproval && s.approved !== true) return { action: "await-approval", reason: "ci-gate green on HEAD; waiting for the owner's approval of this commit" };
  const why = s.needsApproval ? "ci-gate green and owner-approved on HEAD" : "ci-gate green on HEAD";
  return has("pipeline-test") ? { action: "would-merge", reason: `pipeline test: ${why}` } : { action: "merge", reason: why };
}

/**
 * Whether the owner's latest deciding review approves exactly this commit. Comment-only and
 * dismissed reviews don't decide; a newer push needs a new approval.
 * @param {object[]} reviews - From the PR reviews API, oldest first.
 * @param {string} owner - NOTIFY_USER.
 * @param {string} sha - PR HEAD.
 * @returns {boolean}
 */
export function ownerApproved(reviews, owner, sha) {
  const deciding = (reviews ?? []).filter((r) => r.user?.login === owner && (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED"));
  const last = deciding.at(-1);
  return Boolean(owner && last && last.state === "APPROVED" && last.commit_id === sha);
}

/**
 * Collect the state decide() needs for one PR.
 * @param {object} p - PR from the list API.
 * @param {boolean} needsApproval - Claude PRs also need the owner's approval of HEAD.
 * @returns {{ sha: string, comments: object[], state: object }} State plus head sha and comments
 *   (read only for the bot's own markers).
 */
function stateFor(p, needsApproval) {
  const r = repo();
  const sha = p.head.sha;
  // Only GitHub Actions' own ci-gate run counts, so another app's check with the same name can't
  // stand in for it.
  const ciRun = (gh(`repos/${r}/commits/${sha}/check-runs?check_name=${CI_CHECK}&per_page=100`).check_runs ?? [])
    .filter((c) => c.app?.slug === "github-actions")
    .sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0] ?? null;
  const ci = !ciRun ? "missing" : ciRun.status !== "completed" ? "pending" : ciRun.conclusion === "success" ? "success" : "failure";
  const commits = gh(`repos/${r}/pulls/${p.number}/commits`, { paginate: true });
  const comments = gh(`repos/${r}/issues/${p.number}/comments`, { paginate: true });
  const now = Date.now();
  return {
    sha,
    comments,
    state: {
      draft: p.draft,
      labels: p.labels.map((l) => l.name),
      hoursSincePush: (now - Date.parse(commits.at(-1)?.commit?.committer?.date ?? p.updated_at)) / 3.6e6,
      daysOpen: (now - Date.parse(p.created_at)) / 8.64e7,
      ci,
      needsApproval,
      approved: needsApproval ? ownerApproved(gh(`repos/${r}/pulls/${p.number}/reviews?per_page=100`, { paginate: true }), process.env.NOTIFY_USER ?? "", sha) : undefined,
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
  // Markers only count in the bot's own comments, so nobody else can suppress a notice. BOT_LOGIN
  // comes from the App token step; without it, fall back to any author.
  const botLogin = process.env.BOT_LOGIN;
  const prs = [...gh(`repos/${r}/pulls?state=open&base=staging&per_page=100`), ...gh(`repos/${r}/pulls?state=open&base=main&per_page=100`)].filter((p) => kindOf(p, r, botLogin));
  const mine = (c) => !botLogin || c.user?.login === botLogin;
  const log = [];
  for (const p of prs) {
    const kind = kindOf(p, r, botLogin);
    const { sha, comments, state } = stateFor(p, kind === "claude");
    const d = decide(state);
    log.push({ pr: p.number, sha: sha.slice(0, 7), ...d });
    if (d.action === "merge" && kind === "claude") {
      // The "claude:" subject is what starts the release workflow on main (release.yml).
      const subject = `claude: ${String(p.title).replace(/^claude:\s*/i, "").slice(0, 80)} (#${p.number})`;
      ghCli(["pr", "merge", String(p.number), "--repo", r, "--squash", "--delete-branch", "--match-head-commit", sha, "--subject", subject]);
      notify(p.number, `merged into \`main\` (${d.reason}). The release workflow builds a candidate on \`staging\` next; it reaches the store only after the live check on your Mac passes.`);
      const alert = Number(CLAUDE_BRANCH.exec(p.head.ref)?.[1]);
      if (alert) {
        gh(`repos/${r}/issues/${alert}/comments`, { method: "POST", fields: { body: `Fixed by #${p.number} (merged into \`main\`; it ships after the live check).` } });
        gh(`repos/${r}/issues/${alert}`, { method: "PATCH", fields: { state: "closed" } });
      }
    } else if (d.action === "merge") {
      ghCli(["pr", "merge", String(p.number), "--repo", r, "--squash", "--delete-branch", "--match-head-commit", sha]);
      if (kind === "fix") notify(p.number, `merged into \`staging\` (${d.reason}). The release workflow builds, tests and publishes it next.`);
    } else if (d.action === "await-approval") {
      if (!comments.some((c) => mine(c) && (c.body ?? "").includes(`<!-- ${AWAIT_MARK}:${sha} -->`))) {
        notify(p.number, `ci-gate passed on \`${sha.slice(0, 7)}\`. Read the diff, then approve the PR (Review changes → Approve) to merge it. Nothing merges without your approval of this exact commit.`, `${AWAIT_MARK}:${sha}`);
      }
    } else if (d.action === "would-merge") {
      if (!comments.some((c) => mine(c) && (c.body ?? "").includes(`<!-- ${WOULD_MERGE_MARK}:${sha} -->`))) {
        notify(p.number, `pipeline test passed every gate on \`${sha.slice(0, 7)}\`. It would merge now; \`pipeline-test\` PRs never merge, so close it when you're done.`, `${WOULD_MERGE_MARK}:${sha}`);
      }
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
