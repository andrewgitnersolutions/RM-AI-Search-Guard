/**
 * Detector probe (D11): a read-only snippet the detector (a Claude scheduled task on the owner's
 * Mac) pastes into a Google Search tab through Claude in Chrome's JavaScript tool. It reports
 * what a student would see with RaiseMark installed: visible AI-labelled elements and their
 * ancestor chain, whether organic results and the search box are visible, whether RaiseMark is
 * running, whether RaiseMark hid anything that holds organic results, and whether Google showed a
 * CAPTCHA. The detector (the model) decides from this plus a screenshot whether something leaked,
 * then calls window.__rmProbe.extract(i, depth) to copy the leaked element's outerHTML for the
 * fix agent.
 * Runs in: the page's main world on www.google.com, in the owner's Chrome, on synthetic test
 * searches only. Also run by test B-22 against the mock Google pages.
 * Must never: change the page, click, type, send anything anywhere, or read anything outside
 * the document (no cookies, storage or other tabs). It only reads the DOM and stores its own
 * findings on window.__rmProbe.
 * Shared with: scripts/detector/DETECTOR.md (the detector's instructions), tests/browser/detector.test.mjs.
 */
(() => {
  // FRAGILE(google-dom, last verified 2026-12-10): "AI"/"IA" as a word, or Gemini, in a short
  // label is how Google names its AI surfaces in English and Spanish.
  const AI = /(^|[^\p{L}\p{N}])(ai|ia)([^\p{L}\p{N}]|$)|gemini/iu;
  const MAX_CANDIDATES = 30;
  const MAX_CHAIN = 12;
  const MAX_EXTRACT = 50000;
  const PROTECTED = '#rso, #search, #center_col, #main, #cnt, #rcnt, main, form, [role="search"], #top_nav, body, html';
  const LISTS = '[role="list"], [role="tablist"], ul, ol, nav, [role="navigation"]';
  const ORGANIC = "a h3";
  const SEARCH_INPUT = 'textarea[name="q"], input[name="q"]';

  /** Visible to the user: rendered, not hidden by CSS or opacity, with a box. */
  const visible = (el) => {
    if (!el || !el.getClientRects().length) return false;
    if (typeof el.checkVisibility === "function") return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const s = getComputedStyle(el);
    return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0;
  };
  const count = (root, sel) => [...root.querySelectorAll(sel)].filter(visible).length;
  const describe = (el, depth) => {
    const r = el.getBoundingClientRect();
    return {
      depth,
      tag: el.tagName.toLowerCase(),
      id: el.id || "",
      classes: [...el.classList].slice(0, 4),
      role: el.getAttribute("role") || "",
      attrs: ["data-attrid", "data-hveid", "jsname", "data-mcpr", "aria-label", "href"].filter((a) => el.hasAttribute(a)).map((a) => `${a}=${String(el.getAttribute(a)).slice(0, 40)}`),
      textLength: (el.textContent || "").trim().length,
      height: Math.round(r.height),
      organic: count(el, ORGANIC),
      searchBox: !!el.querySelector(SEARCH_INPUT),
    };
  };

  const html = document.documentElement;
  const bodyText = (document.body?.innerText || "").slice(0, 4000);
  const result = {
    url: location.pathname + location.search.replace(/([?&]q=)[^&]*/, "$1…"),
    captcha: location.pathname.startsWith("/sorry") || /unusual traffic|tráfico inusual|not a robot|no soy un robot/i.test(bodyText),
    extension: ["overviews", "aimode", "aux"].reduce((o, c) => ({ ...o, [c]: html.getAttribute(`data-rmsg-hide-${c}`) }), {}),
    organicVisible: count(document, ORGANIC),
    searchBoxVisible: count(document, SEARCH_INPUT) > 0,
    hiddenByRaiseMark: document.querySelectorAll("[data-rmsg-hidden]").length,
    // RaiseMark should never hide organic results; any here is over-hiding.
    hiddenHoldingOrganic: [...document.querySelectorAll("[data-rmsg-hidden]")].filter((el) => el.querySelector(ORGANIC)).length,
    candidates: [],
  };

  const seen = new Set();
  const consider = (el, text, label) => {
    if (!el || seen.has(el) || result.candidates.length >= MAX_CANDIDATES || !visible(el)) return;
    // Organic result titles and links inside them are content, not Google UI.
    if (el.closest("a")?.querySelector("h3") || el.closest("h3")) return;
    seen.add(el);
    const chain = [];
    let suggestedDepth = 0;
    let stop = false;
    for (let node = el, depth = 0; node && depth < MAX_CHAIN && !node.matches(PROTECTED); node = node.parentElement, depth += 1) {
      const d = describe(node, depth);
      chain.push(d);
      if (!stop && d.organic === 0 && !d.searchBox && d.textLength <= 6000) suggestedDepth = depth;
      else stop = true;
      // Stop climbing at a list (nav tabs, chips): the leaked item is the list item, not the list.
      if (node.parentElement?.matches(LISTS)) stop = true;
    }
    result.candidates.push({
      i: result.candidates.length,
      text: text.slice(0, 60),
      label: label.slice(0, 80),
      inSearchForm: !!el.closest('form, [role="search"]'),
      chain,
      suggestedDepth,
      _el: el,
    });
  };

  const walker = document.createTreeWalker(document.body || html, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = (n.nodeValue || "").replace(/\s+/g, " ").trim();
    if (t && t.length <= 60 && AI.test(t)) consider(n.parentElement, t, "");
  }
  for (const el of document.querySelectorAll("[aria-label], [placeholder], [title]")) {
    const label = (el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.getAttribute("title") || "").trim();
    if (label && label.length <= 80 && AI.test(label)) consider(el, (el.textContent || "").trim().slice(0, 60), label);
  }

  const elements = result.candidates.map((c) => c._el);
  window.__rmProbe = {
    /**
     * outerHTML of candidate i's ancestor at depth (0 = the labelled element itself).
     * @returns {string|{ error: string }} The HTML, or why it can't be used.
     */
    extract(i, depth) {
      let node = elements[i];
      for (let d = 0; node && d < depth; d += 1) node = node.parentElement;
      if (!node) return { error: "no such candidate or depth" };
      if (node.matches(PROTECTED) || node.querySelector(ORGANIC) || node.querySelector(SEARCH_INPUT)) return { error: "that ancestor holds organic results, the search box or a landmark; pick a smaller depth" };
      const out = node.outerHTML;
      return out.length > MAX_EXTRACT ? { error: `too large (${out.length} chars); pick a smaller depth` } : out;
    },
  };
  for (const c of result.candidates) delete c._el;
  return JSON.stringify(result);
})();
