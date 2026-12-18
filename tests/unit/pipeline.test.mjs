// U-26, U-28, U-29, U-31, U-36 (docs/07 §8): release gates. Node only, no network, no git writes.
// Nothing here depends on build/.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { GOOGLE_DOM_PATH, labelProblems, readGoogleDom, selectorProblems, validateGoogleDom } from "../../scripts/validate-google-dom.mjs";
import { applyBump, compareVersions, FILES, nextPatch, parseVersion } from "../../scripts/release/bump-version.mjs";
import { versionProblems } from "../../scripts/release/check-version.mjs";
import { buildRequest, planPublish, publishRelease, summarize } from "../../scripts/release/cws.mjs";
import { ROOT } from "../helpers/targets.mjs";

// The real UTC date: these tests validate the committed google-dom.json, whose newest "last
// verified" date is whenever someone last added an entry. A pinned date would make every entry
// added after it count as "in the future".
const TODAY = new Date().toISOString().slice(0, 10);
const FUTURE = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 30 * 8.64e7).toISOString().slice(0, 10);
const BASE_TEXT = readFileSync(GOOGLE_DOM_PATH, "utf8");

/** Copy of the committed google-dom.json with fn applied. */
function edited(fn) {
  const data = JSON.parse(BASE_TEXT);
  fn(data);
  return data;
}

const NOTE = `google-dom, last verified ${TODAY}: synthetic test entry`;

test("U-26a the committed google-dom.json is valid", () => {
  assert.deepEqual(validateGoogleDom(readGoogleDom(), { today: TODAY }), []);
});

test("U-26b selectors: refuses bare tags, *, commas, protected landmarks, search inputs, pseudo-elements, unknown pseudo-classes, escapes and nested :not()", () => {
  const bad = [
    "div", "span > a", "*", "div.x *", "div.a, div.b", "#rso", "#rso > div.x", "#search div.x", "#center_col .x", "form.x",
    '[name="q"]', "textarea.x", "input.x", "main.x", "body .x", "h3.x", "div.x:has(h3)", "div.x::before", "div.x:hover",
    ":root .x", ".x:scope", "div.x\\3a", "div.x /* c */", "div.x{}", "div:not(:not(#search))", "div:is(#rso)",
    '[role="search"] .x', "[role=search] div.x", '[ROLE="Search"] .x', "a".repeat(201), " .x", '[data-x="unbalanced]', "div.x)",
  ];
  for (const sel of bad) assert.notDeepEqual(selectorProblems(sel), [], `should refuse ${JSON.stringify(sel)}`);
  const good = [
    "#eKIzJc", "div.YzCcne[data-mcpr]", 'button[jsname="B6rgad"]', '[aria-label*="Ask anything" i]:not([name="q"])',
    'div[data-x="a,b*c"]', '[aria-label="sign-up form main ai"]', "g-section-with-header.x > div[data-attrid]", "div.x:nth-child(2)", 'a[href*="labs.google.com"]',
  ];
  for (const sel of good) assert.deepEqual(selectorProblems(sel), [], `should accept ${JSON.stringify(sel)}`);
});

test("U-26c labels: lowercase, 3-60 chars (markers 6+), must say ai/ia, never core Google UI", () => {
  for (const [label, kind, lang] of [["all", "label", "en"], ["images", "label", "en"], ["ai", "label", "en"], ["AI Mode", "label", "en"], ["chat", "label", "en"], ["modo  ia", "label", "es"], ["ia", "marker", "es"], ["ai mode <b>", "label", "en"], ["más", "label", "es"]]) {
    assert.notDeepEqual(labelProblems(label, kind, lang), [], `should refuse ${label}`);
  }
  for (const [label, kind, lang] of [["ai mode", "label", "en"], ["modo ia", "label", "es"], ["ai-generated", "marker", "en"], ["visión general creada por ia", "marker", "es"]]) {
    assert.deepEqual(labelProblems(label, kind, lang), [], `should accept ${label}`);
  }
});

test("U-26d shape: refuses new groups, lists, languages, extra entry keys, duplicates, bad or future dates", () => {
  const cases = [
    edited((d) => { d.extra = {}; }),
    edited((d) => { d.aiOverviews.newList = []; }),
    edited((d) => { d.aiModeUi.exactTexts.fr = []; }),
    edited((d) => { d.aiOverviews.tier2.push({ value: "#abc", fragile: NOTE, why: "x" }); }),
    edited((d) => { d.aiOverviews.tier2.push({ value: "#eKIzJc", fragile: NOTE }); }),
    edited((d) => { d.aiOverviews.tier2.push({ value: "#abc", fragile: "google-dom, last verified 2026-13-40: x y z" }); }),
    edited((d) => { d.aiOverviews.tier2.push({ value: "#abc", fragile: `google-dom, last verified ${FUTURE}: future` }); }),
    edited((d) => { d.aiOverviews.tier2.push({ value: "#abc", fragile: "verified today" }); }),
    edited((d) => { d.schemaVersion = 2; }),
  ];
  for (const data of cases) assert.notDeepEqual(validateGoogleDom(data, { today: TODAY }), []);
  assert.deepEqual(validateGoogleDom(edited((d) => { d.aiOverviews.tier2.push({ value: "div.newAio[data-x]", fragile: NOTE }); }), { today: TODAY }), []);
});

test("U-28 bump-version: Chrome version rules, patch bump, and all four files move together", () => {
  assert.deepEqual(parseVersion("1.0.1"), [1, 0, 1]);
  for (const bad of ["", "1.0.01", "1..0", "1.0.0.0.0", "65536", "0", "v1.0", "1.0-beta"]) assert.throws(() => parseVersion(bad), `should reject ${bad}`);
  assert.equal(nextPatch("1.0.1"), "1.0.2");
  assert.equal(nextPatch("1.2"), "1.2.1");
  assert.equal(nextPatch("2.3.4.5"), "2.3.5");
  assert.throws(() => nextPatch("1.0.65535"));
  assert.ok(compareVersions("1.0.10", "1.0.9") > 0);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
  const files = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, readFileSync(path.join(ROOT, rel), "utf8")]));
  const from = JSON.parse(files.manifest).version;
  const to = nextPatch(from);
  const res = applyBump(files, to);
  assert.equal(JSON.parse(res.files.manifest).version, to);
  assert.equal(JSON.parse(res.files.pkg).version, to);
  const lock = JSON.parse(res.files.lock);
  assert.equal(lock.version, to);
  assert.equal(lock.packages[""].version, to);
  assert.ok(res.files.options.includes(`>v${to}<`));
  // Only the version strings change.
  assert.equal(res.files.manifest.replace(to, from), files.manifest);
  assert.throws(() => applyBump(files, from), /not higher/);
  assert.throws(() => applyBump({ ...files, pkg: files.pkg.replace(`"version": "${from}"`, '"version": "9.9.9"') }, to), /disagrees/);
});

/** fetch stub that replays canned responses and records requests. */
function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const next = responses.shift();
    if (!next) throw new Error(`unexpected request ${init.method} ${url}`);
    return { ok: next.status < 300, status: next.status, text: async () => JSON.stringify(next.body) };
  };
  return { fn, calls };
}

const CTX = { publisherId: "pub-123", itemId: "dajhiagnoeihacmlcdlclkmglffdgefc", token: "tkn" };
const live = (v) => ({ publishedItemRevisionStatus: { state: "PUBLISHED", distributionChannels: [{ deployPercentage: 100, crxVersion: v }] } });

test("U-29a CWS v2 requests: exact URLs, methods, auth and publish body; refuses bad ids", () => {
  const zip = Buffer.from("PK");
  assert.deepEqual(buildRequest("status", CTX), { method: "GET", url: "https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/dajhiagnoeihacmlcdlclkmglffdgefc:fetchStatus", headers: { Authorization: "Bearer tkn" } });
  const up = buildRequest("upload", { ...CTX, zip });
  assert.equal(up.url, "https://chromewebstore.googleapis.com/upload/v2/publishers/pub-123/items/dajhiagnoeihacmlcdlclkmglffdgefc:upload");
  assert.equal(up.method, "POST");
  assert.equal(up.body, zip);
  const pub = buildRequest("publish", CTX);
  assert.equal(pub.url, "https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/dajhiagnoeihacmlcdlclkmglffdgefc:publish");
  assert.deepEqual(JSON.parse(pub.body), { publishType: "DEFAULT_PUBLISH", blockOnWarnings: false });
  assert.throws(() => buildRequest("cancel", CTX), /unknown operation/);
  assert.throws(() => buildRequest("status", { ...CTX, itemId: "x" }));
  assert.throws(() => buildRequest("status", { ...CTX, publisherId: "" }));
  assert.throws(() => buildRequest("status", { ...CTX, token: "" }));
  assert.throws(() => buildRequest("upload", CTX));
});

test("U-29b publish plan: never downgrades, waits behind a pending review, refuses taken-down/staged/rejected", () => {
  const st = (s) => summarize(s);
  assert.equal(planPublish(st(live("1.0.1")), "1.0.2").action, "publish");
  assert.equal(planPublish(st({}), "1.0.2").action, "publish");
  assert.equal(planPublish(st(live("1.0.2")), "1.0.2").action, "noop");
  assert.equal(planPublish(st(live("1.0.3")), "1.0.2").action, "noop");
  assert.equal(planPublish(st({ ...live("1.0.1"), submittedItemRevisionStatus: { state: "PENDING_REVIEW", distributionChannels: [{ crxVersion: "1.0.2" }] } }), "1.0.2").action, "noop");
  assert.equal(planPublish(st({ ...live("1.0.1"), submittedItemRevisionStatus: { state: "PENDING_REVIEW", distributionChannels: [{ crxVersion: "1.0.2" }] } }), "1.0.3").action, "queue");
  assert.equal(planPublish(st({ ...live("1.0.1"), submittedItemRevisionStatus: { state: "STAGED", distributionChannels: [{ crxVersion: "1.0.2" }] } }), "1.0.3").action, "refuse");
  assert.equal(planPublish(st({ ...live("1.0.1"), submittedItemRevisionStatus: { state: "REJECTED", distributionChannels: [{ crxVersion: "1.0.2" }] } }), "1.0.2").action, "refuse");
  assert.equal(planPublish(st({ ...live("1.0.1"), submittedItemRevisionStatus: { state: "REJECTED", distributionChannels: [{ crxVersion: "1.0.2" }] } }), "1.0.3").action, "publish");
  assert.equal(planPublish(st({ ...live("1.0.1"), takenDown: true }), "1.0.3").action, "refuse");
});

test("U-29c kill switch: disabled runs fetchStatus only; enabled uploads, polls and publishes the same bytes", async () => {
  const zip = Buffer.from("PK\u0003\u0004zip");
  const dry = fakeFetch([{ status: 200, body: live("1.0.1") }]);
  const r1 = await publishRelease({ ...CTX, zip, version: "1.0.2", enabled: false, fetchImpl: dry.fn });
  assert.equal(r1.dryRun, true);
  assert.equal(dry.calls.length, 1);
  assert.match(dry.calls[0].url, /:fetchStatus$/);
  const real = fakeFetch([
    { status: 200, body: live("1.0.1") },
    { status: 200, body: { uploadState: "IN_PROGRESS" } },
    { status: 200, body: { ...live("1.0.1"), lastAsyncUploadState: "SUCCEEDED" } },
    { status: 200, body: { state: "PENDING_REVIEW", warningInfo: { warnings: [{ reason: "W1", description: "d" }] } } },
  ]);
  const r2 = await publishRelease({ ...CTX, zip, version: "1.0.2", enabled: true, fetchImpl: real.fn, sleep: async () => {} });
  assert.deepEqual(real.calls.map((c) => `${c.method} ${c.url.split(":").at(-1)}`), ["GET fetchStatus", "POST upload", "GET fetchStatus", "POST publish"]);
  assert.equal(real.calls[1].body, zip, "the uploaded bytes must be the release zip");
  assert.equal(r2.publishState, "PENDING_REVIEW");
  assert.deepEqual(r2.warnings, ["W1: d"]);
  const failed = fakeFetch([{ status: 200, body: live("1.0.1") }, { status: 200, body: { uploadState: "FAILED" } }]);
  await assert.rejects(publishRelease({ ...CTX, zip, version: "1.0.2", enabled: true, fetchImpl: failed.fn, sleep: async () => {} }), /upload did not succeed/);
  const http = fakeFetch([{ status: 403, body: { error: { message: "denied" } } }]);
  await assert.rejects(publishRelease({ ...CTX, zip, version: "1.0.2", enabled: true, fetchImpl: http.fn }), /HTTP 403: denied/);
  const queued = fakeFetch([{ status: 200, body: { ...live("1.0.1"), submittedItemRevisionStatus: { state: "PENDING_REVIEW", distributionChannels: [{ crxVersion: "1.0.2" }] } } }]);
  const r3 = await publishRelease({ ...CTX, zip, version: "1.0.3", enabled: true, fetchImpl: queued.fn });
  assert.equal(r3.plan.action, "queue");
  assert.equal(queued.calls.length, 1);
});

test("U-31 store sync: marks live once, reports rejections once, never submits during a review or below the live version", async () => {
  const { syncAction } = await import("../../scripts/release/store-sync.mjs");
  const st = (o) => ({ published: "1.0.1", submitted: null, submittedState: null, takenDown: false, ...o });
  assert.equal(syncAction(st({ published: "1.0.2" }), "1.0.2", null).action, "mark-live");
  assert.equal(syncAction(st({ published: "1.0.2" }), "1.0.2", "success").action, "none");
  assert.equal(syncAction(st({ published: "1.0.3" }), "1.0.2", null).action, "mark-live");
  assert.equal(syncAction(st({ submitted: "1.0.2", submittedState: "PENDING_REVIEW" }), "1.0.2", null).action, "wait");
  assert.equal(syncAction(st({ submitted: "1.0.2", submittedState: "PENDING_REVIEW" }), "1.0.3", null).action, "wait");
  assert.equal(syncAction(st({ submitted: "1.0.2", submittedState: "REJECTED" }), "1.0.2", null).action, "mark-rejected");
  assert.equal(syncAction(st({ submitted: "1.0.2", submittedState: "REJECTED" }), "1.0.2", "failure").action, "none");
  assert.equal(syncAction(st({ submitted: "1.0.2", submittedState: "REJECTED" }), "1.0.3", null).action, "submit");
  assert.equal(syncAction(st({}), "1.0.2", null).action, "submit");
  assert.equal(syncAction(st({ submittedState: "STAGED" }), "1.0.2", null).action, "wait");
  assert.equal(syncAction(st({ takenDown: true }), "1.0.2", null).action, "taken-down");
});

test("U-36 version gate: a PR that changes dist/ must raise the version; others may keep it; it never goes down", () => {
  assert.deepEqual(versionProblems({ distChanged: false, baseVersion: "1.0.1", headVersion: "1.0.1" }), []);
  assert.deepEqual(versionProblems({ distChanged: true, baseVersion: "1.0.1", headVersion: "1.0.2" }), []);
  assert.deepEqual(versionProblems({ distChanged: false, baseVersion: "1.0.1", headVersion: "1.1" }), []);
  assert.match(versionProblems({ distChanged: true, baseVersion: "1.0.1", headVersion: "1.0.1" })[0], /npm run bump/);
  assert.match(versionProblems({ distChanged: true, baseVersion: "1.0.1", headVersion: "1.0.1.0" })[0], /npm run bump/);
  assert.match(versionProblems({ distChanged: false, baseVersion: "1.0.2", headVersion: "1.0.1" })[0], /went down/);
  assert.equal(versionProblems({ distChanged: true, baseVersion: "1.0.1", headVersion: "v1.0.2" }).length, 1, "a malformed version fails closed");
});
