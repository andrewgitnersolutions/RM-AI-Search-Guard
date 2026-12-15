/**
 * Release candidates (D13): the release workflow pushes a "release: vX" commit to staging and
 * marks it with a pending raisemark/staging-live-check status that points at its run (whose
 * release-zip artifact is the candidate). The owner's Mac opens that zip in a test window, asks
 * the owner Pass / Fail / Later, and posts success, failure or error. Two commands use that state:
 * - verify (release-promote.yml): may this commit go to main and the store? Only staging's
 *   head, only after a success posted by the owner's account (the Mac's token) that names the
 *   very release run it would ship, only from a finished, green release run, and only if main can
 *   fast-forward to it.
 * - watch (bot-router.yml): emails the owner, through a needs-human issue, the moment a check
 *   fails or is inconclusive, or when nobody has answered 24 hours after the check was requested;
 *   a "/retry" from the owner (or relayed by the Claude bridge) requests the check again.
 * Runs in: Node in GitHub Actions with the bot App token. Network: GitHub API via gh only.
 * Must never: treat a status from anyone but the owner as a pass, ship a run other than the one
 * the owner passed, promote anything but staging's head, or reopen an issue the owner closed
 * (one issue per blocked request).
 * Shared with: scripts/live-check/run.mjs (status context, and candidateRun, so the Mac tests the
 * same run this ships), scripts/bot/claude-bridge.mjs
 * (the "Live check " title prefix and rm-retry markers), test U-38.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gh, repo } from "../bot/github.mjs";

export const CONTEXT = "raisemark/staging-live-check";
/** A person answers the check, so the reminder waits a day from the request (not from re-asks). */
export const WAIT_MINUTES = 24 * 60;
const RELEASE_RE = /^release: v(\d+\.\d+\.\d+(?:\.\d+)?)$/;
const RUN_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)$/;

/** The version a release commit's subject names, or null. */
export function releaseVersion(message) {
  return RELEASE_RE.exec(String(message ?? "").split("\n")[0])?.[1] ?? null;
}

/**
 * The newest status for a context (the API lists newest first; sort anyway).
 * @param {object[]} statuses - From repos/:r/commits/:sha/statuses.
 * @param {string} [context]
 * @returns {object|null}
 */
export function latestStatus(statuses, context = CONTEXT) {
  return [...(statuses ?? [])].filter((s) => s.context === context).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || b.id - a.id)[0] ?? null;
}

/**
 * The run id a status's link points at, if it's a run of this repository.
 * @param {string|undefined} url
 * @param {string} repoName
 * @returns {number|null}
 */
export function runIdOf(url, repoName) {
  const m = RUN_RE.exec(url ?? "");
  return m && m[1] === repoName ? Number(m[2]) : null;
}

/**
 * The release run a candidate came from: the newest pending status the bot posted carries it.
 * The owner's Mac and the promote step both use this, so they always mean the same run.
 * @param {object[]} statuses
 * @param {string} botLogin
 * @param {string} repoName
 * @returns {number|null} Run id; null (fail closed) if the bot posted none.
 */
export function candidateRun(statuses, botLogin, repoName) {
  const s = [...(statuses ?? [])]
    .filter((x) => x.context === CONTEXT && x.state === "pending" && x.creator?.login === botLogin)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  return runIdOf(s?.target_url, repoName);
}

/**
 * Whether a candidate may be promoted. Pure, so U-38 can test every refusal.
 * @param {{ sha: string, stagingHead: string, message: string, manifestVersion: string,
 *   statuses: object[], owner: string, botLogin: string, repoName: string, run: object|null,
 *   ciGreen: boolean, mainIsAncestor: boolean, tagExists: boolean, skipLiveCheck: boolean }} c
 * @returns {{ ok: boolean, problems: string[], version: string|null, runId: number|null }}
 */
export function verifyCandidate(c) {
  const problems = [];
  const version = releaseVersion(c.message);
  const runId = candidateRun(c.statuses, c.botLogin, c.repoName);
  if (c.sha !== c.stagingHead) problems.push("not staging's head (a newer candidate replaced it)");
  if (!version) problems.push("not a release commit");
  else if (c.manifestVersion !== version) problems.push(`manifest says ${c.manifestVersion}, commit says ${version}`);
  if (!c.skipLiveCheck) {
    const last = latestStatus(c.statuses);
    if (last?.state !== "success") problems.push(`the live check hasn't passed (latest: ${last?.state ?? "none"})`);
    else if (last.creator?.login !== c.owner) problems.push("the passing live check wasn't posted by the owner's account");
    // The Mac links its Pass to the run it downloaded; shipping any other run's zip would ship
    // something the owner never looked at.
    else if (!runId || runIdOf(last.target_url, c.repoName) !== runId) problems.push("the owner's pass names a different release run (or none) than the one this would ship");
  }
  if (!runId) problems.push("no release run linked to this candidate");
  else if (!c.run || c.run.path !== ".github/workflows/release.yml" || c.run.status !== "completed" || c.run.conclusion !== "success") problems.push("its release run isn't a finished, green release.yml run");
  if (!c.ciGreen) problems.push("ci-gate isn't green on it");
  if (!c.mainIsAncestor) problems.push("main can't fast-forward to it");
  if (c.tagExists) problems.push(`tag v${version} already exists`);
  return { ok: problems.length === 0, problems, version, runId };
}

/**
 * What the watcher should do about staging's head. Pure, so U-38 can test it.
 * @param {{ version: string|null, onMain: boolean, latest: object|null, requestedAtMs: number,
 *   nowMs: number, openIssue: object|null }} s - requestedAtMs: when the bot last asked for the
 *   check (the Mac's hourly re-asks don't restart the clock); openIssue: an open "Live check …:
 *   vX" issue, if any.
 * @returns {{ action: "none"|"open", title?: string, why?: string }}
 */
export function watchDecision(s) {
  if (!s.version || s.onMain || !s.latest || s.openIssue) return { action: "none" };
  const v = `v${s.version}`;
  const desc = String(s.latest.description ?? "").replace(/[^\p{L}\p{N} .,:;()'%/-]/gu, " ").slice(0, 140);
  if (s.latest.state === "failure") return { action: "open", title: `Live check failed: ${v}`, why: `the live check on your Mac failed: ${desc || "no details"}` };
  if (s.latest.state === "error") return { action: "open", title: `Live check inconclusive: ${v}`, why: `the live check couldn't run: ${desc || "no details"}` };
  if (s.latest.state === "pending" && Number.isFinite(s.requestedAtMs) && s.nowMs - s.requestedAtMs >= WAIT_MINUTES * 60_000) {
    return { action: "open", title: `Live check waiting: ${v}`, why: `nobody has answered the live check on your Mac in the ${WAIT_MINUTES / 60} hours since it was requested. Wake the Mac and answer the Pass / Fail dialog (it asks again every hour), or check that the live-check job is installed (docs/08 §11)` };
  }
  return { action: "none" };
}

/**
 * Whether a comment asks for a retry: the owner's "/retry", or the bridge's relay of one.
 * @param {object} c - Comment.
 * @param {string} owner
 * @param {string} botLogin
 * @returns {boolean}
 */
export function isRetryRequest(c, owner, botLogin) {
  const body = String(c?.body ?? "");
  return (c?.user?.login === owner && /^\s*\/retry\b/i.test(body)) || (c?.user?.login === botLogin && /<!-- rm-retry:\d+ -->/.test(body));
}

/**
 * Commit facts for a sha, from the API.
 * @param {string} r - Repository.
 * @param {string} sha
 * @returns {{ message: string, manifestVersion: string, statuses: object[] }}
 */
function facts(r, sha) {
  const commit = gh(`repos/${r}/commits/${sha}`);
  let manifestVersion = "";
  try {
    const f = gh(`repos/${r}/contents/src/manifest.json?ref=${sha}`);
    manifestVersion = JSON.parse(Buffer.from(f.content, "base64").toString("utf8")).version ?? "";
  } catch {
    manifestVersion = "";
  }
  return { message: commit?.commit?.message ?? "", manifestVersion, statuses: gh(`repos/${r}/commits/${sha}/statuses?per_page=100`, { paginate: true }) ?? [] };
}

/**
 * verify command: print JSON { ok, problems, version, runId, prs } for release-promote.yml.
 * @param {{ sha: string, owner: string, botLogin: string, skipLiveCheck: boolean }} o
 * @returns {object}
 */
export function verifyCommand(o) {
  const r = repo();
  const stagingHead = gh(`repos/${r}/branches/staging`)?.commit?.sha ?? "";
  const sha = o.sha || stagingHead;
  const f = facts(r, sha);
  const runId = candidateRun(f.statuses, o.botLogin, r);
  let run = null;
  try {
    run = runId ? gh(`repos/${r}/actions/runs/${runId}`) : null;
  } catch {
    run = null;
  }
  const ci = (gh(`repos/${r}/commits/${sha}/check-runs?check_name=ci-gate&per_page=100`)?.check_runs ?? []).filter((x) => x.app?.slug === "github-actions").sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
  const cmp = gh(`repos/${r}/compare/main...${sha}`);
  const version = releaseVersion(f.message);
  let tagExists = false;
  try {
    tagExists = Boolean(version && gh(`repos/${r}/git/ref/tags/v${version}`));
  } catch {
    tagExists = false;
  }
  const v = verifyCandidate({
    sha,
    stagingHead,
    message: f.message,
    manifestVersion: f.manifestVersion,
    statuses: f.statuses,
    owner: o.owner,
    botLogin: o.botLogin,
    repoName: r,
    run,
    ciGreen: ci?.status === "completed" && ci?.conclusion === "success",
    mainIsAncestor: cmp?.status === "ahead" || cmp?.status === "identical",
    tagExists,
    skipLiveCheck: o.skipLiveCheck,
  });
  return { ...v, sha };
}

/**
 * watch command: open a needs-human issue when the live check is stuck or failed, and turn
 * retry requests into a fresh pending status.
 * @param {{ owner: string, botLogin: string, nowMs: number }} o
 * @returns {string[]} Log lines.
 */
export function watchCommand(o) {
  const r = repo();
  const log = [];
  const sha = gh(`repos/${r}/branches/staging`)?.commit?.sha ?? "";
  const f = facts(r, sha);
  const version = releaseVersion(f.message);
  if (!version) return ["staging's head isn't a release candidate"];
  const cmp = gh(`repos/${r}/compare/${sha}...main`);
  const onMain = cmp?.status === "ahead" || cmp?.status === "identical";
  const open = (gh(`repos/${r}/issues?state=open&labels=needs-human&creator=${encodeURIComponent(o.botLogin)}&per_page=100`) ?? []).filter((i) => !i.pull_request && i.title.startsWith("Live check ") && i.title.endsWith(`: v${version}`));
  const latest = latestStatus(f.statuses);
  for (const issue of open) {
    if (onMain || latest?.state === "success") {
      gh(`repos/${r}/issues/${issue.number}`, { method: "PATCH", fields: { state: "closed" } });
      log.push(`closed #${issue.number}: v${version} passed`);
      continue;
    }
    const retry = (gh(`repos/${r}/issues/${issue.number}/comments?per_page=100`, { paginate: true }) ?? []).find((c) => isRetryRequest(c, o.owner, o.botLogin));
    if (!retry) continue;
    const pending = [...f.statuses].find((s) => s.context === CONTEXT && s.state === "pending" && s.creator?.login === o.botLogin);
    // Carry the run link over: promotion finds the candidate's zip through it.
    const fields = { state: "pending", context: CONTEXT, description: `v${version}: retry requested; waiting for the owner's Mac` };
    if (pending?.target_url) fields.target_url = pending.target_url;
    gh(`repos/${r}/statuses/${sha}`, { method: "POST", fields });
    gh(`repos/${r}/issues/${issue.number}/comments`, { method: "POST", fields: { body: "Retry queued. Your Mac opens the test window and the Pass / Fail dialog at its next poll (every 10 minutes while it's awake). If nobody answers within a day, a new issue opens." } });
    gh(`repos/${r}/issues/${issue.number}`, { method: "PATCH", fields: { state: "closed" } });
    log.push(`retry requested on #${issue.number}`);
    return log;
  }
  const request = [...f.statuses].filter((s) => s.context === CONTEXT && s.state === "pending" && s.creator?.login === o.botLogin).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
  const d = watchDecision({ version, onMain, latest, requestedAtMs: Date.parse(request?.created_at ?? ""), nowMs: o.nowMs, openIssue: open[0] ?? null });
  if (d.action === "open") {
    const mention = /^[A-Za-z0-9-]{1,39}$/.test(o.owner) ? `@${o.owner} ` : "";
    gh(`repos/${r}/issues`, {
      method: "POST",
      fields: {
        title: d.title,
        body: `${mention}release candidate v${version} (\`${sha.slice(0, 7)}\` on \`staging\`) is held: ${d.why}. Nothing reaches \`main\` or the Chrome Web Store until a live check passes.\n\n- To try again, comment \`/retry\` here, or reply "retry" in the Claude chat about this notice.\n- In an emergency, run **release-promote** with \`skip_live_check\` (owner only).`,
        "labels[]": "needs-human",
      },
    });
    log.push(`opened "${d.title}"`);
  }
  return log;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd] = process.argv.slice(2);
  const owner = process.env.NOTIFY_USER ?? "";
  const botLogin = process.env.BOT_LOGIN ?? "";
  try {
    if (!/^[A-Za-z0-9-]{1,39}$/.test(owner) || !botLogin) throw new Error("NOTIFY_USER and BOT_LOGIN must be set");
    if (cmd === "verify") {
      const sha = process.env.CANDIDATE_SHA ?? "";
      if (sha && !/^[0-9a-f]{40}$/.test(sha)) throw new Error("CANDIDATE_SHA must be a full commit sha");
      console.log(JSON.stringify(verifyCommand({ sha, owner, botLogin, skipLiveCheck: process.env.SKIP_LIVE_CHECK === "true" })));
    } else if (cmd === "watch") {
      for (const line of watchCommand({ owner, botLogin, nowMs: Date.now() })) console.log(line);
    } else {
      throw new Error("usage: candidate.mjs verify|watch");
    }
  } catch (err) {
    console.error(`candidate ${cmd ?? ""} failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
