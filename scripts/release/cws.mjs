/**
 * Chrome Web Store API v2 client for the release pipeline (D9): status, upload + publish of the
 * exact zip the release workflow built and tested, and cancelling a pending review.
 * Endpoints (developer.chrome.com/docs/webstore/using-api, checked 2026-12-10):
 *   GET  https://chromewebstore.googleapis.com/v2/publishers/P/items/I:fetchStatus
 *   POST https://chromewebstore.googleapis.com/upload/v2/publishers/P/items/I:upload   (zip body)
 *   POST https://chromewebstore.googleapis.com/v2/publishers/P/items/I:publish
 *   POST https://chromewebstore.googleapis.com/v2/publishers/P/items/I:cancelSubmission
 * Runs in: Node in GitHub Actions jobs that use the `production` environment, with a short-lived
 * OAuth token (scope chromewebstore) minted through Workload Identity Federation. No stored key.
 * Must never: run from an agent session (AGENTS.md hard rule), publish when CWS_PUBLISH_ENABLED
 * isn't exactly "true" (the kill switch; anything else is a dry run), cancel a review it didn't
 * mean to replace, or publish a version that isn't higher than the live one.
 * Shared with: .github/workflows/release.yml, store-sync.yml, emergency-revert.yml; test U-29.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareVersions } from "./bump-version.mjs";

const API = "https://chromewebstore.googleapis.com";

/**
 * Build the HTTP request for one API operation.
 * @param {"status"|"upload"|"publish"|"cancel"} op - Operation.
 * @param {{ publisherId: string, itemId: string, token: string, zip?: Buffer }} ctx - Ids, token, zip bytes.
 * @returns {{ method: string, url: string, headers: Record<string, string>, body?: Buffer | string }}
 */
export function buildRequest(op, ctx) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(ctx.publisherId ?? "")) throw new Error("CWS_PUBLISHER_ID is missing or malformed");
  if (!/^[a-p]{32}$/.test(ctx.itemId ?? "")) throw new Error("CWS_ITEM_ID is missing or malformed");
  if (!ctx.token) throw new Error("no Chrome Web Store access token");
  const item = `publishers/${ctx.publisherId}/items/${ctx.itemId}`;
  const auth = { Authorization: `Bearer ${ctx.token}` };
  switch (op) {
    case "status":
      return { method: "GET", url: `${API}/v2/${item}:fetchStatus`, headers: auth };
    case "upload":
      if (!ctx.zip?.length) throw new Error("upload needs the zip bytes");
      return { method: "POST", url: `${API}/upload/v2/${item}:upload`, headers: { ...auth, "Content-Type": "application/zip" }, body: ctx.zip };
    case "publish":
      // DEFAULT_PUBLISH: goes live as soon as review approves it. Warnings don't block; they're reported.
      return { method: "POST", url: `${API}/v2/${item}:publish`, headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ publishType: "DEFAULT_PUBLISH", blockOnWarnings: false }) };
    case "cancel":
      return { method: "POST", url: `${API}/v2/${item}:cancelSubmission`, headers: auth };
    default:
      throw new Error(`unknown operation ${op}`);
  }
}

/**
 * Highest crxVersion in a revision status, or null.
 * @param {object | undefined} rev - publishedItemRevisionStatus / submittedItemRevisionStatus.
 * @returns {string | null}
 */
export function revisionVersion(rev) {
  const versions = (rev?.distributionChannels ?? []).map((c) => c?.crxVersion).filter((v) => typeof v === "string");
  return versions.sort((a, b) => compareVersions(b, a))[0] ?? null;
}

/**
 * Summarize fetchStatus for logs and decisions.
 * @param {object} s - fetchStatus response.
 * @returns {{ published: string|null, publishedState: string|null, submitted: string|null, submittedState: string|null, takenDown: boolean, warned: boolean, lastUpload: string|null }}
 */
export function summarize(s) {
  return {
    published: revisionVersion(s?.publishedItemRevisionStatus),
    publishedState: s?.publishedItemRevisionStatus?.state ?? null,
    submitted: revisionVersion(s?.submittedItemRevisionStatus),
    submittedState: s?.submittedItemRevisionStatus?.state ?? null,
    takenDown: s?.takenDown === true,
    warned: s?.warned === true,
    lastUpload: s?.lastAsyncUploadState ?? null,
  };
}

/**
 * Decide what to do with a release version given the store status. Pure (U-29).
 * @param {ReturnType<typeof summarize>} st - Store status summary.
 * @param {string} version - Release version.
 * @returns {{ action: "publish"|"noop"|"queue"|"refuse", reason: string }}
 */
export function planPublish(st, version) {
  if (st.takenDown) return { action: "refuse", reason: "the item is taken down for a policy violation; fix it in the dashboard" };
  if (st.published && compareVersions(st.published, version) >= 0) return { action: "noop", reason: `the store already has v${st.published}` };
  if (st.submittedState === "PENDING_REVIEW") {
    if (st.submitted && compareVersions(st.submitted, version) === 0) return { action: "noop", reason: `v${version} is already in review` };
    return { action: "queue", reason: `v${st.submitted ?? "?"} is in review; v${version} waits and store-sync submits it after that review ends` };
  }
  if (st.submittedState === "STAGED") return { action: "refuse", reason: `v${st.submitted ?? "?"} is approved but staged; publish or cancel it in the dashboard` };
  if (st.submittedState === "REJECTED" && st.submitted && compareVersions(st.submitted, version) === 0) {
    return { action: "refuse", reason: `v${version} was rejected; read the email from the Chrome Web Store` };
  }
  return { action: "publish", reason: `store has ${st.published ? `v${st.published}` : "no published version"}; submitting v${version}` };
}

/**
 * Send one request and parse the JSON reply.
 * @param {ReturnType<typeof buildRequest>} req - Request.
 * @param {typeof fetch} fetchImpl - fetch (mocked in tests).
 * @returns {Promise<object>} Parsed body. Throws with the API's message on non-2xx.
 */
async function send(req, fetchImpl) {
  const res = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body });
  const text = await res.text();
  let body = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  if (!res.ok) throw new Error(`${req.method} ${req.url.replace(API, "")} -> HTTP ${res.status}: ${body?.error?.message ?? text.slice(0, 300)}`);
  return body;
}

/**
 * Status, plan and (when enabled) upload + publish one zip.
 * @param {{ publisherId: string, itemId: string, token: string, zip: Buffer, version: string,
 *   enabled: boolean, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void> }} o
 * @returns {Promise<object>} Outcome: before-status, plan, and what was sent.
 */
export async function publishRelease(o) {
  const fetchImpl = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const before = summarize(await send(buildRequest("status", o), fetchImpl));
  const plan = planPublish(before, o.version);
  if (plan.action !== "publish") return { before, plan, sent: false };
  if (!o.enabled) return { before, plan, sent: false, dryRun: true };
  const up = await send(buildRequest("upload", o), fetchImpl);
  let state = up?.uploadState ?? "IN_PROGRESS";
  for (let i = 0; state === "IN_PROGRESS" && i < 36; i += 1) {
    await sleep(5000);
    state = summarize(await send(buildRequest("status", o), fetchImpl)).lastUpload ?? "IN_PROGRESS";
  }
  if (state !== "SUCCEEDED") throw new Error(`upload did not succeed (state ${state}): ${JSON.stringify(up).slice(0, 300)}`);
  const pub = await send(buildRequest("publish", o), fetchImpl);
  return { before, plan, sent: true, uploadState: state, publishState: pub?.state ?? null, warnings: (pub?.warningInfo?.warnings ?? []).map((w) => `${w.reason}: ${w.description}`) };
}

/**
 * Cancel a pending review (emergency revert), when enabled.
 * @param {{ publisherId: string, itemId: string, token: string, enabled: boolean, fetchImpl?: typeof fetch }} o
 * @returns {Promise<object>} Outcome.
 */
export async function cancelPending(o) {
  const fetchImpl = o.fetchImpl ?? fetch;
  const before = summarize(await send(buildRequest("status", o), fetchImpl));
  if (before.submittedState !== "PENDING_REVIEW") return { before, cancelled: false, reason: "nothing in review" };
  if (!o.enabled) return { before, cancelled: false, dryRun: true };
  await send(buildRequest("cancel", o), fetchImpl);
  return { before, cancelled: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const flag = (name) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const ctx = {
    publisherId: process.env.CWS_PUBLISHER_ID,
    itemId: process.env.CWS_ITEM_ID,
    token: process.env.CWS_ACCESS_TOKEN,
    // The kill switch: only the exact string "true" lets anything change in the store.
    enabled: process.env.CWS_PUBLISH_ENABLED === "true",
  };
  try {
    let out;
    if (cmd === "status") {
      out = summarize(await send(buildRequest("status", ctx), fetch));
    } else if (cmd === "publish") {
      const zipPath = flag("zip");
      const version = flag("version");
      if (!zipPath || !version) throw new Error("publish needs --zip and --version");
      out = await publishRelease({ ...ctx, zip: readFileSync(zipPath), version });
    } else if (cmd === "cancel") {
      out = await cancelPending(ctx);
    } else {
      console.error("usage: cws.mjs status | publish --zip <file> --version <v> [--out <file>] | cancel");
      process.exit(2);
    }
    const text = `${JSON.stringify({ enabled: ctx.enabled, ...out }, null, 2)}\n`;
    if (flag("out")) writeFileSync(flag("out"), text);
    process.stdout.write(text);
  } catch (err) {
    console.error(`cws ${cmd} failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
