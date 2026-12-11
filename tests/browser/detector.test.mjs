// B-22 (docs/07 §8, D11): the detector's read-only probe (scripts/detector/probe.js) on the mock
// Google pages. Without RaiseMark it must find the AI surfaces and never an organic result; with
// RaiseMark it must find none, see organic results and the search box, and report no over-hiding;
// on a bot case its extract() must hand the fix agent HTML the sanitizer accepts.
// No request reaches real Google: pages come from tests/browser/fixtures via route interception.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { sanitizeSnippet } from "../../scripts/bot/sanitize-snippet.mjs";
import { launchWithExtension, settle } from "../helpers/browser.mjs";
import { composeBotPage, FIXTURES_DIR, listBotCases } from "../helpers/bot-cases.mjs";
import { equivalent } from "../helpers/equivalence.mjs";
import { ROOT } from "../helpers/targets.mjs";

const PROBE = readFileSync(path.join(ROOT, "scripts/detector/probe.js"), "utf8");
const runProbe = async (page) => JSON.parse(await page.evaluate(PROBE));

/** Plain Chromium (no extension), network blocked. */
async function plainPage() {
  const executablePath = process.env.RM_CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const context = await browser.newContext({ offline: true });
  await context.route(() => true, (route) => route.abort());
  return { browser, page: await context.newPage() };
}

test("B-22a probe without RaiseMark: finds the English and Spanish AI surfaces, never an organic result, and extract() refuses landmarks", async () => {
  const { browser, page } = await plainPage();
  try {
    await page.setContent(readFileSync(path.join(FIXTURES_DIR, "serp.html"), "utf8"), { waitUntil: "domcontentloaded" });
    const en = await runProbe(page);
    const texts = en.candidates.map((c) => c.text || c.label);
    assert.ok(texts.some((t) => /^AI Overview$/.test(t)), `AI Overview heading not found in ${JSON.stringify(texts)}`);
    assert.ok(texts.some((t) => /^AI Mode$/.test(t)), "AI Mode tab not found");
    assert.ok(!texts.some((t) => /^Result (one|two|three|four|five|six)$/.test(t)), "an organic result was reported");
    assert.equal(en.organicVisible, 6);
    assert.equal(en.searchBoxVisible, true);
    assert.equal(en.captcha, false);
    assert.deepEqual(en.extension, { overviews: null, aimode: null, aux: null });
    for (const c of en.candidates) {
      assert.ok(c.chain[c.suggestedDepth].organic === 0 && !c.chain[c.suggestedDepth].searchBox, `candidate ${c.i} suggests a container holding organic results or the search box`);
    }
    const tab = en.candidates.find((c) => c.text === "AI Mode");
    const tabHtml = await page.evaluate(([i, d]) => window.__rmProbe.extract(i, d), [tab.i, tab.suggestedDepth]);
    assert.equal(typeof tabHtml, "string");
    assert.match(tabHtml, /role="listitem"/, "the AI Mode tab's container should be its list item, not the whole tab list");
    assert.doesNotMatch(tabHtml, /Images|News/, "the extracted tab must not include other tabs");
    const tooHigh = await page.evaluate(([i, d]) => window.__rmProbe.extract(i, d), [tab.i, 40]);
    assert.equal(typeof tooHigh, "object");

    await page.setContent(readFileSync(path.join(FIXTURES_DIR, "serp-es.html"), "utf8"), { waitUntil: "domcontentloaded" });
    const es = await runProbe(page);
    const esTexts = es.candidates.map((c) => c.text || c.label);
    assert.ok(esTexts.some((t) => /Modo IA/.test(t)), `Modo IA not found in ${JSON.stringify(esTexts)}`);
    assert.ok(esTexts.some((t) => /creada por IA/.test(t)), "Spanish AI Overview label not found");
  } finally {
    await browser.close();
  }
});

test("B-22b probe on every bot case without RaiseMark: the leaked element is a candidate and its extract passes the sanitizer", async () => {
  const { browser, page } = await plainPage();
  try {
    for (const c of listBotCases()) {
      await page.setContent(composeBotPage(c), { waitUntil: "domcontentloaded" });
      const r = await runProbe(page);
      const inSlot = await page.evaluate((n) => {
        const out = [];
        for (let i = 0; i < n; i += 1) {
          const html = window.__rmProbe.extract(i, 0);
          if (typeof html === "string" && document.getElementById("rm-bot-slot")?.innerHTML.includes(html)) out.push(i);
        }
        return out;
      }, r.candidates.length);
      assert.ok(inSlot.length > 0, `bot case ${c.id}: the probe didn't find the leaked element`);
      const cand = r.candidates[inSlot[0]];
      const html = await page.evaluate(([i, d]) => window.__rmProbe.extract(i, d), [cand.i, cand.suggestedDepth]);
      assert.equal(typeof html, "string", `bot case ${c.id}: ${JSON.stringify(html)}`);
      const clean = await sanitizeSnippet(html, { executablePath: process.env.RM_CHROMIUM_PATH || undefined });
      assert.ok(clean.html.length > 0 && clean.elements > 0, `bot case ${c.id}: sanitizer produced nothing`);
    }
  } finally {
    await browser.close();
  }
});

equivalent("B-22c", "probe with RaiseMark (EN and ES mock SERPs): no visible AI candidates, organic results and search box visible, nothing hidden holds organic results", async (target) => {
  const b = await launchWithExtension(target);
  try {
    const out = {};
    for (const [name, url] of [["en", "https://www.google.com/search?q=x&udm=14"], ["es", "https://www.google.com/search?q=x&udm=14&hl=es&fixture=serp-es"]]) {
      const page = await b.context.newPage();
      await page.goto(url);
      await settle(page);
      const r = await runProbe(page);
      assert.deepEqual(r.candidates.map((c) => c.text || c.label), [], `${name}: visible AI candidates with RaiseMark on`);
      assert.equal(r.extension.overviews, "1");
      assert.ok(r.organicVisible >= 5, `${name}: only ${r.organicVisible} organic results visible`);
      assert.equal(r.searchBoxVisible, true);
      assert.equal(r.hiddenHoldingOrganic, 0);
      assert.ok(r.hiddenByRaiseMark > 0);
      out[name] = { organic: r.organicVisible, hidden: r.hiddenByRaiseMark };
      await page.close();
    }
    return out;
  } finally {
    await b.close();
  }
});
