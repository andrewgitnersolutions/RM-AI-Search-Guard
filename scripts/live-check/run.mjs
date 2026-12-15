/**
 * Pre-store live check (D13): the gate between a release candidate on staging and main / the
 * Chrome Web Store. The owner's Mac runs this every 10 minutes (raisemark-live-check.sh, launchd).
 * When staging's head is a release candidate waiting for a check, it downloads that candidate's
 * zip from its release run, checks the SHA-256 and version, loads it unpacked into a dedicated,
 * separate Chromium profile (never the owner's own Chrome), runs synthetic searches on live
 * Google in English and Spanish, and posts raisemark/staging-live-check = success / failure /
 * error. A success from the owner's account is what release-promote.yml waits for.
 * Checks, with strict defaults and again with Web-only search off (where Google shows AI
 * Overviews): RaiseMark is running, at least 3 organic results and the search box are visible,
 * nothing RaiseMark hid holds an organic result, no AI Overview / AI Mode label from
 * src/shared/google-dom.json is visible, and udm=50 and /aimode leave AI Mode.
 * Runs in: Node on the owner's Mac, from main's copy of the scripts (the runner exports
 * origin/main; it never runs scripts from the candidate). Network: api.github.com and GitHub's
 * artifact storage with the owner's fine-grained token (statuses write, contents and actions
 * read, this repo only), and www.google.com in the test browser.
 * Must never: search anything but the fixed synthetic queries, send page text, URLs or
 * screenshots anywhere (they stay in the local report folder), solve, bypass or retry through a
 * Google CAPTCHA or "unusual traffic" page (that is INCONCLUSIVE), or post success unless every
 * check passed.
 * Shared with: scripts/detector/probe.js (what the page shows), scripts/release/candidate.mjs
 * (status context and the run link), tests/helpers/browser.mjs (how the extension is loaded),
 * test U-38.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
export const CONTEXT = "raisemark/staging-live-check";
const API = "https://api.github.com";
const RUN_RE = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)$/;
/** A check of ours that hasn't reported after this long crashed; run it again. */
const STALE_MINUTES = 25;
/** Fixed synthetic searches: nothing a student typed, nothing personal. */
export const SEARCHES = [
  { lang: "en", q: "how do volcanoes form" },
  { lang: "es", q: "cómo se forman los volcanes" },
];

/**
 * The AI-surface labels whose being visible is a leak: the verified headings and AI Mode labels
 * the extension itself matches (so they carry its FRAGILE dates). Other "AI" text is reported only.
 * @param {object} dom - Parsed src/shared/google-dom.json.
 * @returns {Set<string>} Lowercase labels.
 */
export function strongLabels(dom) {
  const out = new Set();
  for (const group of [dom?.aiOverviews?.headingTexts, dom?.aiModeUi?.exactTexts]) {
    for (const list of Object.values(group ?? {})) for (const e of list ?? []) if (typeof e?.value === "string") out.add(e.value.trim().toLowerCase());
  }
  return out;
}

/**
 * Judge one probed page. Pure, so U-38 can test it.
 * @param {{ name: string, finalUrl: string, probe: object|null, expect: "results"|"left-ai-mode" }} c
 * @param {Set<string>} strong - From strongLabels().
 * @returns {{ name: string, state: "pass"|"fail"|"inconclusive", problems: string[], weak: string[] }}
 */
export function judgePage(c, strong) {
  const problems = [];
  let url;
  try {
    url = new URL(c.finalUrl);
  } catch {
    return { name: c.name, state: "inconclusive", problems: ["the page didn't load"], weak: [] };
  }
  if (url.hostname !== "www.google.com" || url.pathname.startsWith("/sorry") || c.probe?.captcha) {
    return { name: c.name, state: "inconclusive", problems: [url.pathname.startsWith("/sorry") || c.probe?.captcha ? "Google showed a CAPTCHA or unusual-traffic page" : `Google sent the browser to ${url.hostname}`], weak: [] };
  }
  if (c.expect === "left-ai-mode") {
    if (url.pathname !== "/search" || url.searchParams.getAll("udm").includes("50")) problems.push(`${c.name}: still in AI Mode (${url.pathname}, udm=${url.searchParams.getAll("udm").join(",") || "none"})`);
    return { name: c.name, state: problems.length ? "fail" : "pass", problems, weak: [] };
  }
  const p = c.probe;
  if (!p) return { name: c.name, state: "inconclusive", problems: [`${c.name}: the page couldn't be read`], weak: [] };
  if (p.extension?.overviews !== "1") problems.push(`${c.name}: RaiseMark isn't running on the page`);
  if (!(p.organicVisible >= 3)) problems.push(`${c.name}: only ${p.organicVisible} organic results visible`);
  if (!p.searchBoxVisible) problems.push(`${c.name}: the search box isn't visible`);
  if (p.hiddenHoldingOrganic > 0) problems.push(`${c.name}: RaiseMark hid ${p.hiddenHoldingOrganic} element(s) holding organic results`);
  const weak = [];
  for (const cand of p.candidates ?? []) {
    const labels = [cand.text, cand.label].map((t) => String(t ?? "").trim().toLowerCase()).filter(Boolean);
    const hit = labels.find((t) => strong.has(t));
    if (hit) problems.push(`${c.name}: "${hit}" is visible`);
    else weak.push(String(cand.label || cand.text).slice(0, 40));
  }
  return { name: c.name, state: problems.length ? "fail" : "pass", problems: [...new Set(problems)], weak };
}

/**
 * Overall verdict. Any inconclusive page makes the whole check inconclusive (fail closed: no
 * success without every page judged), unless something already failed.
 * @param {ReturnType<typeof judgePage>[]} pages
 * @returns {{ state: "success"|"failure"|"error", description: string, problems: string[], weak: string[] }}
 */
export function verdictOf(pages) {
  const problems = pages.flatMap((p) => p.problems);
  const weak = [...new Set(pages.flatMap((p) => p.weak))];
  if (pages.length === 0) return { state: "error", description: "no checks ran", problems: ["no checks ran"], weak };
  if (pages.some((p) => p.state === "fail")) {
    const fails = pages.filter((p) => p.state === "fail").flatMap((p) => p.problems);
    return { state: "failure", description: clip(`${fails.length} problem(s): ${fails.join("; ")}`), problems, weak };
  }
  if (pages.some((p) => p.state === "inconclusive")) {
    return { state: "error", description: clip(`inconclusive: ${pages.find((p) => p.state === "inconclusive").problems[0]}`), problems, weak };
  }
  return { state: "success", description: clip(`passed ${pages.length} checks (EN and ES, Web-only on and off, AI Mode redirects)`), problems, weak };
}

/** A status description: GitHub keeps 140 characters. */
function clip(s) {
  return s.length > 140 ? `${s.slice(0, 137)}...` : s;
}

/**
 * Whether to check staging's head now. Pure, so U-38 can test it.
 * @param {{ message: string, latest: object|null, owner: string, nowMs: number }} s
 * @returns {boolean}
 */
export function shouldCheck(s) {
  if (!/^release: v\d+(\.\d+){1,3}$/.test(String(s.message ?? "").split("\n")[0])) return false;
  const l = s.latest;
  if (!l || l.state !== "pending") return false;
  // Our own "checking" status: only a crashed run leaves it this old.
  if (l.creator?.login === s.owner) return s.nowMs - Date.parse(l.created_at) > STALE_MINUTES * 60_000;
  return true;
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
 * Download the candidate's zip from its release run and check it, then unpack it.
 * @returns {Promise<{ dir: string, version: string }>} Unpacked extension folder.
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
  // A stable folder keeps the extension's ID (and the test profile's state) the same every run.
  const dir = path.join(work, "extension");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execFileSync("unzip", ["-q", path.join(outer, zipName)], { cwd: dir });
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"));
  if (manifest.version !== version) throw new Error(`the zip is v${manifest.version}, the commit says v${version}`);
  return { dir, version };
}

/**
 * Run the browser checks on live Google.
 * @param {string} extDir - Unpacked candidate.
 * @param {string} work - Local folder for the profile and report.
 * @returns {Promise<ReturnType<typeof judgePage>[]>}
 */
export async function browserChecks(extDir, work) {
  const { chromium } = await import("playwright");
  const probeSrc = readFileSync(path.join(ROOT, "scripts/detector/probe.js"), "utf8");
  const strong = strongLabels(JSON.parse(readFileSync(path.join(ROOT, "src/shared/google-dom.json"), "utf8")));
  const shots = path.join(work, "report");
  rmSync(shots, { recursive: true, force: true });
  mkdirSync(shots, { recursive: true });
  // Headed, persistent and separate: a real window looks like a person to Google and keeps its
  // consent choice between runs. Branded Chrome can't load unpacked extensions, so this is Chromium.
  const context = await chromium.launchPersistentContext(path.join(work, "profile"), {
    ...(process.env.RM_CHROMIUM_PATH ? { executablePath: process.env.RM_CHROMIUM_PATH } : { channel: "chromium" }),
    headless: false,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const pages = [];
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 20000 });
    const setOverrides = (o) => sw.evaluate((v) => chrome.storage.local.set({ rmsg_local_overrides: v }), o);
    await setOverrides({});
    const page = context.pages()[0] ?? (await context.newPage());
    const visit = async (name, url, expect) => {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
      // AI Overviews stream in after load; give them time to appear before judging.
      await page.waitForTimeout(4000);
      let probe = null;
      try {
        probe = expect === "results" ? JSON.parse(await page.evaluate(probeSrc)) : { captcha: new URL(page.url()).pathname.startsWith("/sorry") };
      } catch {
        probe = null;
      }
      const result = judgePage({ name, finalUrl: page.url(), probe, expect }, strong);
      if (result.state !== "pass") await page.screenshot({ path: path.join(shots, `${name.replace(/[^\w-]+/g, "_")}.png`) }).catch(() => {});
      pages.push(result);
      // Stop at the first CAPTCHA: never retry through it.
      return result.state !== "inconclusive";
    };
    const q = (s) => encodeURIComponent(s.q).replace(/%20/g, "+");
    const phases = [
      { tag: "defaults", overrides: {} },
      { tag: "web-only off", overrides: { forceWebOnlySearch: false } },
    ];
    for (const ph of phases) {
      await setOverrides(ph.overrides);
      await page.waitForTimeout(1500);
      for (const s of SEARCHES) {
        if (!(await visit(`${s.lang}, ${ph.tag}`, `https://www.google.com/search?q=${q(s)}&hl=${s.lang}`, "results"))) return pages;
      }
      if (ph.tag === "web-only off") {
        if (!(await visit("udm=50 redirect", `https://www.google.com/search?q=${q(SEARCHES[0])}&udm=50&hl=en`, "left-ai-mode"))) return pages;
        if (!(await visit("/aimode redirect", `https://www.google.com/aimode?q=${q(SEARCHES[0])}&hl=en`, "left-ai-mode"))) return pages;
      }
    }
    return pages;
  } finally {
    await context.close().catch(() => {});
  }
}

/** Post the check's status on the candidate, keeping the run link. */
async function post(repo, sha, state, description, targetUrl) {
  const body = { state, context: CONTEXT, description: clip(description) };
  if (targetUrl) body.target_url = targetUrl;
  await api(`repos/${repo}/statuses/${sha}`, { method: "POST", body });
}

/**
 * One poll: check staging's head if it's a candidate waiting for us.
 * @returns {Promise<string>} What happened, for the runner's log.
 */
export async function poll() {
  const repo = process.env.RM_REPO || "andrewgitnersolutions/RM-AI-Search-Guard";
  const owner = process.env.RM_OWNER || repo.split("/")[0];
  const work = process.env.RM_LIVE_CHECK_HOME || path.join(os.homedir(), "Library", "Application Support", "RaiseMark Live Check");
  if (!process.env.RM_LIVE_CHECK_TOKEN) throw new Error("RM_LIVE_CHECK_TOKEN is not set");
  const sha = (await api(`repos/${repo}/branches/staging`)).commit.sha;
  const message = (await api(`repos/${repo}/commits/${sha}`)).commit.message;
  const statuses = await api(`repos/${repo}/commits/${sha}/statuses?per_page=100`);
  const mine = statuses.filter((s) => s.context === CONTEXT).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  if (!shouldCheck({ message, latest: mine[0] ?? null, owner, nowMs: Date.now() })) return `nothing to check (${sha.slice(0, 7)})`;
  const version = message.split("\n")[0].slice("release: v".length);
  const link = mine.find((s) => s.state === "pending" && s.creator?.login !== owner && RUN_RE.exec(s.target_url ?? "")?.[1] === repo)?.target_url;
  if (!link) {
    await post(repo, sha, "error", "no release run is linked to this candidate", "");
    return "error: no run link";
  }
  mkdirSync(work, { recursive: true });
  await post(repo, sha, "pending", `v${version}: checking on the owner's Mac`, link);
  let pages;
  try {
    const cand = await fetchCandidate(repo, Number(RUN_RE.exec(link)[2]), version, work);
    pages = await browserChecks(cand.dir, work);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    await post(repo, sha, "error", `v${version}: the check couldn't run: ${why}`, link);
    return `error: ${why}`;
  }
  const v = verdictOf(pages);
  writeFileSync(path.join(work, "report", "report.json"), JSON.stringify({ version, sha, at: new Date().toISOString(), ...v, pages }, null, 2));
  await post(repo, sha, v.state, `v${version}: ${v.description}`, link);
  return `${v.state}: ${v.description}`;
}

/** Local dry run: check an unpacked build folder and print the verdict; posts nothing. */
async function local(dir) {
  const work = path.join(os.tmpdir(), "raisemark-live-check-local");
  mkdirSync(work, { recursive: true });
  if (!existsSync(path.join(dir, "manifest.json"))) throw new Error(`${dir} has no manifest.json`);
  const pages = await browserChecks(path.resolve(dir), work);
  return { ...verdictOf(pages), pages, screenshots: readdirSync(path.join(work, "report")).map((f) => path.join(work, "report", f)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  try {
    if (cmd === "poll") console.log(await poll());
    else if (cmd === "local" && arg) console.log(JSON.stringify(await local(arg), null, 2));
    else throw new Error("usage: run.mjs poll | run.mjs local <unpacked-extension-dir>");
  } catch (err) {
    console.error(`live check: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
