/**
 * Staging sync: keeps staging's pipeline files (scripts, tests, workflows, docs: everything outside
 * the extension and the bots' own files) equal to main's. The fix agent and CI on bot PRs run
 * staging's code, but pipeline changes land on main; without this, staging only caught up at the
 * next release, and bot fixes crashed or failed on stale tests in between (2026-12-12).
 * Runs in: Node in GitHub Actions: sync-staging.yml (apply), fix-agent.yml (drift, as a guard),
 * release.yml (apply, before merging main), ci-gate.yml (verify, on sync/* PRs). Reads and writes
 * git through execFileSync only; no network. Built-ins only, because the workflows run main's copy
 * from $RUNNER_TEMP when staging's copy may be the stale thing being checked.
 * Must never: change src/, dist/ or the bots' fixtures and cases (KEPT), which reach staging
 * through bot PRs and releases only, or copy anything that isn't already on main.
 * Shared with: test U-35.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Paths staging keeps as they are: the extension (a change there starts a release) and bot files. */
export const KEPT = ["src", "dist", "tests/browser/fixtures/bot-*", "tests/browser/bot-cases"];
/** Git pathspec for everything the sync mirrors from main. */
export const SYNCED = [".", ...KEPT.map((p) => `:(exclude)${p}`)];
export const MAIN_TRAILER = "Main-Commit";

/**
 * Run git and return trimmed stdout.
 * @param {string[]} args - Git arguments.
 * @param {{ cwd?: string, input?: string }} [opts] - Working directory and stdin.
 * @returns {string} Output. Throws on a non-zero exit, so callers fail closed.
 */
function git(args, opts = {}) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, cwd: opts.cwd, input: opts.input }).trim();
}

/**
 * List the synced paths that differ between two commits.
 * @param {string} from - Commit or ref (usually staging).
 * @param {string} to - Commit or ref (usually main).
 * @param {string} [cwd] - Repository.
 * @returns {string[]} Paths; empty when staging's pipeline files match main's.
 */
export function drift(from, to, cwd) {
  const out = git(["diff", "--name-only", "--no-renames", from, to, "--", ...SYNCED], { cwd });
  return out ? out.split("\n") : [];
}

/**
 * Copy main's synced paths onto the checked-out branch (based on staging) as one commit. Kept
 * paths stay as they are, so unreleased bot files on staging survive.
 * @param {string} main - Main's commit or ref.
 * @param {string} [cwd] - Repository, with a clean tree.
 * @returns {{ committed: boolean, files: string[], mainSha: string }} committed is false when
 *   there was nothing to copy. Throws if the result doesn't match main (fail closed).
 */
export function apply(main, cwd) {
  const mainSha = git(["rev-parse", `${main}^{commit}`], { cwd });
  const files = drift("HEAD", mainSha, cwd);
  if (files.length === 0) return { committed: false, files, mainSha };
  const patch = execFileSync("git", ["diff", "--binary", "--no-renames", "HEAD", mainSha, "--", ...SYNCED], { cwd, maxBuffer: 64 * 1024 * 1024 });
  execFileSync("git", ["apply", "--index", "--whitespace=nowarn"], { cwd, input: patch });
  const message = `sync: bring staging's pipeline files up to main ${mainSha.slice(0, 7)}\n\n${files.map((f) => `- ${f}`).join("\n")}\n\n${MAIN_TRAILER}: ${mainSha}\n`;
  git(["commit", "--quiet", "--no-verify", "-F", "-"], { cwd, input: message });
  const left = drift("HEAD", mainSha, cwd);
  if (left.length) throw new Error(`sync left differences from main: ${left.join(", ")}`);
  return { committed: true, files, mainSha };
}

/**
 * Check a sync PR: exactly one commit that names a main commit, matches that commit on every synced
 * path, and touches nothing kept. Run by ci-gate on sync/* branches, like the allowlist on bot/*.
 * @param {string} base - PR base commit (staging).
 * @param {string} head - PR head commit.
 * @param {string} [cwd] - Repository with main fetched as origin/main.
 * @returns {string[]} Problems; empty when the PR only brings what is already on main.
 */
export function verify(base, head, cwd) {
  const problems = [];
  const mergeBase = git(["merge-base", base, head], { cwd });
  const commits = git(["rev-list", `${mergeBase}..${head}`], { cwd }).split("\n").filter(Boolean);
  if (commits.length !== 1) return [`a sync PR must be exactly one commit on staging (found ${commits.length})`];
  const message = git(["log", "-1", "--format=%B", head], { cwd });
  const mainSha = new RegExp(`^${MAIN_TRAILER}: ([0-9a-f]{40})$`, "m").exec(message)?.[1];
  if (!mainSha) return [`the sync commit has no "${MAIN_TRAILER}: <sha>" line`];
  try {
    git(["merge-base", "--is-ancestor", mainSha, "origin/main"], { cwd });
  } catch {
    return [`${mainSha.slice(0, 7)} is not on main`];
  }
  const touched = git(["diff", "--name-only", "--no-renames", mergeBase, head, "--", ...KEPT], { cwd });
  if (touched) problems.push(`a sync PR may not change ${touched.split("\n").join(", ")}`);
  const differs = drift(mainSha, head, cwd);
  if (differs.length) problems.push(`differs from main ${mainSha.slice(0, 7)} in ${differs.join(", ")}`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, a, b] = process.argv.slice(2);
  try {
    if (cmd === "drift") {
      const files = drift(a ?? "origin/staging", b ?? "origin/main");
      if (files.length) {
        console.error(`staging is behind main in ${files.length} pipeline file(s): ${files.join(", ")}.\nThe sync-staging workflow brings it up to date (a "Sync staging" PR that merges once ci-gate is green). Start again after it merges.`);
        process.exit(1);
      }
      console.log("staging's pipeline files match main.");
    } else if (cmd === "apply") {
      console.log(JSON.stringify(apply(a ?? "origin/main")));
    } else if (cmd === "verify") {
      const problems = verify(a, b);
      if (problems.length) {
        console.error(`Sync PR check failed:\n- ${problems.join("\n- ")}`);
        process.exit(1);
      }
      console.log("Sync PR check passed: it only brings main's pipeline files.");
    } else {
      throw new Error("usage: staging-sync.mjs drift [staging] [main] | apply [main] | verify <base> <head>");
    }
  } catch (err) {
    console.error(`staging-sync failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
