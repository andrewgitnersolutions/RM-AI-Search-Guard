/**
 * Google Search result-type tabs: which URL values open each tab a district can hide, which tabs
 * Web-only search leaves alone, and the JS copy of the hidden-tab redirect for in-page navigation.
 * Runs in: service worker (DNR rules) and content script on google.com.
 * Must never: match by label text (tabs are identified by URL value, so every UI language works),
 * or change a URL whose tab the policy doesn't hide.
 * Shared with: background/dnr-rules.ts, content/content.ts, content/dom-engine.ts.
 */

import type { RuntimeToggles, TabToggleKey } from "./types";

/** One hideable tab: its policy key, DNR rule ID and the URL values that open it. */
export interface SearchTab {
  key: TabToggleKey;
  ruleId: number;
  udm: readonly string[];
  tbm: readonly string[];
}

// FRAGILE(google-dom, last verified 2026-12-18): udm/tbm values that open each tab. Tab links use the
// word form (Shopping uses 28); the numeric and tbm forms still open the same tab when typed.
export const SEARCH_TABS: readonly SearchTab[] = [
  { key: "hideForumsTab", ruleId: 140, udm: ["forums", "18"], tbm: [] },
  { key: "hideShortVideosTab", ruleId: 141, udm: ["short_vids", "39"], tbm: [] },
  { key: "hideShoppingTab", ruleId: 142, udm: ["28"], tbm: ["shop"] },
  { key: "hideVideosTab", ruleId: 143, udm: ["vids", "7"], tbm: ["vid"] }
];

// FRAGILE(google-dom, last verified 2026-12-18): tabs Web-only search leaves alone. Places = 1,
// Images = 2, News = 12, Web = 14, Books = 36. tbm=isch (Images) and tbm=bks (Books) are Google's
// older forms. Google shows the All tab, AI Overview included, for any udm value it doesn't know
// (udm=99, udm=VIDS), so an unlisted value must never be allowed through.
export const WEB_ONLY_ALLOWED_UDM: readonly string[] = [
  "web", "books", "1", "2", "12", "14", "36",
  ...SEARCH_TABS.flatMap((tab) => tab.udm)
];
export const WEB_ONLY_ALLOWED_TBM: readonly string[] = [
  "isch", "nws", "bks",
  ...SEARCH_TABS.flatMap((tab) => tab.tbm)
];

/**
 * List the tabs a policy hides.
 * @param policy - Effective toggles.
 * @returns Hidden tabs; [] when masterEnabled is off or no tab toggle is on. Pure; never throws.
 */
export function getHiddenTabs(policy: RuntimeToggles): SearchTab[] {
  if (!policy.masterEnabled) {
    return [];
  }
  return SEARCH_TABS.filter((tab) => policy[tab.key] === true);
}

/**
 * Check whether a URL opens one of the given Google Search tabs.
 * @param href - Absolute or relative link.
 * @param tabs - Tabs to look for.
 * @param base - Base URL for relative links.
 * @returns The parsed URL when it does, else null. Links to other sites and unparsable input
 * return null, so an organic result is never treated as a tab.
 */
export function matchTabUrl(href: string, tabs: readonly SearchTab[], base?: string): URL | null {
  if (tabs.length === 0) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || (url.hostname !== "www.google.com" && url.hostname !== "google.com")) {
    return null;
  }
  if (!["/search", "/webhp", "/"].includes(url.pathname.toLowerCase())) {
    return null;
  }
  // Exact case, like Google: udm=FORUMS shows the All tab.
  const udm = url.searchParams.getAll("udm");
  const tbm = url.searchParams.getAll("tbm");
  const opens = tabs.some((tab) => udm.some((v) => tab.udm.includes(v)) || tbm.some((v) => tab.tbm.includes(v)));
  return opens ? url : null;
}

/**
 * Work out where the hidden-tab DNR rules (140-143) would send a URL, for in-page navigation
 * that DNR can't see.
 * @param href - Current page URL.
 * @param policy - Effective toggles.
 * @returns The same search on ordinary results (Web when forceWebOnlySearch is on), or null when
 * the URL isn't a hidden tab. Unparsable input returns null and the page is left alone.
 */
export function cleanHiddenTabUrl(href: string, policy: RuntimeToggles): string | null {
  const url = matchTabUrl(href, getHiddenTabs(policy));
  if (!url) {
    return null;
  }
  url.pathname = "/search";
  url.hash = "";
  url.searchParams.delete("tbm");
  if (policy.forceWebOnlySearch) {
    url.searchParams.set("udm", "14");
  } else {
    url.searchParams.delete("udm");
  }
  return url.href;
}
