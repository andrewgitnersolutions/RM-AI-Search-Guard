/**
 * Turn a leaked element's outerHTML (pasted by the owner into the Fix agent run) into a small,
 * inert test fixture: structure, Google hooks (id/class/role/jsname/data-*) and short UI labels only.
 * Runs in: Node, parsing inside headless Chromium with JavaScript disabled and every network
 * request aborted (DOMParser documents never run scripts or load resources).
 * Must never: keep scripts, styles, event handlers, images, frames, comments, organic results,
 * long text (queries, answers, page content), email-like strings or non-Google links. The output
 * is committed to the public repo and shown to the model, so anything not positively allowed is dropped.
 * Shared with: scripts/bot/fix-agent.mjs (CLI and import), test B-21.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

export const LIMITS = { maxInputChars: 200_000, maxOutputBytes: 20 * 1024, maxElements: 400, maxLabelChars: 60 };

/**
 * Runs inside the page (page.evaluate): parse, filter and re-serialize the snippet.
 * Must be self-contained (no closures over Node variables).
 * @param {{ html: string, limits: typeof LIMITS }} arg - Raw snippet and limits.
 * @returns {{ html: string, elements: number } | { error: string }}
 */
function sanitizeInPage({ html, limits }) {
  if (typeof html !== "string" || html.trim() === "") return { error: "snippet is empty" };
  if (html.length > limits.maxInputChars) return { error: `snippet is longer than ${limits.maxInputChars} characters; copy only the leaked element` };
  const src = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, "text/html");
  const out = document.implementation.createHTMLDocument("");
  const DROP = new Set(["SCRIPT", "STYLE", "LINK", "META", "NOSCRIPT", "TEMPLATE", "IFRAME", "FRAME", "FRAMESET", "OBJECT", "EMBED", "IMG", "PICTURE", "SOURCE", "VIDEO", "AUDIO", "TRACK", "CANVAS", "SVG", "MATH", "BASE", "H3", "CITE", "TITLE", "HEAD", "SELECT", "OPTION"]);
  const KEEP = new Set(["DIV", "SPAN", "A", "BUTTON", "H1", "H2", "H4", "H5", "H6", "UL", "OL", "LI", "SECTION", "ARTICLE", "HEADER", "FOOTER", "NAV", "ASIDE", "P", "STRONG", "B", "EM", "I", "TEXTAREA", "INPUT", "LABEL"]);
  const LABEL_HOSTS = 'h1, h2, h4, h5, h6, [role="heading"], [role="tab"], [role="listitem"], [role="button"], button, a';
  const TOKEN = /^[A-Za-z0-9_-]{1,40}$/;
  const norm = (s) => (s ?? "").replace(/\s+/g, " ").trim();
  // Text that looks personal or like page content never survives, even when short.
  const unsafeText = (s) => /@|https?:|www\.|\d{5,}/i.test(s);
  let elements = 0;

  /** Copy allowed attributes from a to b, dropping or blanking anything not token-like. */
  const copyAttributes = (a, b) => {
    for (const attr of Array.from(a.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value;
      if (name === "id") {
        if (TOKEN.test(value)) b.setAttribute("id", value);
      } else if (name === "class") {
        const tokens = value.split(/\s+/).filter((t) => TOKEN.test(t)).slice(0, 10);
        if (tokens.length) b.setAttribute("class", tokens.join(" "));
      } else if (name === "role") {
        if (/^[a-z]{1,20}$/.test(value)) b.setAttribute("role", value);
      } else if (name === "jsname") {
        if (/^[A-Za-z0-9_-]{1,20}$/.test(value)) b.setAttribute("jsname", value);
      } else if (/^data-[a-z0-9-]{1,40}$/.test(name)) {
        // Keep the attribute (selectors often test presence) but blank values that aren't tokens.
        b.setAttribute(name, /^[A-Za-z0-9_.:-]{0,40}$/.test(value) ? value : "");
      } else if (name === "aria-label" || name === "placeholder") {
        const v = norm(value);
        if (v && v.length <= limits.maxLabelChars && !unsafeText(v)) b.setAttribute(name, v);
      } else if (name === "aria-level") {
        if (/^[1-6]$/.test(value)) b.setAttribute(name, value);
      } else if (name === "href" && a.tagName === "A") {
        try {
          const u = new URL(value, "https://www.google.com/search");
          if (u.protocol === "https:" && (u.hostname === "www.google.com" || u.hostname === "google.com")) {
            // Path plus the AI Mode marker only: no query text, no tracking parameters.
            const udm = u.searchParams.get("udm");
            const relative = !/^https?:/i.test(value.trim());
            const base = relative ? "" : `https://${u.hostname}`;
            b.setAttribute("href", `${base}${u.pathname}${udm && /^\d{1,3}$/.test(udm) ? `?udm=${udm}` : ""}`);
          }
        } catch {
        }
      }
    }
  };

  /** Copy one source node's allowed children into a destination parent. */
  const walk = (srcParent, dstParent, depth) => {
    for (const node of Array.from(srcParent.childNodes)) {
      if (elements >= limits.maxElements || depth > 40) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const host = node.parentElement?.closest(LABEL_HOSTS);
        const hostText = host ? norm(host.textContent) : "";
        const text = norm(node.textContent);
        if (text && host && hostText.length <= limits.maxLabelChars && !unsafeText(text)) {
          const sep = dstParent.lastChild?.nodeType === Node.TEXT_NODE ? " " : "";
          dstParent.appendChild(out.createTextNode(sep + text));
        }
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node;
      const tag = el.tagName.toUpperCase();
      if (DROP.has(tag) || tag.includes(":")) continue;
      // Organic results: any link wrapping a result heading is dropped whole.
      if (tag === "A" && el.querySelector("h3")) continue;
      // The real search box is the template's job; a pasted one is dropped.
      if ((tag === "TEXTAREA" || tag === "INPUT") && (el.getAttribute("name") || "").toLowerCase() === "q") continue;
      if (tag === "INPUT" && !["", "text", "search"].includes((el.getAttribute("type") || "").toLowerCase())) continue;
      const custom = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(el.localName);
      if (!KEEP.has(tag) && !custom) {
        // Unknown or table/form tags: keep the children, drop the wrapper.
        walk(el, dstParent, depth + 1);
        continue;
      }
      elements += 1;
      const copy = out.createElement(el.localName);
      copyAttributes(el, copy);
      dstParent.appendChild(copy);
      if (tag !== "TEXTAREA" && tag !== "INPUT") walk(el, copy, depth + 1);
    }
  };

  walk(src.body, out.body, 0);
  if (elements === 0) return { error: "nothing left after sanitizing; paste the leaked element's outerHTML" };
  const result = out.body.innerHTML.trim();
  if (new TextEncoder().encode(result).length > limits.maxOutputBytes) return { error: `sanitized snippet is larger than ${limits.maxOutputBytes} bytes; copy a smaller element` };
  return { html: result, elements };
}

/**
 * Sanitize a raw snippet in a throwaway headless Chromium.
 * @param {string} html - Raw outerHTML.
 * @param {{ executablePath?: string }} [opts] - Chromium path (defaults to RM_CHROMIUM_PATH or Playwright's).
 * @returns {Promise<{ html: string, elements: number }>} Sanitized fragment. Throws with a short
 * reason when the snippet is empty, too large or has nothing usable (fail closed: no fixture).
 */
export async function sanitizeSnippet(html, opts = {}) {
  const executablePath = opts.executablePath ?? (process.env.RM_CHROMIUM_PATH || undefined);
  const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    await context.route(() => true, (route) => route.abort());
    const page = await context.newPage();
    const res = await page.evaluate(sanitizeInPage, { html, limits: LIMITS });
    if ("error" in res) throw new Error(res.error);
    return res;
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: node scripts/bot/sanitize-snippet.mjs <raw.html> <out.html>");
    process.exit(2);
  }
  try {
    const res = await sanitizeSnippet(readFileSync(input, "utf8"));
    writeFileSync(output, `${res.html}\n`);
    console.log(`Sanitized snippet: ${res.elements} elements -> ${output}`);
  } catch (err) {
    console.error(`Sanitizer refused the snippet: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
