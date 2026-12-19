// U-05, U-06, U-07 (docs/07 §6.2): DNR rule building and redirect simulation, plus X-04, a
// self-check of the simulator's matching rules (not in docs/07; it tests the harness, not a build).
import assert from "node:assert/strict";
import { test } from "node:test";
import { simulate } from "../helpers/dnr-sim.mjs";
import { loadContentScript } from "../helpers/content-harness.mjs";
import { equivalent, plain } from "../helpers/equivalence.mjs";
import { loadServiceWorker } from "../helpers/sw-harness.mjs";

const BASE = { masterEnabled: true, hideAiOverviews: true, hideAiModeUi: true, hideAuxiliaryAiFeatures: true };

/** Build rules for a toggle combination inside the worker realm. */
function rulesFor(sw, block, force, master = true) {
  return plain(sw.ctx.buildDynamicRules({ ...BASE, masterEnabled: master, blockAiModeNavigation: block, forceWebOnlySearch: force }));
}

equivalent("U-05", "DNR rules for blockAiModeNavigation × forceWebOnlySearch; masterEnabled:false → []", (target) => {
  const sw = loadServiceWorker(target);
  const ids = (rules) => rules.map((r) => r.id);
  const out = {
    both: rulesFor(sw, true, true),
    blockOnly: rulesFor(sw, true, false),
    forceOnly: rulesFor(sw, false, true),
    neither: rulesFor(sw, false, false),
    masterOff: rulesFor(sw, true, true, false),
  };
  assert.deepEqual(ids(out.both), [101, 102, 110, 111, 112, 120, 122, 123, 121, 130]);
  assert.deepEqual(ids(out.blockOnly), [101, 102, 110, 111, 112]);
  assert.deepEqual(ids(out.forceOnly), [120, 122, 123, 121, 130]);
  assert.deepEqual(ids(out.neither), []);
  assert.deepEqual(out.masterOff, []);
  for (const r of out.both) {
    const expectedTypes = r.id <= 112 ? ["main_frame", "sub_frame"] : ["main_frame"];
    assert.deepEqual(r.condition.resourceTypes, expectedTypes);
  }
  return out;
});

const URLS = [
  "https://www.google.com/search?q=x&udm=50",
  "https://google.com/search?q=x&udm=50&aep=1",
  "https://www.google.com/search?q=x&sourceid=chrome&udm=50",
  "https://www.google.com/search?udm=50&q=x&sourceid=chrome",
  "https://www.google.com/ai",
  "https://www.google.com/aimode?q=x",
  "https://www.google.com/search?q=x",
  "https://www.google.com/search?q=x&udm=2",
  "https://www.google.com/search?q=x&tbm=nws",
  "https://www.google.com/search?q=x&udm=14",
];

equivalent("U-06", "redirect simulation: AI Mode → Web/clean results, omnibox marker, /ai → /, /aimode?q= keeps the search (BP-19), other tabs untouched, ≤2 hops", (target) => {
  const sw = loadServiceWorker(target);
  const out = {};
  for (const [label, force] of [["force", true], ["noForce", false]]) {
    const rules = rulesFor(sw, true, force);
    out[label] = Object.fromEntries(URLS.map((u) => [u, simulate(rules, u)]));
  }
  const f = out.force;
  assert.match(f[URLS[0]].url, /[?&]udm=14(&|#|$)/);
  assert.ok(f[URLS[2]].url.endsWith("#rm_sg_omnibox"));
  assert.ok(f[URLS[3]].url.endsWith("#rm_sg_omnibox"));
  assert.equal(f[URLS[4]].url, "https://www.google.com/#rm_sg_aimode");
  assert.equal(f[URLS[5]].url, "https://www.google.com/search?q=x&udm=14#rm_sg_aimode");
  assert.match(f[URLS[6]].url, /[?&]udm=14/);
  assert.equal(f[URLS[7]].url, URLS[7]);
  assert.equal(f[URLS[8]].url, URLS[8]);
  assert.doesNotMatch(out.noForce[URLS[0]].url, /udm=/);
  for (const mode of Object.values(out)) for (const r of Object.values(mode)) assert.ok(r.hops <= 2, `loop or >2 hops: ${JSON.stringify(r)}`);
  return out;
});

equivalent("U-06b", "DNR handles /webhp, root /?, percent-encoded udm=%35%30, and empty udm= without bypassing udm=14", (target) => {
  const sw = loadServiceWorker(target);
  const forceRules = rulesFor(sw, true, true);
  const noForceRules = rulesFor(sw, true, false);
  const webhp = simulate(forceRules, "https://www.google.com/webhp?q=x&udm=50");
  const rootSearch = simulate(forceRules, "https://www.google.com/?q=x&udm=50");
  const encoded = simulate(forceRules, "https://www.google.com/search?q=x&udm=%35%30");
  const paddedEncodedWebhp = simulate(forceRules, "https://www.google.com/webhp?q=x&udm=0%35%30");
  const paddedEncodedNoForce = simulate(noForceRules, "https://www.google.com/webhp?q=x&udm=0%35%30");
  const fullEncodedPadded = simulate(noForceRules, "https://www.google.com/search?q=x&udm=%30%35%30");
  const emptyUdm = simulate(forceRules, "https://www.google.com/search?q=x&udm=");
  const homeHl = simulate(forceRules, "https://www.google.com/?hl=en");
  const webhpNoForce = simulate(noForceRules, "https://www.google.com/webhp?q=x&udm=50");
  assert.equal(webhp.url, "https://www.google.com/search?q=x&udm=14#rm_sg_aimode");
  assert.equal(rootSearch.url, "https://www.google.com/search?q=x&udm=14#rm_sg_aimode");
  assert.equal(encoded.url, "https://www.google.com/search?q=x&udm=14#rm_sg_aimode");
  assert.equal(paddedEncodedWebhp.url, "https://www.google.com/search?q=x&udm=14#rm_sg_aimode");
  assert.equal(paddedEncodedNoForce.url, "https://www.google.com/search?q=x#rm_sg_aimode");
  assert.equal(fullEncodedPadded.url, "https://www.google.com/search?q=x#rm_sg_aimode");
  assert.equal(emptyUdm.url, "https://www.google.com/search?q=x&udm=14");
  assert.equal(homeHl.url, "https://www.google.com/?hl=en");
  assert.equal(webhpNoForce.url, "https://www.google.com/search?q=x#rm_sg_aimode");
  return { webhp, rootSearch, encoded, paddedEncodedWebhp, paddedEncodedNoForce, fullEncodedPadded, emptyUdm, homeHl, webhpNoForce };
});

equivalent("U-19", "BP-19: /ai and /aimode with a query keep the search on /search (marker, udm cleaned); without one → homepage; ≤2 hops", (target) => {
  const sw = loadServiceWorker(target);
  const cases = {
    "https://www.google.com/aimode?q=fractions": ["https://www.google.com/search?q=fractions&udm=14#rm_sg_aimode", "https://www.google.com/search?q=fractions#rm_sg_aimode"],
    "https://google.com/ai?q=fractions&udm=50&aep=1": ["https://google.com/search?q=fractions&udm=14#rm_sg_aimode", "https://google.com/search?q=fractions#rm_sg_aimode"],
    "https://www.google.com/aimode/session?hl=en&q=photosynthesis": ["https://www.google.com/search?hl=en&q=photosynthesis&udm=14#rm_sg_aimode", "https://www.google.com/search?hl=en&q=photosynthesis#rm_sg_aimode"],
    "https://www.google.com/ai": ["https://www.google.com/#rm_sg_aimode", "https://www.google.com/#rm_sg_aimode"],
    "https://www.google.com/aimode?q=": ["https://www.google.com/#rm_sg_aimode", "https://www.google.com/#rm_sg_aimode"],
    "https://www.google.com/aimode?hl=en": ["https://www.google.com/#rm_sg_aimode", "https://www.google.com/#rm_sg_aimode"],
    "https://www.google.com/aimode?q=&q=fractions": ["https://www.google.com/search?q=&q=fractions&udm=14#rm_sg_aimode", "https://www.google.com/search?q=&q=fractions#rm_sg_aimode"],
  };
  const out = {};
  for (const [label, force, idx] of [["force", true, 0], ["noForce", false, 1]]) {
    const rules = rulesFor(sw, true, force);
    out[label] = {};
    for (const [from, expected] of Object.entries(cases)) {
      const r = simulate(rules, from);
      out[label][from] = r;
      assert.equal(r.url, expected[idx], `${label}: ${from}`);
      assert.ok(r.hops <= 2, `${label}: ${from} took ${r.hops} hops`);
    }
  }
  return out;
}, { bp: "BP-19" });

const AI_MODE_RULE_IDS = new Set([101, 102, 110, 111, 112]);
const U07_URLS = [
  ...URLS,
  "https://www.google.com/aimode?q=fractions",
  "https://www.google.com/aimode/session?hl=en&q=photosynthesis",
  "https://www.google.com/aimode?hl=en",
  "https://www.google.com/aimode?q=&q=fractions",
  "https://www.google.com/search?q=x&udm=50#frag",
  "https://www.google.com/webhp?q=x&udm=50",
  "https://www.google.com/webhp?q=x&udm=0%35%30",
  "https://www.google.com/?q=x&udm=50",
  "https://www.google.com/search?q=x&udm=%35%30",
  "https://www.google.com/search?q=x&udm=%30%35%30",
  "https://www.google.com/search?q=x&udm=",
  "https://www.google.com/?hl=en",
  "https://example.com/search?q=x&udm=50",
];

// Runs the real content bundle (vm harness) at each URL: the in-page redirect it starts must be
// exactly where DNR would send a full page load, and it must leave non-AI-Mode URLs alone.
equivalent("U-07", "content script (BP-05 JS copy): in-page redirect target equals the DNR simulation for every AI Mode URL; no redirect otherwise", async (target) => {
  const sw = loadServiceWorker(target);
  const out = {};
  for (const [label, force] of [["force", true], ["noForce", false]]) {
    const rules = rulesFor(sw, true, force);
    const policy = { ...BASE, blockAiModeNavigation: true, forceWebOnlySearch: force, isManaged: false };
    out[label] = {};
    for (const u of U07_URLS) {
      const sim = new URL(u).hostname.endsWith("google.com") ? simulate(rules, u) : { ruleIds: [] };
      const expected = AI_MODE_RULE_IDS.has(sim.ruleIds[0]) ? sim.url : null;
      const cs = loadContentScript(target, { href: u });
      await cs.flush();
      cs.policyRequests[0]?.({ ...policy });
      await cs.flush();
      const actual = cs.replaced[0] ?? null;
      out[label][u] = actual;
      assert.equal(actual, expected, `${label}: ${u}`);
      assert.ok(cs.replaced.length <= 1, `${label}: ${u} redirected more than once`);
    }
  }
  // Policy that doesn't block AI Mode: never redirect.
  const off = loadContentScript(target, { href: URLS[0] });
  await off.flush();
  off.policyRequests[0]?.({ ...BASE, blockAiModeNavigation: false, forceWebOnlySearch: true, isManaged: false });
  await off.flush();
  off.fireWindowEvent("popstate");
  assert.deepEqual(off.replaced, [], "redirected although blockAiModeNavigation is off");
  return out;
}, { bp: "BP-05" });

equivalent("U-07b", "content script: popstate and pageshow into an AI Mode URL each start exactly one clean redirect", async (target) => {
  const out = {};
  for (const event of ["popstate", "pageshow"]) {
    const cs = loadContentScript(target, { href: "https://www.google.com/search?q=x&udm=14" });
    await cs.flush();
    cs.policyRequests[0]?.({ ...BASE, blockAiModeNavigation: true, forceWebOnlySearch: true, isManaged: false });
    await cs.flush();
    assert.deepEqual(cs.replaced, [], `${event}: redirected a normal search`);
    cs.setHref("https://www.google.com/search?q=x&udm=50");
    cs.fireWindowEvent(event);
    cs.fireWindowEvent(event);
    out[event] = [...cs.replaced];
    assert.deepEqual(out[event], ["https://www.google.com/search?q=x&udm=14#rm_sg_aimode"], `${event}: one clean redirect`);
  }
  const retryCs = loadContentScript(target, { href: "https://www.google.com/search?q=x&udm=14", fakeTimers: true });
  await retryCs.flush();
  retryCs.policyRequests[0]?.({ ...BASE, blockAiModeNavigation: true, forceWebOnlySearch: true, isManaged: false });
  await retryCs.flush();
  retryCs.setHref("https://www.google.com/search?q=x&udm=50");
  retryCs.fireWindowEvent("popstate");
  retryCs.advanceTime(1_000);
  retryCs.fireWindowEvent("popstate");
  assert.equal(retryCs.replaced.length, 2, "aborted redirect must recover after cooldown");
  out.cooldownRecovery = [...retryCs.replaced];
  return out;
}, { bp: "BP-05" });

const G = "https://www.google.com/search";
const ALL_TABS = { hideForumsTab: true, hideShortVideosTab: true, hideShoppingTab: true, hideVideosTab: true };
// FRAGILE(google-dom, last verified 2026-12-18): URL parameters that open each hideable tab.
const TAB_PARAMS = {
  hideForumsTab: ["udm=forums", "udm=18"],
  hideShortVideosTab: ["udm=short_vids", "udm=39"],
  hideShoppingTab: ["udm=28", "tbm=shop"],
  hideVideosTab: ["udm=vids", "udm=7", "tbm=vid"],
};

equivalent("U-37", "Web-only search keeps every known tab (word and number forms) and sends unknown, wrong-case or repeated udm values to Web", (target) => {
  const sw = loadServiceWorker(target);
  const rules = rulesFor(sw, true, true);
  const kept = ["udm=web", "udm=books", "udm=1", "udm=2", "udm=12", "udm=14", "udm=36", "tbm=isch", "tbm=nws", "tbm=bks", ...Object.values(TAB_PARAMS).flat()];
  for (const p of kept) {
    const r = simulate(rules, `${G}?q=x&${p}`);
    assert.equal(r.url, `${G}?q=x&${p}`, `${p} must be left alone`);
  }
  const forced = ["udm=99", "udm=ai", "udm=VIDS", "udm=141", "udm=2&udm=99", "udm=99&udm=2", "udm=2&x=1&udm=99", "udm=%39%39", "UDM=2&UDM=9", "UDM=forums"];
  const out = {};
  for (const p of forced) {
    const r = simulate(rules, `${G}?q=x&${p}`);
    out[p] = r;
    assert.deepEqual(new URL(r.url).searchParams.getAll("udm"), ["14"], `${p} must end on Web`);
    assert.ok(r.hops <= 2, `${p} took ${r.hops} hops`);
  }
  // Google gives a known tbm priority over udm, so dropping the repeated udm leaves plain News (live 2026-12-18).
  assert.equal(simulate(rules, `${G}?q=x&tbm=nws&udm=2&udm=99`).url, `${G}?q=x&tbm=nws`);
  // Allowing AI Mode while forcing Web must still let AI Mode open, as before.
  assert.equal(simulate(rulesFor(sw, false, true), `${G}?q=x&udm=50`).url, `${G}?q=x&udm=50`);
  return out;
});

equivalent("U-38", "hidden search tabs: no rules unless on; each toggle redirects only its own tab; in-page navigation matches DNR; AI Mode still wins", async (target) => {
  const sw = loadServiceWorker(target);
  const build = (extra, force) => plain(sw.ctx.buildDynamicRules({ ...BASE, blockAiModeNavigation: true, forceWebOnlySearch: force, ...extra }));
  const tabIds = (rules) => rules.map((r) => r.id).filter((id) => id >= 140);
  assert.deepEqual(tabIds(build({}, true)), [], "missing toggles mean off");
  assert.deepEqual(tabIds(build(Object.fromEntries(Object.keys(ALL_TABS).map((k) => [k, false])), true)), []);
  assert.deepEqual(plain(sw.ctx.buildDynamicRules({ ...BASE, ...ALL_TABS, masterEnabled: false })), []);
  const out = {};
  for (const force of [true, false]) {
    const clean = force ? `${G}?q=x&udm=14` : `${G}?q=x`;
    for (const key of Object.keys(TAB_PARAMS)) {
      const rules = build({ [key]: true }, force);
      for (const [other, params] of Object.entries(TAB_PARAMS)) {
        for (const p of params) {
          const from = `${G}?q=x&${p}`;
          const r = simulate(rules, from);
          assert.equal(r.url, other === key ? clean : from, `${key}, force=${force}: ${p}`);
          assert.ok(r.hops <= 2);
        }
      }
    }
    const all = build(ALL_TABS, force);
    for (const p of ["udm=2", "tbm=nws", "udm=books", "udm=14"]) assert.equal(simulate(all, `${G}?q=x&${p}`).url, `${G}?q=x&${p}`, `${p} untouched`);
    assert.equal(simulate(all, `${G}?q=x&udm=50`).url, `${clean}#rm_sg_aimode`);
    out[force] = tabIds(all);
    for (const p of [...Object.values(TAB_PARAMS).flat(), "udm=2", "udm=books"]) {
      const from = `${G}?q=x&${p}`;
      const cs = loadContentScript(target, { href: from });
      await cs.flush();
      cs.policyRequests[0]?.({ ...BASE, ...ALL_TABS, blockAiModeNavigation: true, forceWebOnlySearch: force, isManaged: false });
      await cs.flush();
      const expected = simulate(all, from).url;
      assert.equal(cs.replaced[0] ?? from, expected, `in-page copy, force=${force}: ${p}`);
    }
  }
  return out;
});

test("X-04 DNR simulator: regexFilter is case-insensitive by default; isUrlFilterCaseSensitive:true is honored", () => {
  const rule = (extra) => [{
    id: 1,
    priority: 1,
    action: { type: "redirect", redirect: { url: "https://www.google.com/" } },
    condition: { regexFilter: "^https://www\\.google\\.com/aimode", resourceTypes: ["main_frame"], ...extra },
  }];
  const upper = "https://www.google.com/AIMODE?q=x";
  assert.deepEqual(simulate(rule({}), upper).ruleIds, [1], "default: case-insensitive, like Chrome");
  assert.deepEqual(simulate(rule({ isUrlFilterCaseSensitive: false }), upper).ruleIds, [1]);
  assert.deepEqual(simulate(rule({ isUrlFilterCaseSensitive: true }), upper).ruleIds, [], "explicit true: case-sensitive");
  assert.deepEqual(simulate(rule({ isUrlFilterCaseSensitive: true }), "https://www.google.com/aimode?q=x").ruleIds, [1]);
});
