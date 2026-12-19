/**
 * Builds and installs the declarativeNetRequest dynamic rules that redirect AI Mode URLs,
 * (optionally) force Web-only results, and redirect search tabs a district chose to hide.
 * Runs in: service worker.
 * Must never: touch subresource requests (xmlhttprequest/scripts/assets) or hosts other than
 * google.com / www.google.com; AI Mode redirect rules cover main_frame and sub_frame
 * navigations, and forceWebOnlySearch and hidden-tab rules cover main_frame navigations.
 * Shared with: background/service-worker.ts, shared/search-tabs.ts. shared/ai-mode-url.ts and
 * cleanHiddenTabUrl() mirror these redirects for in-page navigation (BP-05); they must stay in
 * sync (tests U-07, U-37).
 */

import { WEB_ONLY_ALLOWED_TBM, WEB_ONLY_ALLOWED_UDM, getHiddenTabs } from "../shared/search-tabs";
import { enqueueStorageOp } from "../shared/storage";
import type { RuntimeToggles } from "../shared/types";

type Rule = chrome.declarativeNetRequest.Rule;
type QueryTransform = chrome.declarativeNetRequest.QueryTransform;

/**
 * Every dynamic rule ID this extension owns; all are removed before each re-sync.
 */
export const ALL_MANAGED_RULE_IDS = [101, 102, 110, 111, 112, 120, 121, 122, 123, 130, 140, 141, 142, 143];

export const ACTION_REDIRECT = "redirect" as chrome.declarativeNetRequest.RuleActionType.REDIRECT;

export const ACTION_ALLOW = "allow" as chrome.declarativeNetRequest.RuleActionType.ALLOW;

export const RESOURCE_MAIN_FRAME = "main_frame" as chrome.declarativeNetRequest.ResourceType.MAIN_FRAME;

export const RESOURCE_SUB_FRAME = "sub_frame" as chrome.declarativeNetRequest.ResourceType.SUB_FRAME;

// FRAGILE(google-dom, last verified NONE, see tests L-02/L-06): udm=14 (Web-only results) and AI Mode session params aep, arv, mstk, csuir.
/**
 * Build the query transform used when redirecting out of AI Mode.
 * @param forceWebOnlySearch - true replaces udm with 14; false removes udm.
 * @returns DNR queryTransform that also strips AI Mode session params. Pure; never throws.
 */
export function createAiModeQueryTransform(forceWebOnlySearch: boolean): QueryTransform {
  if (forceWebOnlySearch) {
    return {
      addOrReplaceParams: [{ key: "udm", value: "14" }],
      removeParams: ["aep", "arv", "mstk", "csuir"]
    };
  }
  return {
    removeParams: ["udm", "aep", "arv", "mstk", "csuir"]
  };
}

// RE2 has no lookahead, so rule order is done with priorities: 101/102 (55) catch omnibox
// entries before generic AI Mode 110 (50); /ai and /aimode with a query (111, 50) keep the
// student's search, the queryless fallback 112 (45) goes to the homepage; 121 (44) drops repeated
// udm values; hidden tabs 140-143 (43) beat allow 120/122/123 (40), which exempt known tabs from the
// Web-only rewrite 130 (30).
// FRAGILE(google-dom, last verified NONE, see tests L-02/L-06): udm=50 = AI Mode, sourceid=chrome / aep= = omnibox entry, /ai and /aimode paths.
/**
 * Build the dynamic DNR rules for a policy.
 * @param policy - Effective policy.
 * @returns Rule list; [] when masterEnabled is false. Pure; never throws.
 */
export function buildDynamicRules(policy: RuntimeToggles): Rule[] {
  if (!policy.masterEnabled) {
    return [];
  }
  const rules: Rule[] = [];
  if (policy.blockAiModeNavigation) {
    rules.push({
      id: 101,
      priority: 55,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: createAiModeQueryTransform(policy.forceWebOnlySearch),
            fragment: "#rm_sg_omnibox"
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?(sourceid=chrome|aep=)[^#]*&udm=(0|%30)*(5|%35)(0|%30)(&|$)",
        resourceTypes: [RESOURCE_MAIN_FRAME, RESOURCE_SUB_FRAME]
      }
    });
    rules.push({
      id: 102,
      priority: 55,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: createAiModeQueryTransform(policy.forceWebOnlySearch),
            fragment: "#rm_sg_omnibox"
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?udm=(0|%30)*(5|%35)(0|%30)&[^#]*(sourceid=chrome|aep=)",
        resourceTypes: [RESOURCE_MAIN_FRAME, RESOURCE_SUB_FRAME]
      }
    });
    rules.push({
      id: 110,
      priority: 50,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: createAiModeQueryTransform(policy.forceWebOnlySearch),
            fragment: "#rm_sg_aimode"
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?udm=(0|%30)*(5|%35)(0|%30)(&|$)",
        resourceTypes: [RESOURCE_MAIN_FRAME, RESOURCE_SUB_FRAME]
      }
    });
    // BP-19 (owner decision 2026-11-21): /aimode?q=fractions keeps the search. The path becomes
    // /search and the same AI Mode query transform as 110 applies (q kept, udm/session params
    // cleaned), so the student lands on ordinary results instead of retyping on the homepage.
    rules.push({
      id: 111,
      priority: 50,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: createAiModeQueryTransform(policy.forceWebOnlySearch),
            fragment: "#rm_sg_aimode"
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(ai|aimode)(/[^?#]*)?\\?([^#]*&)?q=[^&#]",
        resourceTypes: [RESOURCE_MAIN_FRAME, RESOURCE_SUB_FRAME]
      }
    });
    rules.push({
      id: 112,
      priority: 45,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          url: "https://www.google.com/#rm_sg_aimode"
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(ai|aimode)(/|\\?|$)",
        resourceTypes: [RESOURCE_MAIN_FRAME, RESOURCE_SUB_FRAME]
      }
    });
  }
  if (policy.forceWebOnlySearch) {
    // A policy that forces Web results but allows AI Mode must still let AI Mode (50) open.
    const allowedUdm = policy.blockAiModeNavigation ? WEB_ONLY_ALLOWED_UDM : [...WEB_ONLY_ALLOWED_UDM, "50"];
    // Three small rules, not one: Chrome refuses a regex over its memory limit and then installs
    // none of the rules, which would also switch off the AI Mode redirects (test B-25).
    const allowGroups = [
      { id: 120, param: "udm", values: allowedUdm.filter((v) => /^\d+$/.test(v)) },
      { id: 122, param: "udm", values: allowedUdm.filter((v) => !/^\d+$/.test(v)) },
      { id: 123, param: "tbm", values: WEB_ONLY_ALLOWED_TBM }
    ];
    for (const { id, param, values } of allowGroups) {
      rules.push({
        id,
        priority: 40,
        action: {
          type: ACTION_ALLOW
        },
        condition: {
          regexFilter: `^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?${param}=(${values.join("|")})(&|$)`,
          // Google's tab values are case-sensitive: udm=VIDS shows the All tab, not Videos.
          isUrlFilterCaseSensitive: true,
          resourceTypes: [RESOURCE_MAIN_FRAME]
        }
      });
    }
    // Google obeys the last udm, so udm=2&udm=99 would be allowed as Images but show the All
    // tab. Google never repeats udm itself; dropping every copy lets rule 130 set Web.
    rules.push({
      id: 121,
      priority: 44,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            queryTransform: { removeParams: ["udm"] }
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?udm=[^&#]*&([^#]*&)?udm=",
        // Google and Chrome's queryTransform both read parameter names case-sensitively. Matching UDM=
        // here would redirect to the same URL, and that no-op would keep rule 130 from setting Web.
        isUrlFilterCaseSensitive: true,
        resourceTypes: [RESOURCE_MAIN_FRAME]
      }
    });
    rules.push({
      id: 130,
      priority: 30,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: {
              addOrReplaceParams: [{ key: "udm", value: "14" }]
            }
          }
        }
      },
      condition: {
        regexFilter: "^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?q=[^&#]",
        resourceTypes: [RESOURCE_MAIN_FRAME]
      }
    });
  }
  for (const tab of getHiddenTabs(policy)) {
    const values = [`udm=(${tab.udm.join("|")})`];
    if (tab.tbm.length > 0) {
      values.push(`tbm=(${tab.tbm.join("|")})`);
    }
    rules.push({
      id: tab.ruleId,
      priority: 43,
      action: {
        type: ACTION_REDIRECT,
        redirect: {
          transform: {
            path: "/search",
            queryTransform: policy.forceWebOnlySearch
              ? { addOrReplaceParams: [{ key: "udm", value: "14" }], removeParams: ["tbm"] }
              : { removeParams: ["udm", "tbm"] }
          }
        }
      },
      condition: {
        regexFilter: `^https://(www\\.)?google\\.com/(search|webhp)?\\?([^#]*&)?(${values.join("|")})(&|$)`,
        isUrlFilterCaseSensitive: true,
        resourceTypes: [RESOURCE_MAIN_FRAME]
      }
    });
  }
  return rules;
}

/**
 * Atomically replace this extension's dynamic rules with the rules for a policy.
 * @param policy - Effective policy.
 * @returns { activeRuleCount, error? }. Never throws; on failure error is set and the caller logs
 * ERR_DNR_SYNC_FAILED (rules Chrome already had stay in place).
 */
export async function syncDynamicRules(policy: RuntimeToggles): Promise<{ activeRuleCount: number; error?: string }> {
  return enqueueStorageOp(async () => {
    try {
      const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
      const removeRuleIds = Array.from(
        /* @__PURE__ */ new Set([...ALL_MANAGED_RULE_IDS, ...existingRules.map((rule) => rule.id)])
      );
      const addRules = buildDynamicRules(policy);
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds,
        addRules
      });
      return { activeRuleCount: addRules.length };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { activeRuleCount: 0, error: detail };
    }
  });
}
