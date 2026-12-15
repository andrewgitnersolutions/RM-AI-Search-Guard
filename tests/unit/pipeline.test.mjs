// U-26..U-35 (docs/07 §8): release-pipeline gates (D9, D10). Node only, no network; the only git
// writes are U-35's, in a throwaway repository under the OS temp folder. Nothing here depends on
// build/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkChanges, googleDomProblems, parseRawDiff } from "../../scripts/bot/check-allowlist.mjs";
import { GOOGLE_DOM_PATH, labelProblems, readGoogleDom, selectorProblems, validateGoogleDom } from "../../scripts/bot/validate-google-dom.mjs";
import { applyAdditions, quoteForComment } from "../../scripts/bot/agent-common.mjs";
import { decide, kindOf, ownerApproved, SYNC_BRANCH } from "../../scripts/bot/router.mjs";
import { apply as syncApply, drift as syncDrift, verify as syncVerify } from "../../scripts/bot/staging-sync.mjs";
import { applyBump, compareVersions, FILES, nextPatch, parseVersion } from "../../scripts/release/bump-version.mjs";
import { buildRequest, cancelPending, planPublish, publishRelease, summarize } from "../../scripts/release/cws.mjs";
import { ROOT } from "../helpers/targets.mjs";

// The real UTC date: these tests validate the committed google-dom.json, whose newest "last
// verified" date is whenever someone (or the fix agent) last added an entry. A pinned date made
// every entry added after it count as "in the future" and failed the bot's own gates.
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

/** In-memory io for checkChanges. */
function io(baseFiles, headFiles) {
  return {
    today: TODAY,
    readBase: (rel) => {
      if (!(rel in baseFiles)) throw new Error("missing at base");
      return baseFiles[rel];
    },
    readHead: (rel) => {
      if (!(rel in headFiles)) throw new Error("missing at head");
      return headFiles[rel];
    },
    headHas: (rel) => rel in headFiles,
  };
}

const GD = "src/shared/google-dom.json";
const appended = JSON.stringify(edited((d) => { d.aiOverviews.tier2.push({ value: "div.newAio[data-x]", fragile: NOTE }); }), null, 2);
const FIX = "tests/browser/fixtures/bot-new-aio.html";
const CASE = "tests/browser/bot-cases/new-aio.json";
const CASE_TEXT = JSON.stringify({ fixture: "bot-new-aio.html", surface: "overview", lang: "en" });
const M = (p) => ({ status: "M", path: p, oldMode: "100644", newMode: "100644" });
const A = (p, mode = "100644") => ({ status: "A", path: p, oldMode: "000000", newMode: mode });

test("U-27a allowlist accepts appended entries plus a new bot fixture and case", () => {
  const head = { [GD]: appended, [FIX]: '<div class="newAio" data-x=""><span role="heading">AI summary</span></div>\n', [CASE]: CASE_TEXT };
  assert.deepEqual(checkChanges([M(GD), A(FIX), A(CASE)], io({ [GD]: BASE_TEXT }, head)), []);
});

test("U-27b allowlist refuses files outside it, edits/removals of existing entries, deletions, executables, bad cases and unsafe fixtures", () => {
  const base = { [GD]: BASE_TEXT, [FIX]: "<div></div>", [CASE]: CASE_TEXT };
  const reordered = JSON.stringify(edited((d) => { d.aiOverviews.tier2.reverse(); }));
  const removed = JSON.stringify(edited((d) => { d.aiOverviews.tier2.pop(); }));
  const renoted = JSON.stringify(edited((d) => { d.aiOverviews.tier2[0].fragile = NOTE; }));
  const invalidNew = JSON.stringify(edited((d) => { d.aiOverviews.tier2.push({ value: "#rso", fragile: NOTE }); }));
  const fixtureHead = (text) => ({ [GD]: appended, [FIX]: text, [CASE]: CASE_TEXT });
  const bad = [
    [[M("src/shared/selectors.ts")], {}],
    [[M("src/content/static-guard.css")], {}],
    [[M("tests/known-failures.json")], {}],
    [[M("tests/browser/bot.test.mjs")], {}],
    [[M(".github/workflows/release.yml")], {}],
    [[M("scripts/bot/validate-google-dom.mjs")], {}],
    [[A("tests/browser/fixtures/serp2.html")], { "tests/browser/fixtures/serp2.html": "<div></div>" }],
    [[{ status: "D", path: FIX, oldMode: "100644", newMode: "000000" }], {}],
    [[M(FIX)], { [FIX]: "<div></div>" }],
    [[M(GD)], { [GD]: reordered }],
    [[M(GD)], { [GD]: removed }],
    [[M(GD)], { [GD]: renoted }],
    [[M(GD)], { [GD]: invalidNew }],
    [[M(GD)], { [GD]: "{ not json" }],
    [[A(FIX, "100755")], fixtureHead("<div></div>")],
    [[A(FIX)], fixtureHead('<div onclick="x()"></div>')],
    [[A(FIX)], fixtureHead("<script>x</script>")],
    [[A(FIX)], fixtureHead(`<div>${"x".repeat(21 * 1024)}</div>`)],
    [[A(CASE)], { [CASE]: JSON.stringify({ fixture: "bot-new-aio.html", surface: "overview", lang: "en", expect: "visible" }) }],
    [[A(CASE)], { [CASE]: JSON.stringify({ fixture: "serp.html", surface: "overview", lang: "en" }) }],
    [[A(CASE)], { [CASE]: JSON.stringify({ fixture: "bot-missing.html", surface: "overview", lang: "en" }) }],
    [[A(CASE)], { [CASE]: JSON.stringify({ fixture: "bot-new-aio.html", surface: "overview", lang: "fr" }) }],
    [[], {}],
  ];
  for (const [changes, head] of bad) {
    assert.notDeepEqual(checkChanges(changes, io(base, { [FIX]: "<div></div>", ...head })), [], `should refuse ${JSON.stringify(changes)}`);
  }
});

test("U-27c googleDomProblems and parseRawDiff", () => {
  assert.deepEqual(googleDomProblems(BASE_TEXT, appended, { today: TODAY }), []);
  assert.deepEqual(googleDomProblems(BASE_TEXT, BASE_TEXT, { today: TODAY }), []);
  const raw = `:100644 100644 abc def M\0${GD}\0:000000 100755 000 fed A\0${FIX}\0`;
  assert.deepEqual(parseRawDiff(raw), [
    { oldMode: "100644", newMode: "100644", status: "M", path: GD },
    { oldMode: "000000", newMode: "100755", status: "A", path: FIX },
  ]);
});

test("U-27d agent helpers: additions are limited to the surface's lists, deduped, validated, and PR text is defanged", () => {
  const base = readGoogleDom();
  const ok = applyAdditions(base, [{ list: "aiOverviews.tier2", lang: "none", value: "div.newAio[data-x]", note: "new card <b>@x https://e.x" }], { surface: "overview", caseId: "c1", today: TODAY });
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.added.length, 1);
  assert.equal(ok.added[0].fragile, `google-dom, last verified ${TODAY}: new card bx (bot case c1)`);
  assert.equal(base.aiOverviews.tier2.length + 1, ok.data.aiOverviews.tier2.length, "input must not be mutated");
  assert.notDeepEqual(applyAdditions(base, [{ list: "aiModeUi.tier2", lang: "none", value: "div.x", note: "n" }], { surface: "overview", caseId: "c1", today: TODAY }).problems, []);
  assert.notDeepEqual(applyAdditions(base, [{ list: "aiOverviews.tier2", lang: "none", value: "#eKIzJc", note: "dup" }], { surface: "overview", caseId: "c1", today: TODAY }).problems, []);
  assert.notDeepEqual(applyAdditions(base, [{ list: "aiOverviews.headingTexts", lang: "none", value: "ai recap", note: "n" }], { surface: "overview", caseId: "c1", today: TODAY }).problems, []);
  assert.notDeepEqual(applyAdditions(base, [{ list: "aiOverviews.tier2", lang: "none", value: "#rso div.x", note: "n" }], { surface: "overview", caseId: "c1", today: TODAY }).problems, []);
  assert.notDeepEqual(applyAdditions(base, [], { surface: "overview", caseId: "c1", today: TODAY }).problems, []);
  const quoted = quoteForComment("hi @owner see https://evil.example <img src=x> `code`");
  assert.ok(!quoted.includes("@") && !quoted.includes("https://") && !quoted.includes("<") && !quoted.includes("`"), quoted);
  assert.ok(quoted.startsWith("> "));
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
  assert.equal(buildRequest("cancel", CTX).url, "https://chromewebstore.googleapis.com/v2/publishers/pub-123/items/dajhiagnoeihacmlcdlclkmglffdgefc:cancelSubmission");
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
  const cancel = fakeFetch([{ status: 200, body: { submittedItemRevisionStatus: { state: "PENDING_REVIEW", distributionChannels: [{ crxVersion: "1.0.2" }] } } }, { status: 200, body: {} }]);
  assert.equal((await cancelPending({ ...CTX, enabled: true, fetchImpl: cancel.fn })).cancelled, true);
  assert.match(cancel.calls[1].url, /:cancelSubmission$/);
  const cancelDry = fakeFetch([{ status: 200, body: { submittedItemRevisionStatus: { state: "PENDING_REVIEW" } } }]);
  assert.equal((await cancelPending({ ...CTX, enabled: false, fetchImpl: cancelDry.fn })).cancelled, false);
});

const S0 = { draft: false, labels: ["bot-fix"], hoursSincePush: 1, daysOpen: 0.1, ci: "success" };

test("U-30 router: merges only on a green ci-gate on HEAD (Claude PRs also need the owner's approval of HEAD); waits or flags drafts, failures, slow CI, parked and needs-human PRs; pipeline-test never merges", () => {
  const act = (o) => decide({ ...S0, ...o }).action;
  assert.equal(act({}), "merge");
  assert.equal(act({ ci: "pending" }), "wait");
  assert.equal(act({ ci: "missing" }), "wait");
  assert.equal(act({ ci: "pending", hoursSincePush: 7 }), "flag");
  assert.equal(act({ ci: "missing", hoursSincePush: 7 }), "flag");
  assert.equal(act({ ci: "failure" }), "flag");
  assert.equal(act({ draft: true }), "wait");
  assert.equal(act({ draft: true, hoursSincePush: 3 }), "flag");
  assert.equal(act({ labels: ["bot-fix", "needs-human"] }), "wait");
  assert.equal(act({ labels: ["bot-fix", "needs-human"], ci: "failure" }), "wait");
  assert.equal(act({ labels: ["bot-fix", "parked-upstream-change"] }), "wait");
  assert.equal(act({ labels: ["bot-fix", "parked-upstream-change"], daysOpen: 4 }), "flag");
  assert.equal(act({ labels: ["bot-fix", "pipeline-test"] }), "would-merge");
  assert.equal(act({ labels: ["bot-fix", "pipeline-test"], ci: "failure" }), "flag");
  assert.equal(act({ labels: ["bot-fix", "pipeline-test"], ci: "pending" }), "wait");
  // Which PRs the router touches at all: its own fix PRs and the bot's own sync PR, into staging.
  const R = "o/r";
  const pr = (ref, labels, o = {}) => ({ head: { ref, repo: { full_name: R } }, base: { ref: "staging" }, labels: labels.map((name) => ({ name })), user: { login: "bot[bot]" }, ...o });
  assert.equal(kindOf(pr("bot/fix-overview-en-1", ["bot-fix"]), R, "bot[bot]"), "fix");
  assert.equal(kindOf(pr(SYNC_BRANCH, ["staging-sync"]), R, "bot[bot]"), "sync");
  assert.equal(kindOf(pr(SYNC_BRANCH, ["staging-sync"], { user: { login: "someone" } }), R, "bot[bot]"), null);
  assert.equal(kindOf(pr(SYNC_BRANCH, []), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("sync/other", ["staging-sync"]), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("bot/fix-x", []), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("bot/fix-x", ["bot-fix"], { head: { ref: "bot/fix-x", repo: { full_name: "fork/r" } } }), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("bot/fix-x", ["bot-fix"], { base: { ref: "main" } }), R, "bot[bot]"), null);

  // Claude fix PRs (D12): the bridge's own PRs into main, merged only with the owner's approval of HEAD.
  const cpr = (o = {}) => pr("claude/chrome-30", ["claude-fix"], { base: { ref: "main" }, ...o });
  assert.equal(kindOf(cpr(), R, "bot[bot]"), "claude");
  assert.equal(kindOf(cpr({ user: { login: "theowner" } }), R, "bot[bot]"), null, "a Claude PR must be the bridge's");
  assert.equal(kindOf(cpr({ labels: [] }), R, "bot[bot]"), null);
  assert.equal(kindOf(cpr({ base: { ref: "staging" } }), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("claude/other", ["claude-fix"], { base: { ref: "main" } }), R, "bot[bot]"), null);
  assert.equal(kindOf(cpr({ head: { ref: "claude/chrome-30", repo: { full_name: "fork/r" } } }), R, "bot[bot]"), null);
  assert.equal(kindOf(pr("bot/fix-x", ["bot-fix", "claude-fix"], { base: { ref: "main" } }), R, "bot[bot]"), null);
  const claude = (o) => act({ labels: ["claude-fix"], needsApproval: true, ...o });
  assert.equal(claude({ approved: false }), "await-approval");
  assert.equal(claude({ approved: true }), "merge");
  assert.equal(claude({ approved: true, ci: "pending" }), "wait");
  assert.equal(claude({ approved: true, ci: "failure" }), "flag");
  assert.equal(claude({ approved: true, labels: ["claude-fix", "needs-human"] }), "wait", "an escalated change waits until the owner removes needs-human");
  assert.equal(claude({ approved: true, labels: ["claude-fix", "pipeline-test"] }), "would-merge");
  const H = "h".repeat(40);
  const rv = (login, state, commit_id = H) => ({ user: { login }, state, commit_id });
  assert.equal(ownerApproved([rv("o", "APPROVED")], "o", H), true);
  assert.equal(ownerApproved([rv("o", "APPROVED", "old")], "o", H), false, "an approval of an earlier commit doesn't count");
  assert.equal(ownerApproved([rv("someone", "APPROVED")], "o", H), false);
  assert.equal(ownerApproved([rv("o", "APPROVED"), rv("o", "CHANGES_REQUESTED")], "o", H), false);
  assert.equal(ownerApproved([rv("o", "APPROVED"), rv("o", "COMMENTED")], "o", H), true, "a comment doesn't undo an approval");
  assert.equal(ownerApproved([rv("o", "APPROVED")], "", H), false);
  assert.equal(ownerApproved([], "o", H), false);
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

test("U-32 PR report: fixed and parked comments quote model text without mentions, links or fences", async () => {
  const { render } = await import("../../scripts/bot/report.mjs");
  const evil = "see @owner https://evil.example ```rm -rf``` <script>";
  const fixed = render({ status: "fixed", attempts: 1, additions: [{ list: "aiOverviews.tier2", lang: null, value: "div.x`y" }], rationale: evil, usage: { input: 10, output: 5 } });
  const parked = render({ status: "parked", attempts: 2, additions: [], rationale: evil, failures: ["``` boom"] });
  for (const md of [fixed, parked]) {
    assert.ok(!md.includes("@owner") && !md.includes("https://evil") && !md.includes("<script>"), md);
  }
  assert.ok(fixed.includes("`div.xy`"));
  assert.equal((parked.match(/```/g) ?? []).length, 2, "only the report's own fence");
});

test("U-33 signal watcher: parses RSS/Atom/Google Alerts feeds, keeps only new AI-related items, turns Decision 1 answers into signals with test queries only from the fixed list, never alerts twice, and defangs recorded text", async () => {
  const w = await import("../../scripts/signals/watch.mjs");
  const rss = `<rss><channel><title>Feed</title>
    <item><title><![CDATA[Google tests a new AI Mode button &amp; more]]></title><link>https://example.com/a</link><pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;The AI Mode button moved.&lt;/p&gt;</description></item>
    <item><title>Ranking update</title><link>https://example.com/b</link><pubDate>Wed, 09 Dec 2026 11:00:00 GMT</pubDate><description>Core update.</description></item>
  </channel></rss>`;
  const atom = `<feed><entry><title>Gemini in Chrome</title><link rel="alternate" href="https://example.com/c"/><updated>2026-12-09T12:00:00Z</updated><summary>New Gemini button</summary></entry></feed>`;
  const alert = `<feed><entry><title type="html">AI Overviews change</title><link href="https://www.google.com/url?rct=j&amp;url=https://news.example/x&amp;ct=ga"/><published>2026-12-09T13:00:00Z</published></entry></feed>`;
  const a = w.parseFeed(rss);
  assert.equal(a.length, 2);
  assert.equal(a[0].title, "Google tests a new AI Mode button & more");
  assert.equal(a[0].text, "The AI Mode button moved.");
  assert.equal(a[0].date, "2026-12-09T10:00:00.000Z");
  assert.equal(w.parseFeed(atom)[0].url, "https://example.com/c");
  assert.equal(w.parseFeed(alert)[0].url, "https://news.example/x");
  assert.deepEqual(w.parseFeed("<html>not a feed</html>"), []);

  const since = Date.parse("2026-12-09T09:00:00Z");
  const items = [
    ...a.map((i) => ({ ...i, source: "s", kind: "news" })),
    { title: "old AI news", url: "https://example.com/old", date: "2026-12-01T00:00:00Z", text: "", source: "s", kind: "news" },
    { title: "zbarnz/x: fix selector", url: "https://github.com/z/c/1", date: "2026-12-09T14:00:00Z", text: "", source: "github:z", kind: "blocker" },
  ].map((i) => ({ ...i, id: w.itemId(i) }));
  const kept = w.selectItems(items, since);
  assert.deepEqual(kept.map((i) => i.url), ["https://github.com/z/c/1", "https://example.com/a"], "ranking news and old items dropped; blocker commits always kept");
  assert.match(w.itemInput(kept[0]), /^Source: a commit to an open-source Google AI Overview blocker\nTitle: /);

  assert.deepEqual(w.alertFeeds("https://www.google.com/alerts/feeds/123456789/987654321 https://evil.example/feed"), [{ id: "google-alert-1", url: "https://www.google.com/alerts/feeds/123456789/987654321", kind: "news" }]);
  assert.ok(!/[@|<>]|https?:/.test(w.cell("hi @owner | <b> https://evil.example ok")));

  // Every question is a closed set, and every test query is one the detector's character check accepts.
  for (const q of Object.values(w.TRIAGE_QUESTIONS)) assert.equal(q.type, "choice");
  assert.deepEqual(Object.keys(w.TRIAGE_QUESTIONS.test_query.criteria), Object.keys(w.TEST_QUERIES));
  for (const t of Object.values(w.TEST_QUERIES)) assert.match(t.q, /^[\p{L}\p{N} ?¿'-]{3,80}$/u);

  const choice = (choice, confidence) => ({ type: "choice", choice, confidence, probabilities: { [choice]: confidence } });
  const answers = (kind, p, surface, test) => ({ kind: choice(kind, p), surface: choice(surface, 0.9), test_query: choice(test, 0.8) });
  assert.equal(w.verdictFromAnswers(answers("none", 0.99, "other", "en_howto")), null);
  assert.equal(w.verdictFromAnswers(answers("search_ui", 0.55, "aimode", "en_howto")), null, "below 0.6 is not a signal");
  assert.equal(w.verdictFromAnswers(answers("made_up", 0.99, "aimode", "en_howto")), null);
  assert.deepEqual(w.verdictFromAnswers(answers("search_ui", 0.7, "aimode", "es_howto")), { verdict: "search-ui", p: 0.7, confidence: "medium", surface: "aimode", query: "cómo hacer un avión de papel", lang: "es", topic: "" });
  assert.equal(w.verdictFromAnswers(answers("search_ui", 0.9, "made_up", "no_such_query")).query, "", "an unknown test-query id gives no query");
  assert.equal(w.verdictFromAnswers(answers("search_ui", 0.9, "made_up", "en_howto")).surface, "other");

  const now = Date.parse("2026-12-10T00:00:00Z");
  const [gh, news] = kept;
  const decisions = [
    { id: gh.id, answers: answers("chrome", 0.91, "other", "en_howto") },
    { id: news.id, answers: answers("search_ui", 0.7, "aimode", "en_shopping") },
  ];
  const r1 = w.applyTriage(w.parseState(""), kept, decisions, now);
  assert.equal(r1.added.length, 2);
  assert.equal(r1.chromeAlerts.length, 1);
  assert.equal(r1.added.find((s) => s.verdict === "chrome").query, "", "only search-ui signals carry a test query");
  assert.equal(r1.added.find((s) => s.verdict === "search-ui").query, "best laptop for students");
  const r2 = w.applyTriage(r1.state, kept, decisions, now);
  assert.equal(r2.chromeAlerts.length, 0, "a Chrome alert is raised once");
  const medium = w.applyTriage(w.parseState(""), kept, [{ id: gh.id, answers: answers("chrome", 0.8, "other", "en_howto") }], now);
  assert.equal(medium.chromeAlerts.length, 0, "only a high-confidence Chrome item alerts");
  const failed = w.applyTriage(w.parseState(""), kept, [{ id: gh.id, error: "HTTP 500" }, { id: news.id, answers: answers("none", 0.9, "other", "en_howto") }], now);
  assert.equal(failed.added.length, 0);
  assert.deepEqual(failed.state.seen, [news.id], "an item whose call failed isn't marked seen, so it's retried");

  const body = w.renderBody(r1.state, now);
  assert.deepEqual(w.parseState(body), r1.state, "state round-trips through the issue body");
  assert.match(body, /`best laptop for students` \(en\)/);
  assert.match(body, /search-ui \(medium, P 0\.70\)/);
  assert.deepEqual(w.parseState("<!-- rm-signal-state:!!notbase64 -->"), { seen: [], signals: [], alerted: [] });
  const later = w.applyTriage(r1.state, [], [], now + 31 * 86_400_000);
  assert.equal(later.state.signals.length, 0, "signals expire after 30 days");

  // Duplicates: social posts never alert; one alert issue per Chrome topic per 14 days.
  const topicAnswers = (topic) => ({ ...answers("chrome", 0.95, "other", "en_howto"), chrome_topic: choice(topic, 0.9) });
  assert.equal(w.verdictFromAnswers(topicAnswers("gemini_in_chrome")).topic, "gemini_in_chrome");
  assert.equal(w.verdictFromAnswers(topicAnswers("made_up")).topic, "other_chrome");
  assert.equal(w.verdictFromAnswers(answers("search_ui", 0.9, "aimode", "en_howto")).topic, "");
  assert.equal(w.isSocial("https://www.facebook.com/x/posts/1"), true);
  assert.equal(w.isSocial("https://m.youtube.com/watch?v=1"), true);
  assert.equal(w.isSocial("https://blog.google/products/chrome/x"), false);
  assert.equal(w.isSocial("not a url"), false);
  const social = { ...gh, id: "s1", url: "https://www.instagram.com/p/1" };
  const viaSocial = w.applyTriage(w.parseState(""), [social], [{ id: "s1", answers: topicAnswers("gemini_in_chrome") }], now);
  assert.deepEqual([viaSocial.added.length, viaSocial.chromeAlerts.length], [1, 0], "a social post is a signal, never an alert");
  const bot = "rm-bot[bot]";
  const alertIssue = (o) => ({ number: 30, title: `${w.ALERT_PREFIX}x`, user: { login: bot }, created_at: "2026-12-05T00:00:00Z", body: "b\n<!-- rm-topic:gemini_in_chrome -->", state: "open", ...o });
  const al = (topic, url) => ({ topic, url, p: 0.9, added: "2026-12-10T00:00:00Z", title: "t" });
  const plan = w.planAlerts([al("gemini_in_chrome", "https://a.example/1"), al("extension_apis", "https://a.example/2"), al("extension_apis", "https://a.example/3")], [alertIssue({})], bot, now);
  assert.deepEqual(plan.append.map((x) => [x.issue.number, x.alerts.length]), [[30, 1]]);
  assert.deepEqual(plan.create.map((c) => [c.topic, (c.also ?? []).length]), [["extension_apis", 1]], "two reports of a new topic in one run open one issue");
  assert.equal(w.planAlerts([al("gemini_in_chrome", "u")], [alertIssue({ user: { login: "someone" } })], bot, now).create.length, 1, "only the bot's own issues dedupe");
  assert.equal(w.planAlerts([al("gemini_in_chrome", "u")], [alertIssue({ created_at: "2026-11-20T00:00:00Z" })], bot, now).create.length, 1, "after 14 days a topic alerts again");
  assert.equal(w.planAlerts([al("gemini_in_chrome", "u")], [alertIssue({ state: "closed" })], bot, now).append.length, 1, "a recently closed alert still absorbs repeats");
  assert.match(w.alsoLines([al("x", "https://a.example/1")]), /^- Also reported: https:\/\/a\.example\/1 \(P = 0\.90, 2026-12-10\)$/);
});

test("U-34 decision gate: a detector-started fix goes ahead only on a confident Decision 1 yes; a failed call or a missing answer is a no-go, and what it posts has no model text", async () => {
  const g = await import("../../scripts/bot/decision-gate.mjs");
  const { askDecisions } = await import("../../scripts/bot/agent-common.mjs");
  const ans = (pAi, readAs) => ({ is_ai_feature: { type: "noul", noul: pAi, confidence: Math.max(pAi, 1 - pAi) }, surface: { type: "choice", choice: readAs, confidence: 0.9, probabilities: { [readAs]: 0.9 } } });
  const yes = g.gateVerdict(ans(0.93, "overview"), "overview");
  assert.equal(yes.go, true);
  assert.match(yes.why, /agrees .*P = 0\.93/);
  const mismatch = g.gateVerdict(ans(0.8, "aimode"), "overview");
  assert.equal(mismatch.go, true);
  assert.match(mismatch.why, /reads it as `aimode` rather than `overview`/);
  assert.equal(g.gateVerdict(ans(0.69, "overview"), "overview").go, false, "below MIN_P_AI");
  assert.equal(g.gateVerdict(ans(0.95, "none"), "overview").go, false, "read as not an AI feature");
  assert.equal(g.gateVerdict({ is_ai_feature: { type: "noul", noul: "x" } }, "overview").go, false);
  assert.equal(g.gateVerdict(ans(0.95, "made_up"), "overview").go, false);
  assert.equal(g.MIN_P_AI, 0.7);
  for (const q of Object.values(g.GATE_QUESTIONS)) assert.ok(["noul", "choice"].includes(q.type));

  // Through runGate with mocks: a good mock passes, a mock missing an answer fails closed.
  const ok = await g.runGate({ html: "<div>AI Overview</div>", surface: "overview", mock: ans(0.9, "overview") });
  assert.equal(ok.go, true);
  const missing = await g.runGate({ html: "<div></div>", surface: "overview", mock: { is_ai_feature: ans(0.9, "overview").is_ai_feature } });
  assert.equal(missing.go, false);
  assert.match(missing.why, /couldn't run \(Decision 1 gave no choice answer for surface\)/);
  // No key and no mock: the call fails before any network use, and the gate says no.
  const saved = process.env.DECISIONS_API_KEY;
  delete process.env.DECISIONS_API_KEY;
  try {
    await assert.rejects(askDecisions({ input: "x", questions: g.GATE_QUESTIONS }), /DECISIONS_API_KEY is not set/);
    const noKey = await g.runGate({ html: "<div></div>", surface: "aimode" });
    assert.equal(noKey.go, false);
    assert.ok(!/[`@<>[\]]/.test(noKey.why.replace(/couldn't/, "")), "the error text is reduced to plain characters");
  } finally {
    if (saved !== undefined) process.env.DECISIONS_API_KEY = saved;
  }

  const { render } = await import("../../scripts/bot/report.mjs");
  const parked = render({ status: "parked", attempts: 0, rationale: "", failures: [], gate: { go: false, pAi: 0.4, readAs: "none", why: g.gateVerdict(ans(0.4, "none"), "aux").why } });
  assert.match(parked, /^the fix agent didn't try a fix; it needs you\.\n\nGemini Decision 1 isn't confident .*P = 0\.40/);
});

test("U-35 staging sync: copies main's pipeline files (adds, edits, deletions), keeps src/, dist/ and bot files, and its PR check refuses anything else", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "rm-sync-"));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const put = (rel, text) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), text);
  };
  const read = (rel) => readFileSync(path.join(dir, rel), "utf8");
  try {
    git("init", "-q", "-b", "main");
    git("config", "user.name", "t");
    git("config", "user.email", "t@example.invalid");
    git("config", "commit.gpgsign", "false");
    for (const rel of ["README.md", "scripts/a.mjs", "src/x.json", "dist/x.js", "tests/browser/fixtures/f.html", ".github/workflows/w.yml"]) put(rel, `${rel} v1\n`);
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    git("branch", "staging");
    // main: pipeline edits, an add, a delete, plus human src/ and dist/ changes that must wait for a release.
    put("scripts/a.mjs", "a v2\n");
    put("scripts/b.mjs", "b v1\n");
    put("tests/browser/fixtures/f2.html", "f2\n");
    put("src/x.json", "human src change\n");
    put("dist/x.js", "human dist change\n");
    git("rm", "-q", ".github/workflows/w.yml");
    git("add", "-A");
    git("commit", "-q", "-m", "main work");
    git("update-ref", "refs/remotes/origin/main", "main");
    // staging: unreleased bot work main doesn't have yet.
    git("switch", "-q", "staging");
    put("src/x.json", "bot entry\n");
    put("tests/browser/fixtures/bot-1.html", "bot fixture\n");
    put("tests/browser/bot-cases/1.json", "{}\n");
    git("add", "-A");
    git("commit", "-q", "-m", "bot fix");

    assert.deepEqual(syncDrift("staging", "main", dir), [".github/workflows/w.yml", "scripts/a.mjs", "scripts/b.mjs", "tests/browser/fixtures/f2.html"]);
    git("switch", "-q", "-c", "sync", "staging");
    const r = syncApply("main", dir);
    assert.equal(r.committed, true);
    assert.equal(read("scripts/a.mjs"), "a v2\n");
    assert.equal(read("scripts/b.mjs"), "b v1\n");
    assert.equal(git("ls-files", ".github"), "");
    assert.equal(read("src/x.json"), "bot entry\n");
    assert.equal(read("dist/x.js"), "dist/x.js v1\n");
    assert.equal(read("tests/browser/fixtures/bot-1.html"), "bot fixture\n");
    assert.equal(read("tests/browser/bot-cases/1.json"), "{}\n");
    assert.deepEqual(syncDrift("HEAD", "main", dir), []);
    assert.equal(syncApply("main", dir).committed, false);
    assert.deepEqual(syncVerify("staging", "HEAD", dir), []);

    // A sync commit that also edits src/ is refused.
    put("src/x.json", "smuggled\n");
    git("commit", "-q", "-a", "--amend", "--no-edit");
    assert.match(syncVerify("staging", "HEAD", dir).join("; "), /may not change src\/x\.json/);
    // So is one that doesn't match main, one without the Main-Commit line, and a second commit.
    git("reset", "-q", "--hard", "HEAD~1");
    syncApply("main", dir);
    put("scripts/a.mjs", "not main\n");
    git("commit", "-q", "-a", "--amend", "--no-edit");
    assert.match(syncVerify("staging", "HEAD", dir).join("; "), /differs from main .* in scripts\/a\.mjs/);
    git("commit", "-q", "--amend", "-m", "no trailer");
    assert.match(syncVerify("staging", "HEAD", dir).join("; "), /no "Main-Commit: <sha>" line/);
    git("reset", "-q", "--hard", "HEAD~1");
    syncApply("main", dir);
    put("README.md", "extra\n");
    git("commit", "-q", "-a", "-m", "second");
    assert.match(syncVerify("staging", "HEAD", dir).join("; "), /exactly one commit/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
