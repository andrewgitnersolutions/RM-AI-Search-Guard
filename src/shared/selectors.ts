/**
 * Versioned selector registry for the DOM engine: Tier 1 (semantic attributes and localized
 * English/Spanish label text), Tier 2 (Google's generated class names / jsname values), leak
 * detector config, and the safety-guard landmarks.
 * Runs in: content script on google.com.
 * Must never: be fetched or extended remotely (no remote config); changes ship in a release.
 * Google DOM data (AI selectors and en/es labels) lives in shared/google-dom.json, checked by
 * scripts/validate-google-dom.mjs and bundled at build time; everything defined inline here (safety
 * guard, leak detector, candidate and ancestor selectors, Google-only AI Mode hrefs, PAA cards) is code.
 * Shared with: content/dom-engine.ts. Hand-written selectors are mirrored in content/static-guard.css;
 * entries added to google-dom.json hide through the JS engine only (always behind isUnsafeToHide).
 */

import GOOGLE_DOM from "./google-dom.json";

/** One google-dom.json entry: the selector or lowercase label, plus its FRAGILE provenance note. */
interface GoogleDomEntry {
  value: string;
  fragile: string;
}

/**
 * Strip provenance notes from google-dom.json entries so SELECTORS keeps plain string arrays.
 * @param entries - Entries from google-dom.json.
 * @returns Their values, in file order. Pure; never throws (the JSON is validated by U-26 at test time).
 */
function values(entries: readonly GoogleDomEntry[]): string[] {
  return entries.map((entry) => entry.value);
}

/**
 * Map a per-language google-dom.json group to plain string arrays for the supported languages.
 * @param group - en/es entry lists.
 * @returns en/es string arrays. Pure; never throws. Only en and es are read (D5).
 */
function localized(group: { en: readonly GoogleDomEntry[]; es: readonly GoogleDomEntry[] }): { en: string[]; es: string[] } {
  return { en: values(group.en), es: values(group.es) };
}

export const SUPPORTED_UI_LANGUAGES = ["en", "es"] as const;

/** UI language whose Google Search labels are bundled in SELECTORS (D5: English + Spanish). */
export type SupportedUiLanguage = (typeof SUPPORTED_UI_LANGUAGES)[number];

/** Result of resolving document.documentElement.lang against supported UI languages (BP-03). */
export interface UiLanguageResolution {
  language: SupportedUiLanguage;
  normalizedTag: string;
  supported: boolean;
}

/**
 * Resolve Google Search's <html lang="..."> value to a supported label set using primary-subtag
 * prefix matching (e.g. "es-419" and "es-US" -> "es", "fr-CA" -> unsupported "fr").
 * @param rawLang - document.documentElement.lang value.
 * @returns Active language ("en" fallback when unsupported), sanitized subtag, and support flag.
 * Fails safe: missing/blank lang attributes default to "en" without emitting a warning.
 */
export function resolveUiLanguage(rawLang: string | null | undefined): UiLanguageResolution {
  if (typeof rawLang !== "string") {
    return { language: "en", normalizedTag: "", supported: true };
  }
  const cleaned = rawLang.trim().toLowerCase();
  if (!cleaned) {
    return { language: "en", normalizedTag: "", supported: true };
  }
  const primarySubtag = cleaned.split(/[-_\s]/)[0].replace(/[^a-z0-9-]/g, "").slice(0, 16);
  if (primarySubtag === "en") {
    return { language: "en", normalizedTag: "en", supported: true };
  }
  if (primarySubtag === "es") {
    return { language: "es", normalizedTag: "es", supported: true };
  }
  return {
    language: "en",
    normalizedTag: primarySubtag || "unknown",
    supported: false
  };
}

export const SELECTORS = {
  safetyGuard: {
    protectedTags: ["HTML", "BODY", "HEAD", "MAIN"],
    // FRAGILE(google-dom, last verified NONE, see tests L-01/L-07): Google Search structural landmarks, organic heading selectors, and main search input.
    protectedSelectors: [
      "#main",
      "#cnt",
      "#rcnt",
      "#center_col",
      "#search",
      "#rso",
      "#botstuff",
      "#top_nav",
      'form[role="search"]',
      "#searchform"
    ],
    // FRAGILE(google-dom, last verified NONE, see tests L-01/L-07): organic result heading selectors used by the safety guard.
    organicResultSelector: "a > h3, a h3, h3.LC20lb",
    // Refuse to hide anything holding this many organic results. AI Overview and AI Mode
    // candidates are held to 1 (BP-08 / security hardening): neither legitimately contains a real
    // organic search result, so a candidate that does is a wrapper and hiding it would remove real results.
    organicResultThreshold: 3,
    overviewOrganicResultThreshold: 1,
    // How far findOverviewHeadingContainer may walk up from an "AI Overview" heading (BP-08).
    maxAncestorDepth: 8,
    // FRAGILE(google-dom, last verified NONE, see tests L-01/L-07): Google Search main query input selector.
    searchInputSelector: 'textarea[name="q"], input[name="q"]'
  },
  // FRAGILE(google-dom, last verified 2026-11-21): Google-only AI Mode hrefs, heading candidates
  // (div.Fzsovc had 0 live matches and stays as a fallback) and PAA wrappers defined below. Tier 1
  // attributes and en/es labels come from google-dom.json, where each entry carries its own note.
  tier1: {
    aiOverviews: {
      directSelectors: values(GOOGLE_DOM.aiOverviews.directSelectors),
      localizedDirectSelectors: localized(GOOGLE_DOM.aiOverviews.localizedDirectSelectors),
      headingSelectors: ["h1", "h2", '[role="heading"]', "div.Fzsovc"],
      headingTexts: localized(GOOGLE_DOM.aiOverviews.headingTexts),
      // No [data-hveid] (BP-08): Google puts it on most result blocks, so the nearest one can
      // be a wrapper that also holds organic results.
      containerAncestors: [
        "[data-mcpr]",
        "[data-attrid]",
        "[data-async-type]",
        "div#eKIzJc"
      ]
    },
    aiModeUi: {
      // Google destinations only (BP-08): relative links or the two google.com hosts. A link to
      // another site whose URL merely contains "udm=50" or "/aimode" is an organic result.
      // Keep in sync with static-guard.css.
      directSelectors: [
        // A query-only relative link (href="?q=x&udm=50") resolves to /search on a results page.
        'a[href^="?"][href*="udm=50"]',
        'a[href^="/search"][href*="udm=50"]',
        'a[href^="https://www.google.com/search"][href*="udm=50"]',
        'a[href^="https://google.com/search"][href*="udm=50"]',
        'a[href^="/aimode"]',
        'a[href^="https://www.google.com/aimode"]',
        'a[href^="https://google.com/aimode"]',
        'a[href="/ai"]',
        'a[href^="/ai?"]',
        'a[href^="/ai/"]',
        'a[href="https://www.google.com/ai"]',
        'a[href^="https://www.google.com/ai?"]',
        'a[href^="https://www.google.com/ai/"]',
        'a[href="https://google.com/ai"]',
        'a[href^="https://google.com/ai?"]',
        'a[href^="https://google.com/ai/"]'
      ],
      localizedDirectSelectors: localized(GOOGLE_DOM.aiModeUi.localizedDirectSelectors),
      textCandidateSelectors: [
        '[role="tab"]',
        '[role="listitem"] a',
        '[role="listitem"] span',
        "button",
        '[role="button"]'
      ],
      // BP-09 Option D: anchors outside nav listitems are checked separately and skipped when
      // trimmed text exceeds 40 chars, avoiding regex normalization on long organic-result links.
      maxAnchorTextLength: 40,
      exactTexts: localized(GOOGLE_DOM.aiModeUi.exactTexts),
      navItemAncestor: '[role="listitem"]'
    },
    auxiliaryAi: {
      directSelectors: values(GOOGLE_DOM.auxiliaryAi.directSelectors),
      localizedDirectSelectors: localized(GOOGLE_DOM.auxiliaryAi.localizedDirectSelectors),
      // FRAGILE(google-dom, last verified NONE, see tests L-01/L-07): People Also Ask card wrapper selectors.
      paaCardSelectors: [
        '[jsname="yEVEwb"]',
        '[data-sgrd="true"]',
        "[data-q]",
        "div.related-question-pair"
      ],
      aiAttributionMarkers: localized(GOOGLE_DOM.auxiliaryAi.aiAttributionMarkers)
    }
  },
  // FRAGILE(google-dom, last verified 2026-12-18): result-type tabs are links in [role="listitem"]
  // inside a [role="navigation"]. #top_nav is the older container, kept as a fallback.
  searchTabs: {
    linkSelector: '[role="navigation"] [role="listitem"] a[href], #top_nav [role="listitem"] a[href]',
    itemAncestor: '[role="listitem"]'
  },
  tier2: {
    aiOverviews: values(GOOGLE_DOM.aiOverviews.tier2),
    aiModeUi: values(GOOGLE_DOM.aiModeUi.tier2),
    auxiliaryAi: values(GOOGLE_DOM.auxiliaryAi.tier2)
  },
  leakDetector: {
    // Limit leak scanning to headings, tabs and buttons so organic article titles aren't flagged (BP-04).
    candidateSelector: 'h1, h2, [role="heading"], [role="tab"], button',
    maxLabelTextLength: 60
  }
};
