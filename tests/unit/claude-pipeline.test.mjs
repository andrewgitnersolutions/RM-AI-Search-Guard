// U-36..U-38 (docs/07 §8, D12, D13): the Claude fix lane and the pre-store live check. Node only,
// no network and no browser: the guard, the bridge, the candidate gate and the one-click live check
// are tested through their pure functions; U-36d runs the guard on a throwaway git repository
// under the OS temp folder. Nothing here depends on build/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkClaudeChanges, checkClaudeRefs, classifyPath, guardCalls, safetyProblems, unknownHosts } from "../../scripts/bot/claude-guard.mjs";
import { branchIssue, importMessage, isRetry, mirrorKind, outcomeOf, plainLine, prBody, sanitizeReport, upstreamOf, workIssueBody, workShaOf } from "../../scripts/bot/claude-bridge.mjs";
import { candidateRun, isRetryRequest, latestStatus, releaseVersion, verifyCandidate, watchDecision } from "../../scripts/release/candidate.mjs";
import { CHECK_URLS, dialogText, FAIL_REASONS, REASK_MINUTES, shouldCheck, statusFor, testedRunLink } from "../../scripts/live-check/run.mjs";
import { ROOT } from "../helpers/targets.mjs";

/** Fake file access for checkClaudeChanges: added lines are head lines missing from base. */
function ioFor(base, head) {
  const lines = (s) => (s ?? "").split("\n");
  return {
    readBase: (p) => base[p] ?? null,
    readHead: (p) => head[p] ?? null,
    added: (p) => lines(head[p]).filter((l) => !new Set(lines(base[p])).has(l)),
    removedCount: (p) => lines(base[p]).filter((l) => !new Set(lines(head[p])).has(l)).length,
  };
}
const M = (p) => ({ path: p, status: "M", newMode: "100644" });
const A = (p) => ({ path: p, status: "A", newMode: "100644" });
const D = (p) => ({ path: p, status: "D", newMode: "000000" });

test("U-36a guard paths: only src/, dist/, unit and browser tests, top-level docs, README and PRIVACY; never workflows, scripts, agent files, the manifest, schema, bot data or pipeline tests", () => {
  for (const ok of ["src/content/content.ts", "dist/content/content.js", "tests/unit/dnr.test.mjs", "tests/browser/smoke.test.mjs", "docs/04-ADMIN-DEPLOYMENT-RUNBOOK.md", "README.md", "PRIVACY.md"]) {
    assert.equal(classifyPath(ok).kind, "allowed", ok);
  }
  for (const no of [
    ".github/workflows/release.yml", "scripts/bot/claude-guard.mjs", ".claude/skills/chrome-change-fix/SKILL.md", ".claude/agents/change-auditor.md", "AGENTS.md", "CLAUDE.md",
    "package.json", "package-lock.json", ".gitignore", "LICENSE", "src/manifest.json", "src/schema.json", "src/shared/google-dom.json", "src/icons/icon128.png",
    "tests/static/static.test.mjs", "tests/helpers/browser.mjs", "tests/known-failures.json", "tests/unit/pipeline.test.mjs", "tests/unit/claude-pipeline.test.mjs",
    "tests/browser/bot-cases/x.json", "tests/browser/fixtures/bot-x.html", "tests/browser/detector.test.mjs", "docs/08-RELEASE-PIPELINE.md", "docs/sub/x.md",
    "archive/analytics-v1/x.js", "build/x.js", "other.txt", "../escape", "/abs", "src/../scripts/x.mjs",
  ]) {
    assert.equal(classifyPath(no).kind, "blocked", no);
  }
});

test("U-36b guard content: blocks bad modes, binaries and empty branches; escalates network, navigation, injection, storage, unknown hosts, DNR, privacy and deleted tests", () => {
  const src = "src/content/x.ts";
  const run = (changes, base, head) => checkClaudeChanges(changes, ioFor(base, head));
  assert.deepEqual(run([], {}, {}).blocked, ["the branch changes nothing"]);
  assert.match(run([{ path: src, status: "M", newMode: "100755" }], { [src]: "a" }, { [src]: "b" }).blocked[0], /mode 100755/);
  assert.match(run([A("src/x.ts")], {}, { "src/x.ts": "a\0b" }).blocked[0], /binary/);
  assert.match(run([M(".github/workflows/x.yml")], {}, {}).blocked[0], /workflows/);
  assert.equal(run(Array.from({ length: 41 }, (_, i) => A(`docs/n${i}.md`)), {}, Object.fromEntries(Array.from({ length: 41 }, (_, i) => [`docs/n${i}.md`, "x"]))).blocked.length, 1);

  const esc = (line) => run([M(src)], { [src]: "const a = 1;" }, { [src]: `const a = 1;\n${line}` }).escalate.join("\n");
  assert.match(esc("fetch('https://x.example/')"), /outbound network call/);
  assert.match(esc("img.src = u;"), /sets a URL/);
  assert.doesNotMatch(esc("if (a.href === b) {}"), /sets a URL/, "a comparison isn't an assignment");
  assert.match(esc("location.href = u;"), /navigates/);
  assert.match(esc("el.innerHTML = s;"), /injection/);
  assert.match(esc("const k = atob(s);"), /obfuscated/);
  assert.match(esc("localStorage.setItem('a', 'b');"), /outside the extension/);
  assert.match(esc("chrome.tabs.query({});"), /doesn't use/);
  assert.match(esc("// see https://evil.example/x"), /evil\.example/);
  assert.equal(esc("const b = 2; // https://developer.chrome.com/docs"), "", "a known host and plain code need no one");

  const dnr = "src/background/dnr-rules.ts";
  assert.match(run([M(dnr)], { [dnr]: "a" }, { [dnr]: "b" }).escalate.join(), /redirected/);
  assert.match(run([M("PRIVACY.md")], { "PRIVACY.md": "a" }, { "PRIVACY.md": "b" }).escalate.join(), /privacy policy/);
  assert.match(run([D("tests/unit/x.test.mjs")], { "tests/unit/x.test.mjs": "a" }, {}).escalate.join(), /deletes a test/);
  assert.match(run([M("tests/unit/x.test.mjs")], { "tests/unit/x.test.mjs": "a" }, { "tests/unit/x.test.mjs": "b" }).notes.join(), /edits an existing test/);
  assert.deepEqual(unknownHosts(["https://chromestatus.com/feature/1 and http://support.google.com/a", "https://raisemarkai.com"]), []);
  assert.deepEqual(unknownHosts(["https://google.com.evil.example/x"]), ["google.com.evil.example"]);
});

test("U-36c guard safety: any change to isUnsafeToHide, createSafetyGuardCache or SELECTORS.safetyGuard escalates, comments and whitespace don't, and dropped guard calls escalate", () => {
  const engine = "src/content/dom-engine.ts";
  const real = readFileSync(path.join(ROOT, engine), "utf8");
  assert.deepEqual(safetyProblems(engine, real, real), []);
  const fn = real.indexOf("export function isUnsafeToHide");
  assert.ok(fn > 0, "isUnsafeToHide not found in dom-engine.ts");
  const body = real.indexOf("{", fn);
  const commented = `${real.slice(0, body + 1)}\n  // a comment the guard ignores\n${real.slice(body + 1)}`;
  assert.deepEqual(safetyProblems(engine, real, commented), [], "a comment is not a change");
  const weakened = `${real.slice(0, body + 1)}\n  return false;\n${real.slice(body + 1)}`;
  assert.match(safetyProblems(engine, real, weakened).join(), /Safety Guard/);
  const sel = "src/shared/selectors.ts";
  const selReal = readFileSync(path.join(ROOT, sel), "utf8");
  assert.deepEqual(safetyProblems(sel, selReal, selReal), []);
  assert.match(safetyProblems(sel, selReal, selReal.replace(/safetyGuard\s*:\s*\{/, "safetyGuard: { extra: 1,")).join(), /Safety Guard/);
  assert.equal(guardCalls("isUnsafeToHide(a); isUnsafeToHide (b)"), 2);
  const other = "src/content/content.ts";
  const r = checkClaudeChanges([M(other)], ioFor({ [other]: "if (isUnsafeToHide(el)) return;" }, { [other]: "return;" }));
  assert.match(r.escalate.join(), /fewer isUnsafeToHide/);
});

test("U-36d guard on git: diffs from the merge base, blocks a workflow edit and passes a docs edit", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rm-guard-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@example.invalid");
    git("config", "user.name", "t");
    mkdirSync(path.join(dir, "docs"));
    mkdirSync(path.join(dir, ".github/workflows"), { recursive: true });
    writeFileSync(path.join(dir, "docs/04-x.md"), "old\n");
    writeFileSync(path.join(dir, ".github/workflows/a.yml"), "on: push\n");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("switch", "-q", "-c", "claude/chrome-1");
    writeFileSync(path.join(dir, "docs/04-x.md"), "old\nSee https://support.google.com/chrome/a/answer/1\n");
    git("commit", "-q", "-am", "claude: docs");
    const ok = checkClaudeRefs("main", "HEAD", dir);
    assert.deepEqual([ok.blocked, ok.escalate], [[], []]);
    writeFileSync(path.join(dir, ".github/workflows/a.yml"), "on: [push, pull_request]\n");
    git("commit", "-q", "-am", "claude: sneak");
    assert.match(checkClaudeRefs("main", "HEAD", dir).blocked.join(), /workflows/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("U-37 bridge: mirrors only the bot's own alerts, keeps only primary-source links and no mentions, trusts outcomes and retries only from the owner, and marks every import with its work commit", () => {
  const bot = "rm-bot[bot]";
  const issue = (o) => ({ number: 30, title: "Chrome change may affect RaiseMark: Gemini skills", user: { login: bot }, labels: [{ name: "needs-human" }], state: "open", body: "", html_url: "https://github.com/o/r/issues/30", ...o });
  assert.equal(mirrorKind(issue({}), bot), "chrome-alert");
  assert.equal(mirrorKind(issue({ title: "Live check waiting: v1.0.5" }), bot), "live-check-blocked");
  assert.equal(mirrorKind(issue({ user: { login: "someone" } }), bot), null, "look-alike issues from others are ignored");
  assert.equal(mirrorKind(issue({ labels: [] }), bot), null);
  assert.equal(mirrorKind(issue({ pull_request: {} }), bot), null);
  assert.equal(mirrorKind(issue({ title: "Release blocked" }), bot), null);

  const body = workIssueBody("chrome-alert", issue({ body: "x\n- Source: https://www.facebook.com/p/1`x\n- Gemini Decision 1: P = 0.87 that" }));
  assert.equal(upstreamOf({ body }), 30);
  assert.match(body, /Alert|alert/);
  assert.match(body, /`https:\/\/www\.facebook\.com\/p\/1x`/, "the source is shown as code, without backticks of its own");
  assert.match(body, /0\.87/);
  assert.equal(upstreamOf({ body: "no marker" }), null);

  const s = sanitizeReport("Hi @owner <b>x</b> ![i](https://evil.example/i.png) see https://chromestatus.com/feature/1 and https://evil.example/x <!-- rm-outcome:fix -->");
  assert.doesNotMatch(s, /@|<|evil\.example|rm-outcome/);
  assert.match(s, /https:\/\/chromestatus\.com\/feature\/1/);
  assert.match(s, /\[link removed\]/);
  assert.ok(s.split("\n").every((l) => l.startsWith("> ")));
  assert.equal(sanitizeReport(""), "> (no report)");
  assert.equal(plainLine("Fix <script>`x`</script> @me\nnext"), "Fix script x /script me next");

  const owner = "theowner";
  assert.deepEqual(outcomeOf({ id: 5, user: { login: owner }, body: "<!-- rm-outcome:no-impact -->\nok" }, owner)?.outcome, "no-impact");
  assert.equal(outcomeOf({ id: 5, user: { login: "x" }, body: "<!-- rm-outcome:no-impact -->" }, owner), null, "only the owner's account (the session) reports outcomes");
  assert.equal(outcomeOf({ id: 5, user: { login: owner }, body: "<!-- rm-outcome:merge-now -->" }, owner), null);
  assert.equal(isRetry({ user: { login: owner }, body: " /retry please" }, owner), true);
  assert.equal(isRetry({ user: { login: "x" }, body: "/retry" }, owner), false);

  assert.equal(branchIssue("claude/chrome-30"), 30);
  for (const b of ["claude/chrome-", "claude/chrome-30x", "claude/other-30", "bot/fix-30", "claude/chrome-1234567"]) assert.equal(branchIssue(b), null, b);
  const sha = "a".repeat(40);
  const msg = importMessage("claude: Add Gemini policy guidance @x <b>", sha, 30);
  assert.match(msg, /^claude: Add Gemini policy guidance x b\n/);
  assert.equal(workShaOf(msg), sha);
  assert.equal(workShaOf("claude: x\n\nClaude-Work-Commit: nope"), null);
  const pr = prBody({ issue: 30, owner, report: "<!-- rm-outcome:fix -->\nDone @x", guard: { escalate: ["src/a.ts: navigates the page: `location.href = u`"], notes: [] }, sha });
  assert.match(pr, /^@theowner /);
  assert.match(pr, /approve it with a review on commit `aaaaaaa`/);
  assert.match(pr, /needs-human/);
  assert.doesNotMatch(pr.split("### The session's report")[1], /@/);
});

test("U-38a candidate gate: promotes only staging's head, a release commit whose zip came from a green release run, after the owner's own passing live check on that same run", () => {
  const bot = "rm-bot[bot]";
  const owner = "theowner";
  const R = "o/r";
  const st = (state, login, at, target_url = "") => ({ context: "raisemark/staging-live-check", state, creator: { login }, created_at: at, target_url, id: Date.parse(at) });
  const run77 = `https://github.com/${R}/actions/runs/77`;
  const statuses = [st("success", owner, "2026-12-15T10:20:00Z", run77), st("pending", owner, "2026-12-15T10:05:00Z", run77), st("pending", bot, "2026-12-15T10:00:00Z", run77)];
  const ok = {
    sha: "s1", stagingHead: "s1", message: "release: v1.0.5\n", manifestVersion: "1.0.5", statuses, owner, botLogin: bot, repoName: R,
    run: { path: ".github/workflows/release.yml", status: "completed", conclusion: "success" }, ciGreen: true, mainIsAncestor: true, tagExists: false, skipLiveCheck: false,
  };
  assert.deepEqual(verifyCandidate(ok), { ok: true, problems: [], version: "1.0.5", runId: 77 });
  const bad = (o, re) => assert.match(verifyCandidate({ ...ok, ...o }).problems.join("; "), re);
  bad({ stagingHead: "s2" }, /staging's head/);
  bad({ message: "Merge main" }, /not a release commit/);
  bad({ manifestVersion: "1.0.4" }, /manifest says/);
  bad({ statuses: [st("success", "someone", "2026-12-15T10:20:00Z", run77), ...statuses.slice(1)] }, /owner's account/);
  bad({ statuses: [st("success", owner, "2026-12-15T10:20:00Z", `https://github.com/${R}/actions/runs/78`), ...statuses.slice(1)] }, /different release run/);
  bad({ statuses: [st("success", owner, "2026-12-15T10:20:00Z"), ...statuses.slice(1)] }, /different release run/);
  bad({ statuses: [st("success", owner, "2026-12-15T10:20:00Z", "https://github.com/other/r/actions/runs/77"), ...statuses.slice(1)] }, /different release run/);
  bad({ statuses: [st("failure", owner, "2026-12-15T10:30:00Z"), ...statuses] }, /latest: failure/);
  bad({ statuses: statuses.slice(0, 2) }, /no release run/);
  bad({ statuses: [statuses[0], st("pending", bot, "2026-12-15T10:00:00Z", "https://github.com/other/r/actions/runs/77")] }, /no release run/);
  bad({ run: { path: ".github/workflows/evil.yml", status: "completed", conclusion: "success" } }, /release\.yml/);
  bad({ run: { ...ok.run, conclusion: "failure" } }, /release\.yml/);
  bad({ ciGreen: false }, /ci-gate/);
  bad({ mainIsAncestor: false }, /fast-forward/);
  bad({ tagExists: true }, /already exists/);
  assert.equal(verifyCandidate({ ...ok, statuses: [statuses[2]], skipLiveCheck: true }).ok, true, "the owner's emergency skip waives only the live check");
  assert.equal(releaseVersion("release: v1.2.3.4"), "1.2.3.4");
  assert.equal(releaseVersion("release: v1.2.3 and more"), null);
  assert.equal(latestStatus(statuses).state, "success");
  assert.equal(candidateRun(statuses, bot, R), 77);
  assert.equal(candidateRun([st("pending", "someone", "2026-12-15T10:30:00Z", `https://github.com/${R}/actions/runs/99`), ...statuses], bot, R), 77, "only the bot's link counts");
});

test("U-38b live-check watcher: one needs-human issue when the check fails, is inconclusive or nobody has answered a day after the request; retries only from the owner or the bridge", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const at = (min) => new Date(now - min * 60_000).toISOString();
  const ago = (min) => now - min * 60_000;
  const d = (latest, o = {}) => watchDecision({ version: "1.0.5", onMain: false, latest, requestedAtMs: ago(10), nowMs: now, openIssue: null, ...o });
  assert.equal(d({ state: "pending", created_at: at(10) }).action, "none");
  assert.equal(d({ state: "pending", created_at: at(5) }, { requestedAtMs: ago(23 * 60) }).action, "none");
  const late = d({ state: "pending", created_at: at(5) }, { requestedAtMs: ago(24 * 60) });
  assert.deepEqual([late.action, late.title], ["open", "Live check waiting: v1.0.5"], "the Mac's hourly re-asks don't restart the day");
  assert.equal(d({ state: "pending", created_at: at(5) }, { requestedAtMs: Number.NaN }).action, "none", "no request, no reminder");
  assert.equal(d({ state: "failure", created_at: at(1), description: "v1.0.5: failed the owner's check: AI Overview visible" }).title, "Live check failed: v1.0.5");
  assert.equal(d({ state: "error", created_at: at(1), description: "the check couldn't start" }).title, "Live check inconclusive: v1.0.5");
  assert.equal(d({ state: "success", created_at: at(1) }).action, "none");
  assert.equal(d({ state: "failure", created_at: at(1) }, { openIssue: { number: 9 } }).action, "none", "one issue per held candidate");
  assert.equal(d({ state: "failure", created_at: at(1) }, { onMain: true }).action, "none");
  assert.equal(d(null).action, "none");
  assert.doesNotMatch(d({ state: "failure", created_at: at(1), description: "<b>@x</b> `y`" }).why, /[<>@`]/);
  const bot = "rm-bot[bot]";
  assert.equal(isRetryRequest({ user: { login: "o" }, body: "/retry" }, "o", bot), true);
  assert.equal(isRetryRequest({ user: { login: bot }, body: "Retry requested\n\n<!-- rm-retry:12 -->" }, "o", bot), true);
  assert.equal(isRetryRequest({ user: { login: "x" }, body: "/retry <!-- rm-retry:12 -->" }, "o", bot), false);
});

test("U-38c one-click live check: asks only about a waiting candidate (again an hour after Later), tests the run the bot linked, posts success only for Pass, and only fixed text reaches GitHub", () => {
  const owner = "o";
  const now = Date.parse("2026-12-15T12:00:00Z");
  const sc = (latest, message = "release: v1.0.5") => shouldCheck({ message, latest, owner, nowMs: now });
  const at = (min) => new Date(now - min * 60_000).toISOString();
  assert.equal(sc({ state: "pending", creator: { login: "bot[bot]" }, created_at: at(1) }), true);
  assert.equal(sc({ state: "pending", creator: { login: "bot[bot]" }, created_at: at(1) }, "Merge main into staging"), false);
  assert.equal(sc({ state: "pending", creator: { login: owner }, created_at: at(REASK_MINUTES - 1) }), false, "the owner was just asked");
  assert.equal(sc({ state: "pending", creator: { login: owner }, created_at: at(REASK_MINUTES) }), true, "asks again an hour after Later");
  assert.equal(sc({ state: "success", creator: { login: owner }, created_at: at(600) }), false);
  assert.equal(sc({ state: "failure", creator: { login: owner }, created_at: at(600) }), false, "a failure waits for /retry");
  assert.equal(sc(null), false);

  assert.deepEqual(statusFor("pass", "", "1.0.5"), { state: "success", description: "v1.0.5: passed the owner's check on the Mac (EN, ES, AI Mode links)" });
  assert.deepEqual(statusFor("fail", "AI Overview visible", "1.0.5"), { state: "failure", description: "v1.0.5: failed the owner's check: AI Overview visible" });
  assert.equal(statusFor("fail", "my student's name", "1.0.5").description, "v1.0.5: failed the owner's check: Something else", "free text never reaches the public status");
  assert.equal(statusFor("later", "", "1.0.5"), null);
  assert.equal(statusFor("anything", "", "1.0.5"), null);
  for (const r of FAIL_REASONS) assert.ok(statusFor("fail", r, "65535.65535.65535").description.length <= 140, r);

  assert.equal(CHECK_URLS.length, 4);
  for (const { url } of CHECK_URLS) {
    const u = new URL(url);
    assert.equal(u.hostname, "www.google.com");
    assert.ok(["how do volcanoes form", "cómo se forman los volcanes"].includes(u.searchParams.get("q")), url);
  }
  assert.ok(CHECK_URLS.some((u) => new URL(u.url).searchParams.get("udm") === "50"));
  assert.ok(CHECK_URLS.some((u) => new URL(u.url).pathname === "/aimode"));
  assert.match(dialogText("1.0.5"), /v1\.0\.5[\s\S]*CAPTCHA, solve it there yourself/);

  const bot = "rm-bot[bot]";
  const R = "o/r";
  const pend = (login, id, at) => ({ context: "raisemark/staging-live-check", state: "pending", creator: { login }, created_at: at, target_url: `https://github.com/${R}/actions/runs/${id}` });
  const sts = [pend("someone", 99, "2026-12-15T10:30:00Z"), pend(owner, 77, "2026-12-15T10:10:00Z"), pend(bot, 77, "2026-12-15T10:00:00Z")];
  assert.equal(testedRunLink(sts, bot, R), `https://github.com/${R}/actions/runs/77`, "the Mac tests the run the bot linked, the same one promote ships");
  assert.equal(testedRunLink(sts.slice(0, 2), bot, R), null, "no bot link, nothing to test");
});
