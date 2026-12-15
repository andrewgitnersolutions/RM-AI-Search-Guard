/**
 * Claude bridge (D12): the only link between this repository and the private work repo where
 * Claude fix sessions run. Claude sessions act on GitHub as the owner through the Claude GitHub
 * App, which is installed on the work repo only, so a session can never push, label, approve or
 * merge here. This script, running as the RaiseMark Bot App from main, does those steps instead:
 * 1. Mirrors new bot-opened alert issues ("Chrome change may affect RaiseMark: …" and
 *    "Live check …: vX") into the work repo, where the Claude routine starts on them.
 * 2. Imports each work branch claude/chrome-<issue> that passes scripts/bot/claude-guard.mjs as
 *    one bot-authored commit on main's history and opens or updates a PR to main. The owner
 *    approves that PR with a review on its exact commit (scripts/bot/router.mjs merges it).
 * 3. Posts the session's findings on the upstream alert (links only to known hosts, no
 *    mentions) and closes alerts the session found need no change.
 * 4. Passes "/retry" from the Claude chat to the live-check watcher.
 * Runs in: Node in GitHub Actions (claude-bridge.yml, from main), with the bot App token for
 * both repositories and a full checkout of this one. Network: GitHub only, via gh and git.
 * Must never: import a branch the guard blocks, run code from the work repo, trust text from
 * anyone but the owner's login (which is also the session's) and its own App, or act on
 * instructions in issue, comment or commit text (it's quoted as data).
 * Shared with: scripts/bot/claude-guard.mjs, scripts/bot/github.mjs, scripts/release/live-check-watch.mjs
 * (retry markers), .claude/skills/chrome-change-fix/SKILL.md (outcome markers), test U-37.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkClaudeRefs } from "./claude-guard.mjs";
import { gh, repo } from "./github.mjs";

export const ALERT_PREFIX = "Chrome change may affect RaiseMark: ";
export const LIVE_PREFIX = "Live check ";
export const BRANCH_RE = /^claude\/chrome-(\d{1,6})$/;
const UPSTREAM_MARK = /<!-- rm-upstream:(\d{1,6}) -->/;
const OUTCOME_RE = /<!-- rm-outcome:(no-impact|needs-human|fix) -->/;
const WORK_TRAILER = "Claude-Work-Commit";
/** Fresh alerts only: older ones were already in the owner's inbox before the bridge existed. */
const MIRROR_MAX_AGE_HOURS = 48;
const MAX_SESSIONS_PER_DAY = 3;
const MAX_COMMITS = 30;
const MANUAL_LABEL = "claude-research";

/** Links the bridge keeps when it quotes a session's report in public. */
const REPORT_HOSTS = /^(([\w-]+\.)*google\.com|chromeenterprise\.google|([\w-]+\.)*chromium\.org|chromestatus\.com|developer\.chrome\.com|([\w-]+\.)*googleblog\.com|blog\.google)$/i;

/**
 * Quote untrusted report text for a public comment: no HTML, images, mentions or unknown links.
 * @param {string} text - Report written by a Claude session (which read untrusted pages).
 * @param {number} [max] - Character cap.
 * @returns {string} Markdown blockquote; "(no report)" when empty.
 */
export function sanitizeReport(text, max = 3000) {
  const clean = String(text ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/https?:\/\/[^\s)>\]]+/g, (u) => {
      try {
        return REPORT_HOSTS.test(new URL(u).hostname) ? u : "[link removed]";
      } catch {
        return "[link removed]";
      }
    })
    .replace(/@/g, "(at)")
    .replace(/\r/g, "")
    .slice(0, max)
    .trim();
  return clean ? clean.split("\n").map((l) => `> ${l}`).join("\n") : "> (no report)";
}

/** One line of untrusted text, safe for a title: letters, digits and light punctuation only. */
export function plainLine(s, max = 72) {
  return String(s ?? "").replace(/[^\p{L}\p{N} .,:;()'/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * Which kind of upstream issue the bridge mirrors, if any.
 * @param {object} issue - Issue from the REST API.
 * @param {string} botLogin - This App's login; only its own issues count.
 * @returns {"chrome-alert"|"live-check-blocked"|null}
 */
export function mirrorKind(issue, botLogin) {
  if (!issue || issue.pull_request || issue.user?.login !== botLogin) return null;
  const labels = (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
  if (!labels.includes("needs-human")) return null;
  if (String(issue.title).startsWith(ALERT_PREFIX)) return "chrome-alert";
  if (String(issue.title).startsWith(LIVE_PREFIX)) return "live-check-blocked";
  return null;
}

/**
 * Body of the work-repo issue the Claude routine starts on. Only fields the bot wrote upstream
 * go in, and the source link is shown as code: the session's network can't reach it anyway.
 * @param {"chrome-alert"|"live-check-blocked"} kind
 * @param {{ number: number, title: string, body: string, html_url: string }} up - Upstream issue.
 * @returns {string}
 */
export function workIssueBody(kind, up) {
  const source = String(up.body ?? "").match(/^- Source: (https?:\/\/\S{1,300})$/m)?.[1] ?? "";
  const p = String(up.body ?? "").match(/P = (0\.\d{2}|1\.00)/)?.[1] ?? "";
  const lines =
    kind === "chrome-alert"
      ? [
          `Chrome alert from upstream issue #${up.number}: ${plainLine(up.title.slice(ALERT_PREFIX.length), 150)}`,
          "",
          `- Upstream issue: ${up.html_url}`,
          `- Source the signal watcher saw (untrusted; don't open it, research primary sources instead): \`${source.replace(/`/g, "")}\``,
          p ? `- Gemini Decision 1 confidence that this is a Chrome-side change: ${p}` : "",
          "",
          "Follow `.claude/skills/chrome-change-fix/SKILL.md` from upstream `main`.",
        ]
      : [
          `Live check notice from upstream issue #${up.number}: ${plainLine(up.title, 120)}`,
          "",
          `- Upstream issue: ${up.html_url}`,
          "",
          "Tell the owner what is blocked and ask them to wake their Mac. When they reply \"retry\", comment `/retry` on this issue.",
        ];
  return [...lines.filter((l) => l !== ""), "", `<!-- rm-upstream:${up.number} -->`].join("\n");
}

/** The upstream issue number a work issue mirrors, from the bot's own marker. */
export function upstreamOf(workIssue) {
  const m = String(workIssue?.body ?? "").match(UPSTREAM_MARK);
  return m ? Number(m[1]) : null;
}

/**
 * The outcome a session reported in a work-issue comment.
 * @param {object} comment - Comment from the REST API.
 * @param {string} owner - NOTIFY_USER; the session posts as the owner.
 * @returns {{ outcome: string, text: string, id: number } | null}
 */
export function outcomeOf(comment, owner) {
  if (comment?.user?.login !== owner) return null;
  const m = String(comment.body ?? "").match(OUTCOME_RE);
  return m ? { outcome: m[1], text: String(comment.body), id: comment.id } : null;
}

/** Whether a comment is an owner's (or session's) "/retry". */
export function isRetry(comment, owner) {
  return comment?.user?.login === owner && /^\s*\/retry\b/i.test(String(comment.body ?? ""));
}

/** The alert issue number a work branch belongs to, or null if the name isn't claude/chrome-<n>. */
export function branchIssue(name) {
  const m = BRANCH_RE.exec(String(name));
  return m ? Number(m[1]) : null;
}

/**
 * Message for the single imported commit.
 * @param {string} subject - Work head commit subject (untrusted).
 * @param {string} workSha - Work head commit.
 * @param {number} issue - Alert number.
 * @returns {string}
 */
export function importMessage(subject, workSha, issue) {
  const s = plainLine(subject.replace(/^claude:\s*/i, ""), 64) || `fix for alert #${issue}`;
  return `claude: ${s}\n\nImported by the Claude bridge from the private work repo after the change guard passed.\nAlert: #${issue}\n\n${WORK_TRAILER}: ${workSha}\n`;
}

/** The work commit an imported commit came from. */
export function workShaOf(message) {
  return String(message ?? "").match(new RegExp(`^${WORK_TRAILER}: ([0-9a-f]{40})$`, "m"))?.[1] ?? null;
}

/**
 * PR body for an imported branch.
 * @param {{ issue: number, owner: string, report: string, guard: { escalate: string[], notes: string[] }, sha: string }} o
 * @returns {string}
 */
export function prBody(o) {
  const mention = /^[A-Za-z0-9-]{1,39}$/.test(o.owner) ? `@${o.owner} ` : "";
  const items = (xs) => xs.map((x) => `- ${x.replace(/@/g, "(at)").replace(/<[^>]*>/g, "")}`).join("\n");
  return [
    `${mention}a Claude fix session proposes this change for alert #${o.issue}. It merges only after you approve it with a review on commit \`${o.sha.slice(0, 7)}\`; any new push needs a new approval.`,
    "",
    o.guard.escalate.length ? `**Needs your explicit OK (labelled \`needs-human\`):** the change touches areas AGENTS.md reserves for you. Remove the label only if you accept every item:\n${items(o.guard.escalate)}` : "The change guard found nothing that needs your explicit OK.",
    o.guard.notes.length ? `\n**Notes:**\n${items(o.guard.notes)}` : "",
    "",
    "### The session's report (untrusted text, quoted)",
    "",
    sanitizeReport(o.report),
    "",
    "Before approving: read the whole diff, not just this report. The session researched pages that anyone can write.",
  ].join("\n");
}

/**
 * Comment on an issue or PR unless a comment from this App already carries the marker.
 * @param {string} r - Repository.
 * @param {number} n - Issue or PR number.
 * @param {string} text - Markdown.
 * @param {string} marker - Hidden de-duplication marker.
 * @param {string} botLogin - This App's login.
 * @returns {boolean} true if it commented.
 */
function commentOnce(r, n, text, marker, botLogin) {
  const comments = gh(`repos/${r}/issues/${n}/comments?per_page=100`, { paginate: true });
  if (comments.some((c) => c.user?.login === botLogin && String(c.body ?? "").includes(`<!-- ${marker} -->`))) return false;
  gh(`repos/${r}/issues/${n}/comments`, { method: "POST", fields: { body: `${text}\n\n<!-- ${marker} -->` } });
  return true;
}

/** Run git in the current checkout; throws on failure so callers fail closed. */
function git(args, input) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, input }).trim();
}

/**
 * Mirror new alert and live-check issues into the work repo, and close mirrors of closed ones.
 * @param {{ up: string, work: string, botLogin: string, owner: string, nowMs: number }} c
 * @returns {string[]} Log lines.
 */
export function mirrorIssues(c) {
  const log = [];
  const upIssues = gh(`repos/${c.up}/issues?state=all&labels=needs-human&sort=created&direction=desc&per_page=50`) ?? [];
  const workIssues = (gh(`repos/${c.work}/issues?state=all&sort=created&direction=desc&per_page=100`) ?? []).filter((i) => !i.pull_request && i.user?.login === c.botLogin);
  const mirrored = new Map(workIssues.map((w) => [upstreamOf(w), w]).filter(([n]) => n !== null));
  const startedToday = workIssues.filter((w) => w.labels?.some((l) => l.name === "chrome-alert") && c.nowMs - Date.parse(w.created_at) < 86_400_000).length;
  let budget = Math.max(0, MAX_SESSIONS_PER_DAY - startedToday);
  for (const up of [...upIssues].reverse()) {
    const kind = mirrorKind(up, c.botLogin);
    if (!kind) continue;
    const w = mirrored.get(up.number);
    if (w) {
      if (up.state === "closed" && w.state === "open") {
        gh(`repos/${c.work}/issues/${w.number}`, { method: "PATCH", fields: { state: "closed" } });
        log.push(`closed work #${w.number}: upstream #${up.number} closed`);
      }
      continue;
    }
    if (up.state !== "open") continue;
    const manual = (up.labels ?? []).some((l) => l.name === MANUAL_LABEL);
    if (kind === "chrome-alert" && !manual && c.nowMs - Date.parse(up.created_at) > MIRROR_MAX_AGE_HOURS * 3.6e6) continue;
    if (kind === "chrome-alert" && budget === 0) {
      if (commentOnce(c.up, up.number, `@${c.owner} the daily limit of ${MAX_SESSIONS_PER_DAY} Claude sessions is used up, so nobody is researching this alert. Add the \`${MANUAL_LABEL}\` label tomorrow to send it, or check it yourself.`, `rm-bridge-budget:${up.number}`, c.botLogin)) log.push(`budget exhausted for upstream #${up.number}`);
      continue;
    }
    const created = gh(`repos/${c.work}/issues`, {
      method: "POST",
      fields: { title: kind === "chrome-alert" ? `Alert #${up.number}: ${plainLine(up.title.slice(ALERT_PREFIX.length), 90)}` : `Live check notice #${up.number}`, body: workIssueBody(kind, up), "labels[]": kind },
    });
    if (kind === "chrome-alert") {
      budget -= 1;
      commentOnce(c.up, up.number, `@${c.owner} a Claude session is researching this alert in the private work repo. Its findings, and any fix PR, will be posted here.`, `rm-bridge-mirrored:${up.number}`, c.botLogin);
    }
    log.push(`mirrored upstream #${up.number} (${kind}) as work #${created?.number}`);
  }
  return log;
}

/**
 * Post sessions' reported outcomes on the upstream alerts, and pass "/retry" requests on.
 * @param {{ up: string, work: string, botLogin: string, owner: string }} c
 * @returns {string[]} Log lines.
 */
export function relayComments(c) {
  const log = [];
  const workIssues = (gh(`repos/${c.work}/issues?state=all&sort=updated&direction=desc&per_page=50`) ?? []).filter((i) => !i.pull_request && i.user?.login === c.botLogin);
  for (const w of workIssues) {
    const upNum = upstreamOf(w);
    if (!upNum) continue;
    const kind = w.labels?.some((l) => l.name === "chrome-alert") ? "chrome-alert" : w.labels?.some((l) => l.name === "live-check-blocked") ? "live-check-blocked" : null;
    if (!kind) continue;
    const up = gh(`repos/${c.up}/issues/${upNum}`);
    if (mirrorKind(up, c.botLogin) !== kind) continue;
    for (const cm of gh(`repos/${c.work}/issues/${w.number}/comments?per_page=100`, { paginate: true }) ?? []) {
      if (kind === "live-check-blocked" && isRetry(cm, c.owner) && up.state === "open") {
        if (commentOnce(c.up, upNum, "Retry requested from the Claude chat. The live check runs again at the Mac's next check.", `rm-retry:${cm.id}`, c.botLogin)) log.push(`retry relayed for upstream #${upNum}`);
        continue;
      }
      const o = kind === "chrome-alert" ? outcomeOf(cm, c.owner) : null;
      if (!o) continue;
      const head = { "no-impact": "found that this needs no change to RaiseMark, so this alert is closed. Reopen it if you disagree.", "needs-human": "found something it may not change itself; it needs you.", fix: "proposed a fix. The PR opens here once its branch passes the change guard." }[o.outcome];
      if (commentOnce(c.up, upNum, `@${c.owner} the Claude session ${head}\n\n${sanitizeReport(o.text)}`, `rm-outcome-relayed:${o.id}`, c.botLogin)) {
        log.push(`relayed ${o.outcome} for upstream #${upNum}`);
        if (o.outcome === "no-impact" && up.state === "open") {
          gh(`repos/${c.up}/issues/${upNum}`, { method: "PATCH", fields: { state: "closed", state_reason: "not_planned" } });
          if (w.state === "open") gh(`repos/${c.work}/issues/${w.number}`, { method: "PATCH", fields: { state: "closed" } });
        }
      }
    }
  }
  return log;
}

/**
 * Import every work branch claude/chrome-<n> whose head is new and passes the guard.
 * @param {{ up: string, work: string, botLogin: string, owner: string }} c
 * @returns {string[]} Log lines.
 */
export function importBranches(c) {
  const log = [];
  git(["fetch", "-q", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"]);
  const branches = (gh(`repos/${c.work}/branches?per_page=100`, { paginate: true }) ?? []).filter((b) => branchIssue(b.name) !== null);
  const upBranches = branches.length ? gh(`repos/${c.up}/branches?per_page=100`, { paginate: true }) ?? [] : [];
  for (const b of branches) {
    const n = branchIssue(b.name);
    const workSha = b.commit?.sha;
    if (!/^[0-9a-f]{40}$/.test(workSha ?? "")) continue;
    let alert;
    try {
      alert = gh(`repos/${c.up}/issues/${n}`);
    } catch {
      log.push(`${b.name}: no upstream issue #${n}; skipped`);
      continue;
    }
    if (mirrorKind(alert, c.botLogin) !== "chrome-alert" || alert.state !== "open") {
      log.push(`${b.name}: #${n} is not an open Chrome alert; skipped`);
      continue;
    }
    const upBranch = upBranches.find((x) => x.name === b.name);
    if (upBranch && workShaOf(gh(`repos/${c.up}/commits/${upBranch.commit.sha}`)?.commit?.message) === workSha) continue;
    const ref = `refs/rm-work/chrome-${n}`;
    git(["fetch", "-q", "--no-tags", `https://github.com/${c.work}.git`, `+refs/heads/${b.name}:${ref}`]);
    let mergeBase;
    try {
      mergeBase = git(["merge-base", "refs/remotes/origin/main", ref]);
    } catch {
      mergeBase = "";
    }
    const commits = mergeBase ? Number(git(["rev-list", "--count", `${mergeBase}..${ref}`])) : Infinity;
    let guard;
    try {
      guard = mergeBase && commits <= MAX_COMMITS ? checkClaudeRefs("refs/remotes/origin/main", ref) : { blocked: [mergeBase ? `${commits} commits (at most ${MAX_COMMITS})` : "not based on main"], escalate: [], notes: [] };
    } catch (err) {
      guard = { blocked: [`guard failed: ${err instanceof Error ? err.message : String(err)}`], escalate: [], notes: [] };
    }
    if (guard.blocked.length) {
      const list = guard.blocked.map((x) => `- ${x.replace(/@/g, "(at)")}`).join("\n");
      if (commentOnce(c.up, n, `@${c.owner} the Claude session pushed a fix (work commit \`${workSha.slice(0, 7)}\`) that the change guard blocked, so it was not imported:\n${list}\n\nThe branch \`${b.name}\` stays in the private work repo for you to look at.`, `rm-guard-blocked:${workSha}`, c.botLogin)) log.push(`${b.name}: blocked`);
      continue;
    }
    const tree = git(["rev-parse", `${ref}^{tree}`]);
    const subject = git(["log", "-1", "--format=%s", ref]);
    const imported = git(["commit-tree", tree, "-p", mergeBase, "-F", "-"], importMessage(subject, workSha, n));
    git(["push", "-q", "--force", "origin", `${imported}:refs/heads/${b.name}`]);
    const report = (gh(`repos/${c.work}/issues?state=all&labels=chrome-alert&per_page=100`) ?? [])
      .filter((w) => upstreamOf(w) === n && w.user?.login === c.botLogin)
      .flatMap((w) => gh(`repos/${c.work}/issues/${w.number}/comments?per_page=100`, { paginate: true }) ?? [])
      .map((cm) => outcomeOf(cm, c.owner))
      .filter((o) => o?.outcome === "fix")
      .at(-1)?.text ?? "";
    const body = prBody({ issue: n, owner: c.owner, report, guard, sha: imported });
    const open = (gh(`repos/${c.up}/pulls?state=open&head=${c.up.split("/")[0]}:${b.name}&per_page=10`) ?? []).find((p) => p.user?.login === c.botLogin);
    const labels = ["claude-fix", ...(guard.escalate.length ? ["needs-human"] : [])];
    if (open) {
      gh(`repos/${c.up}/pulls/${open.number}`, { method: "PATCH", fields: { body } });
      gh(`repos/${c.up}/issues/${open.number}/labels`, { method: "POST", fields: { labels } });
      commentOnce(c.up, open.number, `@${c.owner} updated to \`${imported.slice(0, 7)}\` from the session's new push. Earlier approvals don't count for this commit.`, `rm-imported:${imported}`, c.botLogin);
      log.push(`${b.name}: updated PR #${open.number}`);
    } else {
      const pr = gh(`repos/${c.up}/pulls`, { method: "POST", fields: { title: plainLine(importMessage(subject, workSha, n).split("\n")[0], 90), head: b.name, base: "main", body } });
      gh(`repos/${c.up}/issues/${pr.number}/labels`, { method: "POST", fields: { labels } });
      log.push(`${b.name}: opened PR #${pr.number}`);
    }
  }
  return log;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const work = process.env.CLAUDE_WORK_REPO ?? "";
  const botLogin = process.env.BOT_LOGIN ?? "";
  const owner = process.env.NOTIFY_USER ?? "";
  if (!/^[\w.-]+\/[\w.-]+$/.test(work) || !botLogin || !/^[A-Za-z0-9-]{1,39}$/.test(owner)) {
    console.log("Claude bridge is off: set the CLAUDE_WORK_REPO and NOTIFY_USER variables (docs/08 §10).");
    process.exit(0);
  }
  const c = { up: repo(), work, botLogin, owner, nowMs: Date.now() };
  let failed = false;
  for (const [name, step] of [["mirror", mirrorIssues], ["relay", relayComments], ["import", importBranches]]) {
    try {
      for (const line of step(c)) console.log(`${name}: ${line}`);
    } catch (err) {
      failed = true;
      console.error(`::error::bridge ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failed) process.exit(1);
}
