/**
 * Bot cases (D10): each tests/browser/bot-cases/<id>.json names a sanitized fixture, its surface and
 * its language. This helper composes the locked template (tests/browser/bot-template.html) with the
 * fixture in that surface's slot, and holds the in-page probes B-19 and B-20 share.
 * Runs in: Node test runner and scripts/bot/fix-agent.mjs. No network.
 * Must never: let a case choose what is asserted; cases are data, the checks live here and in
 * tests/browser/bot.test.mjs (both outside the bot allowlist).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./targets.mjs";

export const BOT_CASES_DIR = path.join(ROOT, "tests/browser/bot-cases");
export const FIXTURES_DIR = path.join(ROOT, "tests/browser/fixtures");
const TEMPLATE = path.join(ROOT, "tests/browser/bot-template.html");
const SLOTS = ["overview", "aimode", "aux"];

/**
 * Read every bot case, sorted by id.
 * @returns {{ id: string, fixture: string, surface: string, lang: string }[]} Cases. Throws on a
 * case that doesn't parse, so a broken case fails the run instead of being skipped.
 */
export function listBotCases() {
  let names = [];
  try {
    names = readdirSync(BOT_CASES_DIR).filter((n) => n.endsWith(".json")).sort();
  } catch {
    return [];
  }
  return names.map((n) => ({ id: n.replace(/\.json$/, ""), ...JSON.parse(readFileSync(path.join(BOT_CASES_DIR, n), "utf8")) }));
}

/**
 * Build the page for one case: template + fixture in the case's slot, other slots removed.
 * @param {{ fixture: string, surface: string, lang: string }} c - Case.
 * @returns {string} Full HTML page.
 */
export function composeBotPage(c) {
  if (!SLOTS.includes(c.surface)) throw new Error(`unknown surface ${c.surface}`);
  if (!/^bot-[a-z0-9][a-z0-9-]*\.html$/.test(c.fixture)) throw new Error(`bad fixture name ${c.fixture}`);
  const fixture = readFileSync(path.join(FIXTURES_DIR, c.fixture), "utf8");
  let html = readFileSync(TEMPLATE, "utf8").replace("{{LANG}}", c.lang === "es" ? "es" : "en");
  for (const slot of SLOTS) {
    html = html.replace(`<!--RM-SLOT-${slot}-->`, slot === c.surface ? `<div id="rm-bot-slot">${fixture}</div>` : "");
  }
  return html;
}

/** The bare template with empty slots (B-19 checks selectors against it too). */
export function emptyTemplatePage() {
  let html = readFileSync(TEMPLATE, "utf8").replace("{{LANG}}", "en");
  for (const slot of SLOTS) html = html.replace(`<!--RM-SLOT-${slot}-->`, "");
  return html;
}

/**
 * In-page probe: describe every element in the slot that would show something to a student
 * (displayed, and either has its own text or is a link, control, tab, button or labelled element).
 * Passed to page.evaluate, so it must be self-contained.
 * @returns {string[]} Short descriptions (tag + class), empty when nothing in the slot shows.
 */
export function visibleSlotContent() {
  const slot = document.getElementById("rm-bot-slot");
  if (!slot) return ["missing #rm-bot-slot"];
  const hits = [];
  for (const el of slot.querySelectorAll("*")) {
    if (!el.checkVisibility()) continue;
    const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim() !== "");
    const control = el.matches('a[href], button, input, textarea, [role="button"], [role="tab"], [role="heading"], [aria-label], [placeholder]');
    if (ownText || control) hits.push(`${el.localName}${el.className ? `.${String(el.className).trim().split(/\s+/).join(".")}` : ""}`);
  }
  return hits;
}
