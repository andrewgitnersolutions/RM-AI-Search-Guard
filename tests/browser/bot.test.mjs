// B-19, B-20, B-21 (docs/07 §8): gates for bot changes (D10). Chromium only, mock pages only;
// no request reaches real Google. Bots can't edit this file, the template, or the helpers.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { allSelectors, getList, LISTS, readGoogleDom } from "../../scripts/bot/validate-google-dom.mjs";
import { sanitizeSnippet } from "../../scripts/bot/sanitize-snippet.mjs";
import { launchWithExtension, readTelemetry, settle, visibilityById } from "../helpers/browser.mjs";
import { composeBotPage, emptyTemplatePage, FIXTURES_DIR, listBotCases, visibleSlotContent } from "../helpers/bot-cases.mjs";
import { equivalent } from "../helpers/equivalence.mjs";

// Hand-written mock pages with no deliberately adversarial wrappers. overview-organic,
// hveid-wrapper, organic-aimode, restore and aimode-restore wrap organic results on purpose to
// test the runtime guard, so a correct selector may match there; they're covered by B-05*/B-16.
const CLEAN_FIXTURES = ["serp.html", "serp-es.html", "serp-fr.html", "home.html", "churn.html"];

// Elements no bot selector may match or contain. Mirrors SELECTORS.safetyGuard plus the
// must-stay elements of the clean fixtures and the template.
const PROTECTED =
  'html, body, head, main, #main, #cnt, #rcnt, #center_col, #search, #rso, #botstuff, #top_nav, form[role="search"], #searchform, ' +
  'textarea[name="q"], input[name="q"], a > h3, a h3, h3.LC20lb, [id^="rmt-"], #tab-all, #tab-images, #tab-news, #paa-normal, #footer-link';

/** Launch a plain Chromium (no extension) with JavaScript off and the network blocked. */
async function plainBrowser() {
  const executablePath = process.env.RM_CHROMIUM_PATH || undefined;
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  await context.route(() => true, (route) => route.abort());
  return { browser, context };
}

/** Every page B-19 checks selectors against: clean fixtures, the empty template and each bot case. */
function pagesForB19() {
  const pages = CLEAN_FIXTURES.map((name) => ({ name, html: readFileSync(path.join(FIXTURES_DIR, name), "utf8") }));
  pages.push({ name: "bot-template", html: emptyTemplatePage() });
  for (const c of listBotCases()) pages.push({ name: `bot-case ${c.id}`, html: composeBotPage(c) });
  return pages;
}

test("B-19 every google-dom.json selector parses in Chromium, joined lists parse, and none matches or contains organic results, protected landmarks or must-stay UI", async () => {
  const data = readGoogleDom();
  const selectors = allSelectors(data);
  // dom-engine joins these lists into one querySelectorAll string each; one bad entry would fail the whole list open.
  const joined = [];
  for (const [list, spec] of Object.entries(LISTS)) {
    if (spec.kind !== "selector") continue;
    const values = spec.localized ? ["en", "es"].flatMap((l) => getList(data, list, l).map((e) => e.value)) : getList(data, list, null).map((e) => e.value);
    joined.push({ where: `${list} (joined)`, value: values.join(", "), list: true });
  }
  const { browser, context } = await plainBrowser();
  try {
    const page = await context.newPage();
    const problems = [];
    for (const { name, html } of pagesForB19()) {
      await page.setContent(html, { waitUntil: "domcontentloaded" });
      const found = await page.evaluate(({ sels, protectedSel }) => {
        const out = [];
        for (const { where, value, list } of sels) {
          // CSS.supports(selector()) takes one complex selector, so joined lists are checked by querySelectorAll alone.
          if (!list && !CSS.supports(`selector(${value})`)) {
            out.push(`${where} ${JSON.stringify(value)}: not a valid selector in this Chromium`);
            continue;
          }
          let matches;
          try {
            matches = document.querySelectorAll(value);
          } catch (err) {
            out.push(`${where} ${JSON.stringify(value)}: querySelectorAll threw ${err}`);
            continue;
          }
          for (const el of matches) {
            if (el.matches(protectedSel) || el.querySelector(protectedSel)) {
              out.push(`${where} ${JSON.stringify(value)}: matches <${el.localName}${el.id ? `#${el.id}` : ""}>, which is or contains protected content`);
            }
          }
        }
        return out;
      }, { sels: [...selectors, ...joined], protectedSel: PROTECTED });
      for (const p of found) problems.push(`${name}: ${p}`);
    }
    assert.deepEqual(problems, [], problems.join("\n"));
  } finally {
    await browser.close();
  }
});

const CASES = listBotCases();
for (const c of CASES) {
  equivalent(`B-20 ${c.id}`, `bot case ${c.id} (${c.surface}, ${c.lang}): the leaked fixture shows without RaiseMark and hides with it; organic results, search box and core tabs stay visible; no selector errors`, async (target) => {
    const html = composeBotPage(c);
    // Control: without the extension the fixture must show something, or the case proves nothing.
    const plain = await plainBrowser();
    let before;
    try {
      const page = await plain.context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      before = await page.evaluate(visibleSlotContent);
    } finally {
      await plain.browser.close();
    }
    assert.ok(before.length > 0, `fixture ${c.fixture} shows nothing even without RaiseMark`);
    const b = await launchWithExtension(target, { serve: (url) => (url.searchParams.get("rmbotcase") === c.id ? html : null) });
    try {
      const page = await b.context.newPage();
      await page.goto(`https://www.google.com/search?q=rm+bot+case&hl=${c.lang}&udm=14&rmbotcase=${encodeURIComponent(c.id)}`);
      await settle(page);
      const after = await page.evaluate(visibleSlotContent);
      const vis = await visibilityById(page);
      const telemetry = await readTelemetry(b.sw);
      const codes = (telemetry?.diagnosticLog ?? []).map((e) => e.code);
      assert.deepEqual(after, [], `still visible with RaiseMark: ${after.join(", ")}`);
      const mustStay = Object.entries(vis).filter(([id]) => id.startsWith("rmt-"));
      assert.ok(mustStay.length >= 12, "template must-stay elements missing");
      const hiddenCore = mustStay.filter(([, v]) => !v).map(([id]) => id);
      assert.deepEqual(hiddenCore, [], `core page elements hidden: ${hiddenCore.join(", ")}`);
      assert.ok(!codes.includes("ERR_SELECTOR_SYNTAX"), "a built-in selector failed to parse");
      return { before: before.length > 0, after, hiddenCore };
    } finally {
      await b.close();
    }
  });
}

test("B-21 sanitizer: drops scripts, styles, comments, images, frames, handlers, organic results, query text and personal data; keeps Google hooks and short UI labels", async () => {
  const raw = `
    <div jsname="Xyz12" class="M8OgIe new-aio" data-ved="2ahUKEwjQ" data-q="how do volcanoes form" style="color:red" onclick="alert(1)">
      <!-- secret comment -->
      <script>alert('x')</script><style>.a{}</style><link rel="stylesheet" href="https://evil.example/a.css">
      <div role="heading" aria-level="2"><strong class="WJFise">AI Overview</strong></div>
      <div class="answer">Volcanoes form when magma from within the Earth's upper mantle works its way up to the surface of the planet.</div>
      <img src="https://evil.example/x.png"><iframe src="https://evil.example"></iframe><svg><path d="M0"/></svg>
      <a href="https://example.com/1"><h3 class="LC20lb">Organic result title</h3></a>
      <a href="/search?q=how+do+volcanoes+form&amp;udm=50&amp;ved=abc" class="dive">Dive deeper in AI Mode</a>
      <a href="https://evil.example/aimode?udm=50">External</a>
      <button aria-label="Mail kid@example.com" jsname="B6rgad">AI Mode</button>
      <textarea name="q">how do volcanoes form</textarea>
      <textarea aria-label="Ask anything" placeholder="Ask anything">typed text</textarea>
      <span role="button">Call 3035551234</span>
      <g-section-with-header class="x"><span role="tab">AI Mode</span></g-section-with-header>
    </div>`;
  const { html } = await sanitizeSnippet(raw);
  for (const bad of ["<script", "<style", "<link", "<!--", "<img", "<iframe", "<svg", "onclick", "style=", "alert", "secret", "evil.example", "Organic result", "LC20lb", "<h3", "volcanoes", "magma", "kid@example.com", "ved=abc", "typed text", 'name="q"', "3035551234"]) {
    assert.ok(!html.includes(bad), `sanitized output still contains ${JSON.stringify(bad)}:\n${html}`);
  }
  for (const good of ['jsname="Xyz12"', 'class="M8OgIe new-aio"', 'data-ved="2ahUKEwjQ"', 'data-q=""', 'role="heading"', 'aria-level="2"', "AI Overview", 'href="/search?udm=50"', "Dive deeper in AI Mode", 'jsname="B6rgad"', 'aria-label="Ask anything"', "<g-section-with-header", 'role="tab"']) {
    assert.ok(html.includes(good), `sanitized output lost ${JSON.stringify(good)}:\n${html}`);
  }
  await assert.rejects(sanitizeSnippet(""), /empty/);
  await assert.rejects(sanitizeSnippet("x".repeat(200_001)), /longer than/);
  await assert.rejects(sanitizeSnippet("<script>alert(1)</script><style></style>"), /nothing left/);
});

test("B-21b every committed bot fixture is already sanitized (sanitizing it again changes nothing)", async () => {
  const fixtures = readdirSync(FIXTURES_DIR).filter((n) => /^bot-.*\.html$/.test(n));
  for (const name of fixtures) {
    const text = readFileSync(path.join(FIXTURES_DIR, name), "utf8").trim();
    const { html } = await sanitizeSnippet(text);
    assert.equal(html, text, `${name} contains markup the sanitizer would change`);
  }
});
