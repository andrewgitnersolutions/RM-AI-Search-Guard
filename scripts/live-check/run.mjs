/**
 * Pre-store live check (D13), one-click: the gate between a release candidate on staging and
 * main / the Chrome Web Store. The owner's Mac runs this every 10 minutes and on wake
 * (raisemark-live-check.sh, launchd). When staging's head is a release candidate waiting for a
 * check, it downloads that candidate's zip from its release run and checks its SHA-256 and
 * version. It then opens an ordinary test window with the candidate loaded, on four fixed
 * synthetic searches, and asks the owner Pass / Fail / Later. The owner's answer is posted as
 * raisemark/staging-live-check under the owner's account; release-promote.yml waits for a success.
 * Nothing here drives Google: the window is a plain browser launch with the four URLs, and the
 * person looks at it. An automated check was dropped on 2026-12-15 because Google answered it
 * with an "unusual traffic" CAPTCHA, and hiding automation from Google is not allowed (AGENTS.md).
 * The only automation is a short headless start of the test profile, with every web request
 * blocked, to set the extension's local test settings (Web-only search off, so AI Overviews can
 * appear and the owner sees whether RaiseMark hides them).
 * Runs in: Node on the owner's Mac, from main's copy of the scripts (the runner exports
 * origin/main; it never runs scripts from the candidate). Network: api.github.com and GitHub's
 * artifact storage with the owner's fine-grained token (statuses write, contents and actions
 * read, this repo only); the test window loads www.google.com like any browser.
 * Must never: post success unless the owner clicked Pass; send page text, URLs or screenshots
 * anywhere (only a fixed reason from FAIL_REASONS goes to GitHub); solve, bypass or automate
 * past a Google CAPTCHA (the owner may solve one in the window themself); search anything but
 * CHECK_URLS.
 * Shared with: scripts/release/candidate.mjs (status context, and candidateRun: the Mac tests the
 * same run the promote step ships, and its Pass links that run), test U-38c.
 */
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { candidateRun } from "../release/candidate.mjs";

export const CONTEXT = "raisemark/staging-live-check";
const API = "https://api.github.com";
const RUN_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)$/;
/** After "Later", or a dialog nobody answered, ask again after this long. */
export const REASK_MINUTES = 60;
/** The dialog closes itself before the next ask, so a forgotten one never piles up. */
const DIALOG_SECONDS = 55 * 60;
/** How long the test window gets to load RaiseMark before the check tabs open. */
const EXTENSION_READY_MS = 6000;

/** The fixed synthetic searches the window opens: nothing a student typed, nothing personal. */
// FRAGILE(google-dom, last verified 2026-12-15): udm=50 and /aimode are Google's AI Mode URLs;
// RaiseMark's DNR rules should land both on ordinary results.
export const CHECK_URLS = [
  { label: "English search", url: "https://www.google.com/search?q=how+do+volcanoes+form&hl=en" },
  { label: "Spanish search", url: "https://www.google.com/search?q=c%C3%B3mo+se+forman+los+volcanes&hl=es" },
  { label: "AI Mode link (udm=50)", url: "https://www.google.com/search?q=how+do+volcanoes+form&udm=50&hl=en" },
  { label: "AI Mode link (/aimode)", url: "https://www.google.com/aimode?q=how+do+volcanoes+form&hl=en" },
];

/** The only failure text that reaches GitHub (a public repository): a fixed list, no free text. */
export const FAIL_REASONS = ["AI Overview visible", "AI Mode button or tab visible", "Organic results missing", "Search box missing", "AI Mode link not redirected", "RaiseMark not running", "Something else"];

/**
 * Whether to ask the owner about staging's head now. Pure, so U-38c can test it.
 * @param {{ message: string, latest: object|null, owner: string, nowMs: number }} s
 * @returns {boolean} true for a waiting release candidate, or one the owner put off an hour ago.
 */
export function shouldCheck(s) {
  if (!/^release: v\d+(\.\d+){1,3}$/.test(String(s.message ?? "").split("\n")[0])) return false;
  const l = s.latest;
  if (!l || l.state !== "pending") return false;
  // Our own "waiting for the owner" status: ask again only after REASK_MINUTES.
  if (l.creator?.login === s.owner) return s.nowMs - Date.parse(l.created_at) >= REASK_MINUTES * 60_000;
  return true;
}

/**
 * The release run to test: found exactly as the promote step finds it (the newest pending status
 * the RaiseMark Bot posted), so the owner never passes one run while another ships.
 * @param {object[]} statuses - The candidate's statuses.
 * @param {string} botLogin
 * @param {string} repo
 * @returns {string|null} The run's URL, or null (fail closed) if the bot linked none.
 */
export function testedRunLink(statuses, botLogin, repo) {
  const id = candidateRun(statuses, botLogin, repo);
  return id ? `https://github.com/${repo}/actions/runs/${id}` : null;
}

/**
 * The dialog text for a candidate.
 * @param {string} version
 * @returns {string}
 */
export function dialogText(version) {
  return [
    `Check RaiseMark v${version} in the test window's 4 tabs.`,
    "If Google shows a CAPTCHA, solve it there yourself.",
    "",
    "Pass only if:",
    "• no AI Overview or AI Mode button is visible,",
    "• normal results and the search box are there,",
    "• both AI Mode links land on normal results.",
  ].join("\n");
}

/**
 * Map the owner's answer to a commit status. Pure, so U-38c can test it.
 * @param {"pass"|"fail"|"later"} choice
 * @param {string} reason - One of FAIL_REASONS when choice is "fail".
 * @param {string} version
 * @returns {{ state: "success"|"failure", description: string } | null} null for "later" (nothing posted).
 */
export function statusFor(choice, reason, version) {
  if (choice === "pass") return { state: "success", description: `v${version}: passed the owner's check on the Mac (EN, ES, AI Mode links)` };
  // A reason outside the fixed list can't reach the public status (fail closed to a fixed text).
  if (choice === "fail") return { state: "failure", description: `v${version}: failed the owner's check: ${FAIL_REASONS.includes(reason) ? reason : "Something else"}` };
  return null;
}

/** Run an AppleScript with arguments passed as data, never spliced into the script. */
function osa(lines, args = []) {
  return execFileSync("osascript", [...lines.flatMap((l) => ["-e", l]), ...args], { encoding: "utf8" }).trim();
}

/** Show a macOS notification; best effort. */
function notify(text) {
  try {
    osa(["on run argv", 'display notification (item 1 of argv) with title "RaiseMark live check"', "end run"], [text]);
  } catch {
    // A missed notification is fine: the dialog follows.
  }
}

/**
 * Ask Pass / Fail / Later, and for Fail a reason from FAIL_REASONS.
 * @param {string} version
 * @returns {{ choice: "pass"|"fail"|"later", reason: string }} Closing or ignoring the dialog is "later".
 */
function ask(version) {
  for (let i = 0; i < 5; i += 1) {
    let button;
    try {
      button = osa(
        [
          "on run argv",
          "activate",
          'set r to display dialog (item 1 of argv) with title (item 2 of argv) buttons {"Later", "Fail", "Pass"} default button "Later" giving up after ((item 3 of argv) as integer)',
          'if gave up of r then return "Later"',
          "return button returned of r",
          "end run",
        ],
        [dialogText(version), `RaiseMark v${version}: live check`, String(DIALOG_SECONDS)],
      );
    } catch {
      return { choice: "later", reason: "" };
    }
    if (button === "Pass") return { choice: "pass", reason: "" };
    if (button !== "Fail") return { choice: "later", reason: "" };
    let reason;
    try {
      reason = osa(
        ["on run argv", "activate", 'set c to choose from list (items 2 thru -1 of argv) with title (item 1 of argv) with prompt "What failed?" OK button name "Report failure" cancel button name "Back"', 'if c is false then return ""', "return item 1 of c", "end run"],
        [`RaiseMark v${version}: live check`, ...FAIL_REASONS],
      );
    } catch {
      reason = "";
    }
    // "Back" returns to the main dialog.
    if (FAIL_REASONS.includes(reason)) return { choice: "fail", reason };
  }
  return { choice: "later", reason: "" };
}

/** The Chromium that can load an unpacked extension (branded Chrome can't since Chrome 137). */
async function chromiumPath() {
  if (process.env.RM_CHROMIUM_PATH) return process.env.RM_CHROMIUM_PATH;
  const { chromium } = await import("playwright");
  return chromium.executablePath();
}

/** Close a test window this script opened earlier (one profile can only be open once). */
function closeBrowser(work) {
  const pidFile = path.join(work, "browser.pid");
  if (!existsSync(pidFile)) return;
  const pid = Number(readFileSync(pidFile, "utf8"));
  try {
    if (pid > 0) process.kill(pid, "SIGTERM");
  } catch {
    // Already closed by the owner.
  }
  rmSync(pidFile, { force: true });
}

/**
 * Set the extension's local test settings in the test profile, with every web request blocked.
 * Fails closed: an error here stops the check before the owner is asked anything.
 * @param {string} extDir - Unpacked candidate.
 * @param {string} profile - Test profile folder.
 */
export async function prepareProfile(extDir, profile) {
  const { chromium } = await import("playwright");
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: await chromiumPath(),
    headless: true,
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  try {
    await context.route(() => true, (route) => route.abort());
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 20000 });
    // Web-only search off: with it on, Google never shows AI Overviews, so there'd be nothing to check.
    await sw.evaluate(() => chrome.storage.local.set({ rmsg_local_overrides: { forceWebOnlySearch: false } }));
  } finally {
    await context.close();
  }
}

/**
 * Open the plain test window and ask the owner.
 * @param {string} extDir - Unpacked candidate.
 * @param {string} work - Local folder for the profile.
 * @param {string} version
 * @returns {Promise<{ choice: "pass"|"fail"|"later", reason: string }>}
 */
export async function ownerCheck(extDir, work, version) {
  const profile = path.join(work, "profile");
  closeBrowser(work);
  await prepareProfile(extDir, profile);
  const exe = await chromiumPath();
  const child = spawn(
    exe,
    [`--user-data-dir=${profile}`, `--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, "--no-first-run", "--no-default-browser-check", "--new-window", "about:blank"],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
  writeFileSync(path.join(work, "browser.pid"), String(child.pid));
  // Chrome loads a --load-extension copy a moment after it starts opening tabs, so URLs given at
  // launch can reach AI Mode before RaiseMark's redirect rules exist (seen in the 2026-12-15
  // trial). Open the check tabs only after RaiseMark has loaded: a second launch with the same
  // profile hands the URLs to the running browser and exits.
  await new Promise((resolve) => setTimeout(resolve, EXTENSION_READY_MS));
  spawn(exe, [`--user-data-dir=${profile}`, ...CHECK_URLS.map((u) => u.url)], { detached: true, stdio: "ignore" }).unref();
  notify(`v${version} is ready. The test window is open.`);
  try {
    return ask(version);
  } finally {
    closeBrowser(work);
  }
}

/** Call the GitHub API with the owner's token. */
async function api(route, { method = "GET", body, raw = false } = {}) {
  const res = await fetch(`${API}/${route}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.RM_LIVE_CHECK_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "raisemark-live-check" },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`${method} ${route}: HTTP ${res.status}`);
  return raw ? Buffer.from(await res.arrayBuffer()) : res.json();
}

/**
 * Download the candidate's zip from its release run, check it, and unpack it.
 * @returns {Promise<string>} Unpacked extension folder (a stable path, so the test profile's
 *   extension ID and settings stay the same between checks).
 */
async function fetchCandidate(repo, runId, version, work) {
  const { artifacts } = await api(`repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
  const art = artifacts.find((a) => a.name === "release-zip" && !a.expired);
  if (!art) throw new Error("the release run has no release-zip artifact");
  const outer = path.join(work, "artifact");
  rmSync(outer, { recursive: true, force: true });
  mkdirSync(outer, { recursive: true });
  writeFileSync(path.join(outer, "artifact.zip"), await api(`repos/${repo}/actions/artifacts/${art.id}/zip`, { raw: true }));
  execFileSync("unzip", ["-q", "-o", "artifact.zip"], { cwd: outer });
  const zipName = `raisemark-v${version}.zip`;
  const want = readFileSync(path.join(outer, `${zipName}.sha256`), "utf8").trim().split(/\s+/)[0];
  const got = createHash("sha256").update(readFileSync(path.join(outer, zipName))).digest("hex");
  if (want !== got) throw new Error("the candidate zip doesn't match its SHA-256");
  const dir = path.join(work, "extension");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("unzip", ["-q", path.join(outer, zipName)], { cwd: dir });
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  if (manifest.version !== version) throw new Error(`the zip is v${manifest.version}, the commit says v${version}`);
  return dir;
}

/** Post the check's status on the candidate, keeping the run link. */
async function post(repo, sha, state, description, targetUrl) {
  const body = { state, context: CONTEXT, description: description.length > 140 ? `${description.slice(0, 137)}...` : description };
  if (targetUrl) body.target_url = targetUrl;
  await api(`repos/${repo}/statuses/${sha}`, { method: "POST", body });
}

/**
 * One poll: ask the owner about staging's head if it's a candidate waiting for them.
 * @returns {Promise<string>} What happened, for the runner's log.
 */
export async function poll() {
  const repo = process.env.RM_REPO || "andrewgitnersolutions/RM-AI-Search-Guard";
  const owner = process.env.RM_OWNER || repo.split("/")[0];
  const botLogin = process.env.RM_BOT_LOGIN || "raisemark-bot[bot]";
  const work = process.env.RM_LIVE_CHECK_HOME || path.join(os.homedir(), "Library", "Application Support", "RaiseMark Live Check");
  if (!process.env.RM_LIVE_CHECK_TOKEN) throw new Error("RM_LIVE_CHECK_TOKEN is not set");
  const sha = (await api(`repos/${repo}/branches/staging`)).commit.sha;
  const message = (await api(`repos/${repo}/commits/${sha}`)).commit.message;
  const statuses = await api(`repos/${repo}/commits/${sha}/statuses?per_page=100`);
  const mine = statuses.filter((s) => s.context === CONTEXT).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (!shouldCheck({ message, latest: mine[0] ?? null, owner, nowMs: Date.now() })) return `nothing to check (${sha.slice(0, 7)})`;
  const version = message.split("\n")[0].slice("release: v".length);
  const link = testedRunLink(statuses, botLogin, repo);
  if (!link) {
    await post(repo, sha, "error", "no release run is linked to this candidate", "");
    return "error: no run link";
  }
  mkdirSync(work, { recursive: true });
  // Marks the ask, so the next polls wait REASK_MINUTES instead of asking again.
  await post(repo, sha, "pending", `v${version}: waiting for the owner's check on the Mac`, link);
  let dir;
  try {
    dir = await fetchCandidate(repo, Number(RUN_RE.exec(link)[2]), version, work);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    await post(repo, sha, "error", `v${version}: the check couldn't start: ${why}`, link);
    return `error: ${why}`;
  }
  const { choice, reason } = await ownerCheck(dir, work, version);
  const st = statusFor(choice, reason, version);
  if (!st) return `later: v${version} (asking again in ${REASK_MINUTES} minutes)`;
  await post(repo, sha, st.state, st.description, link);
  return `${st.state}: ${st.description}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === "poll") {
      console.log(await poll());
    } else if (cmd === "local" && arg && existsSync(path.join(arg, "manifest.json"))) {
      // Try the window and dialog on a local build; posts nothing.
      const work = path.join(os.tmpdir(), "raisemark-live-check-local");
      mkdirSync(work, { recursive: true });
      const version = JSON.parse(readFileSync(path.join(arg, "manifest.json"), "utf8")).version;
      console.log(JSON.stringify(await ownerCheck(path.resolve(arg), work, version)));
    } else {
      throw new Error("usage: run.mjs poll | run.mjs local <unpacked-extension-dir>");
    }
  } catch (err) {
    console.error(`live check: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
