/**
 * Release gate for pull requests into main: when a PR changes what ships (dist/), it must also raise
 * the version in src/manifest.json, because merging it to main publishes that version to the Chrome
 * Web Store (release.yml) and the store refuses a version that isn't higher than the live one.
 * A PR that leaves dist/ alone (docs, tests, comments, workflows) needs no bump and ships nothing.
 * Runs in: Node in GitHub Actions (ci-gate.yml, pull requests only). Reads git; no network.
 * Must never: pass a dist/ change without a higher version (fail-closed: unreadable git state fails).
 * Shared with: scripts/release/bump-version.mjs (version rules), test U-36.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./bump-version.mjs";

/**
 * Decide whether a PR's version is acceptable. Pure (U-36).
 * @param {{ distChanged: boolean, baseVersion: string, headVersion: string }} o - What changed.
 * @returns {string[]} Problems; empty when the PR may merge.
 */
export function versionProblems({ distChanged, baseVersion, headVersion }) {
  let cmp;
  try {
    cmp = compareVersions(headVersion, baseVersion);
  } catch (err) {
    return [err instanceof Error ? err.message : String(err)];
  }
  if (cmp < 0) return [`the version went down from ${baseVersion} to ${headVersion}`];
  if (distChanged && cmp === 0) {
    return [`dist/ changed, so merging publishes a new release, but the version is still ${baseVersion}. Run \`npm run bump\`, then \`npm run build\` and \`npm run promote\`.`];
  }
  return [];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [base, head] = process.argv.slice(2);
  try {
    if (!base || !head) throw new Error("usage: check-version.mjs <base-sha> <head-sha>");
    const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
    const versionAt = (sha) => JSON.parse(git("show", `${sha}:src/manifest.json`)).version;
    // Three dots: only what the PR itself changed since it branched, not what main gained since.
    const distChanged = git("diff", "--name-only", `${base}...${head}`, "--", "dist").trim() !== "";
    const problems = versionProblems({ distChanged, baseVersion: versionAt(base), headVersion: versionAt(head) });
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log(distChanged ? `dist/ changed and the version goes up to ${versionAt(head)}: merging publishes it.` : "dist/ is unchanged: merging publishes nothing.");
  } catch (err) {
    console.error(`check-version failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
