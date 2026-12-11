/**
 * Store sync decision: compare the latest GitHub release with the Chrome Web Store status and say
 * what the store-sync workflow should do (mark live, report a rejection, submit a queued release,
 * or wait). Runs every 6 hours.
 * Runs in: Node in GitHub Actions (store-sync.yml). No network here: the workflow passes in the
 * fetchStatus summary (scripts/release/cws.mjs status) and the release facts.
 * Must never: submit a version that isn't higher than the live one, or submit while a review is
 * pending (the store allows one submission at a time; cancelling would restart review).
 * Shared with: scripts/release/cws.mjs, test U-31.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./bump-version.mjs";

/**
 * Decide the store-sync action. Pure (U-31).
 * @param {{ published: string|null, submitted: string|null, submittedState: string|null, takenDown: boolean }} st - cws status summary.
 * @param {string} latest - Latest release version (no "v").
 * @param {string|null} liveStatus - Current raisemark/store-live commit status state on the release commit.
 * @returns {{ action: "mark-live"|"mark-rejected"|"submit"|"wait"|"none"|"taken-down", reason: string }}
 */
export function syncAction(st, latest, liveStatus) {
  if (st.takenDown) return { action: "taken-down", reason: "the item is taken down for a policy violation" };
  if (st.published && compareVersions(st.published, latest) >= 0) {
    return liveStatus === "success" ? { action: "none", reason: `v${st.published} is live and already marked` } : { action: "mark-live", reason: `v${st.published} is live in the Chrome Web Store` };
  }
  if (st.submittedState === "PENDING_REVIEW") {
    return { action: "wait", reason: st.submitted && compareVersions(st.submitted, latest) === 0 ? `v${latest} is in review` : `v${st.submitted ?? "?"} is in review; v${latest} is queued behind it` };
  }
  if (st.submittedState === "REJECTED" && st.submitted && compareVersions(st.submitted, latest) === 0) {
    return liveStatus === "failure" ? { action: "none", reason: `v${latest} was rejected and already reported` } : { action: "mark-rejected", reason: `v${latest} was rejected by Chrome Web Store review` };
  }
  if (st.submittedState === "STAGED") return { action: "wait", reason: "an approved revision is staged in the dashboard" };
  return { action: "submit", reason: `v${latest} isn't live or in review; submitting it` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [statusFile, latest, liveStatus] = process.argv.slice(2);
  try {
    const st = JSON.parse(readFileSync(statusFile, "utf8"));
    console.log(JSON.stringify(syncAction(st, latest.replace(/^v/, ""), liveStatus || null)));
  } catch (err) {
    console.error(`store-sync failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
