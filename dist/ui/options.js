// src/shared/defaults.ts
var STRICT_LOCKDOWN_TOGGLES = {
  masterEnabled: true,
  hideAiOverviews: true,
  hideAiModeUi: true,
  blockAiModeNavigation: true,
  forceWebOnlySearch: true,
  hideAuxiliaryAiFeatures: true
};
var VALID_GRADE_BANDS = [
  "K-2",
  "3-5",
  "6-8",
  "9-12",
  "Staff",
  "Unassigned"
];
var FEATURE_TOGGLE_KEYS = [
  "masterEnabled",
  "hideAiOverviews",
  "hideAiModeUi",
  "blockAiModeNavigation",
  "forceWebOnlySearch",
  "hideAuxiliaryAiFeatures"
];
var TAB_TOGGLE_KEYS = [
  "hideForumsTab",
  "hideShortVideosTab",
  "hideShoppingTab",
  "hideVideosTab"
];
var TAB_TOGGLE_DEFAULTS = {
  hideForumsTab: false,
  hideShortVideosTab: false,
  hideShoppingTab: false,
  hideVideosTab: false
};
var ALL_TOGGLE_KEYS = [...FEATURE_TOGGLE_KEYS, ...TAB_TOGGLE_KEYS];
var TOGGLE_DEFAULTS = { ...STRICT_LOCKDOWN_TOGGLES, ...TAB_TOGGLE_DEFAULTS };
var GRADE_BAND_PRESETS = {
  "K-2": {
    label: "Grades K–2",
    subtitle: "Maximum Protection",
    toggles: {
      masterEnabled: true,
      hideAiOverviews: true,
      hideAiModeUi: true,
      blockAiModeNavigation: true,
      forceWebOnlySearch: true,
      hideAuxiliaryAiFeatures: true
    }
  },
  "3-5": {
    label: "Grades 3–5",
    subtitle: "Elementary Research",
    toggles: {
      masterEnabled: true,
      hideAiOverviews: true,
      hideAiModeUi: true,
      blockAiModeNavigation: true,
      forceWebOnlySearch: true,
      hideAuxiliaryAiFeatures: true
    }
  },
  "6-8": {
    label: "Grades 6–8",
    subtitle: "Middle School Standard Search",
    toggles: {
      masterEnabled: true,
      hideAiOverviews: true,
      hideAiModeUi: true,
      blockAiModeNavigation: true,
      forceWebOnlySearch: false,
      hideAuxiliaryAiFeatures: true
    }
  },
  "9-12": {
    label: "Grades 9–12",
    subtitle: "High School Guided AI Literacy",
    toggles: {
      masterEnabled: true,
      hideAiOverviews: false,
      hideAiModeUi: true,
      blockAiModeNavigation: true,
      forceWebOnlySearch: false,
      hideAuxiliaryAiFeatures: false
    }
  },
  Staff: {
    label: "Staff / Faculty",
    subtitle: "Unrestricted (Master Switch Off)",
    toggles: {
      masterEnabled: false,
      hideAiOverviews: false,
      hideAiModeUi: false,
      blockAiModeNavigation: false,
      forceWebOnlySearch: false,
      hideAuxiliaryAiFeatures: false
    }
  }
};
var METRIC_KEYS = [
  "overviewsHidden",
  "aiModeUiHidden",
  "aiModeRedirects",
  "omniboxFallbackRedirects",
  "auxAiHidden"
];
var STORAGE_KEYS = {
  LOCAL_OVERRIDES: "rmsg_local_overrides",
  TELEMETRY: "rmsg_telemetry",
  METRICS_RESET_EPOCH: "rmsg_metrics_reset_epoch",
  UNSUPPORTED_LANG_DATES: "rmsg_unsupported_lang_dates"
};
var MAX_DIAGNOSTIC_LOG_ENTRIES = 50;
var EXTRA_SELECTOR_CATEGORIES = ["overview", "aimode", "aux"];
var MAX_EXTRA_SELECTORS_PER_CATEGORY = 20;
var MAX_EXTRA_SELECTOR_LENGTH = 300;
function createEmptyExtraHideSelectors() {
  return {
    overview: [],
    aimode: [],
    aux: []
  };
}
function createEmptyMetrics() {
  return {
    overviewsHidden: 0,
    aiModeUiHidden: 0,
    aiModeRedirects: 0,
    omniboxFallbackRedirects: 0,
    auxAiHidden: 0
  };
}
function createInitialTelemetryState() {
  return {
    lifetimeMetrics: createEmptyMetrics(),
    diagnosticLog: []
  };
}

// src/shared/errors.ts
var ALL_ERROR_CODES = [
  "ERR_POLICY_INVALID",
  "ERR_DNR_SYNC_FAILED",
  "ERR_SELECTOR_SYNTAX",
  "ERR_SAFETY_GUARD_TRIPPED",
  "ERR_STORAGE_FAILURE",
  "WARN_NO_MANAGED_POLICY",
  "WARN_OMNIBOX_POLICY_MISSING",
  "WARN_UNSUPPORTED_UI_LANGUAGE",
  "WARN_AI_SURFACE_VISIBLE"
];
var ERROR_CATALOG = {
  ERR_POLICY_INVALID: {
    code: "ERR_POLICY_INVALID",
    severity: "error",
    title: "Invalid Managed Policy Configuration",
    remediationTemplate: "One or more fields in your Google Admin Console 'Policy for extensions' JSON are invalid (fields: {detail}). Invalid AI protection switches fell back to ON, and invalid search-tab switches to OFF. Regenerate valid JSON in the Admin Policy Generator tab (on a copy you install yourself) and re-save under Devices > Chrome > Apps & extensions."
  },
  ERR_DNR_SYNC_FAILED: {
    code: "ERR_DNR_SYNC_FAILED",
    severity: "error",
    title: "Dynamic Redirect Rule Sync Failed",
    remediationTemplate: "Chrome rejected a dynamic redirect rule update ({detail}). Reload the extension or verify Chrome version is 134+. If persistent, copy diagnostics and report to RaiseMark Support."
  },
  ERR_SELECTOR_SYNTAX: {
    code: "ERR_SELECTOR_SYNTAX",
    severity: "error",
    title: "DOM Selector Validation Error",
    remediationTemplate: "A bundled or custom extraHideSelectors CSS selector failed browser validation ({detail}). Other selectors and detection tiers remain active. Fix invalid managed extraHideSelectors JSON or update to the latest RaiseMark: AI Search Controls for K-12 release."
  },
  ERR_SAFETY_GUARD_TRIPPED: {
    code: "ERR_SAFETY_GUARD_TRIPPED",
    severity: "error",
    title: "Organic Results Safety Guard Tripped",
    remediationTemplate: "Safety Guard prevented hiding core Google Search results ({detail}). Google likely changed its page structure. Check for an extension update."
  },
  ERR_STORAGE_FAILURE: {
    code: "ERR_STORAGE_FAILURE",
    severity: "error",
    title: "Extension Storage Read/Write Error",
    remediationTemplate: "Browser extension storage error ({detail}). Check Chrome profile disk quota or reload the browser."
  },
  WARN_NO_MANAGED_POLICY: {
    code: "WARN_NO_MANAGED_POLICY",
    severity: "warning",
    title: "No Google Admin Console Policy Detected",
    remediationTemplate: "No Google Admin Console policy detected. Strict Maximum Lockdown defaults are active (or local test toggles on unmanaged devices). To configure by grade level, paste JSON from the Admin Policy Generator (on a copy you install yourself) into Devices > Chrome > Apps & extensions > Policy for extensions."
  },
  WARN_OMNIBOX_POLICY_MISSING: {
    code: "WARN_OMNIBOX_POLICY_MISSING",
    severity: "warning",
    title: "Chrome Native Omnibox AI Mode Policy Not Configured",
    remediationTemplate: "An AI Mode click arrived from Chrome's native Omnibox or New Tab Page and was silently blocked. To remove the native browser button itself, set AIModeSettings = 'Do not allow' (1) under Devices > Chrome > Settings > Users & browsers for this grade OU (Chrome/ChromeOS 138+)."
  },
  WARN_UNSUPPORTED_UI_LANGUAGE: {
    code: "WARN_UNSUPPORTED_UI_LANGUAGE",
    severity: "warning",
    title: "Unsupported Google UI Language Detected",
    remediationTemplate: "Google Search rendered in UI language '{detail}', which is outside the supported English and Spanish text-matching sets. Language-neutral structural selectors and AI Mode URL redirects remain active, while label-based fallback matching may miss translated headings or buttons."
  },
  WARN_AI_SURFACE_VISIBLE: {
    code: "WARN_AI_SURFACE_VISIBLE",
    severity: "warning",
    title: "Possible Unhidden AI Surface Detected",
    remediationTemplate: "A visible AI heading or button remained unhidden after DOM sweep (category: {detail}). Google likely changed its Search markup. Check for a RaiseMark: AI Search Controls for K-12 update or push hotfix CSS selectors via managed extraHideSelectors."
  }
};
function formatRemediation(code, detail) {
  const entry = ERROR_CATALOG[code];
  const sanitizedDetail = typeof detail === "string" && detail.trim().length > 0 ? detail.trim().replace(/\s+/g, " ").slice(0, 240) : "unspecified";
  return entry.remediationTemplate.replace("{detail}", sanitizedDetail);
}
function getTodayDateBucket(now = /* @__PURE__ */ new Date()) {
  return now.toISOString().slice(0, 10);
}
function createDiagnosticEntry(code, detail, dateBucket) {
  const catalogEntry = ERROR_CATALOG[code];
  const date = dateBucket ?? getTodayDateBucket();
  const cleanDetail = detail.trim().replace(/\s+/g, " ").slice(0, 240);
  return {
    code,
    severity: catalogEntry.severity,
    title: catalogEntry.title,
    detail: cleanDetail,
    remediation: formatRemediation(code, cleanDetail),
    count: 1,
    firstSeenDate: date,
    lastSeenDate: date
  };
}

// src/shared/policy.ts
function isValidGradeBand(value) {
  return typeof value === "string" && VALID_GRADE_BANDS.includes(value);
}
function isUnlockableInstall(installType) {
  return installType === "normal" || installType === "development";
}
function trimCssWhitespace(value) {
  return value.replace(/^[ \t\n\f\r]+|[ \t\n\f\r]+$/g, "");
}
function parseExtraHideSelectors(raw) {
  const value = createEmptyExtraHideSelectors();
  if (raw === null || raw === void 0 || typeof raw !== "object" || Array.isArray(raw)) {
    return { value, valid: false };
  }
  const obj = raw;
  let valid = true;
  const allowedKeys = new Set(EXTRA_SELECTOR_CATEGORIES);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      valid = false;
    }
  }
  for (const category of EXTRA_SELECTOR_CATEGORIES) {
    if (!(category in obj) || obj[category] === void 0) {
      continue;
    }
    const rawList = obj[category];
    if (!Array.isArray(rawList) || rawList.length > MAX_EXTRA_SELECTORS_PER_CATEGORY) {
      valid = false;
      continue;
    }
    for (const item of rawList) {
      if (typeof item !== "string") {
        valid = false;
        continue;
      }
      const trimmed = trimCssWhitespace(item);
      if (trimmed.length === 0 || trimmed.length > MAX_EXTRA_SELECTOR_LENGTH) {
        valid = false;
        continue;
      }
      value[category].push(trimmed);
    }
  }
  return { value, valid };
}
function parsePolicy(managedRaw, localRaw, now = /* @__PURE__ */ new Date(), installType) {
  const evaluatedAt = now.toISOString();
  const errors = [];
  const hasManagedKeys = managedRaw !== null && managedRaw !== void 0 && typeof managedRaw === "object" && !Array.isArray(managedRaw) && Object.keys(managedRaw).length > 0;
  if (!hasManagedKeys) {
    errors.push({
      code: "WARN_NO_MANAGED_POLICY",
      detail: "chrome.storage.managed returned no policy keys"
    });
    const toggles2 = { ...TOGGLE_DEFAULTS };
    if (!isUnlockableInstall(installType)) {
      const policy3 = {
        ...toggles2,
        gradeBand: "Unassigned",
        extraHideSelectors: createEmptyExtraHideSelectors(),
        source: "admin-no-policy",
        isManaged: true,
        invalidFields: [],
        evaluatedAt
      };
      return { policy: policy3, errors };
    }
    let gradeBand2 = "Unassigned";
    let appliedLocalOverride = false;
    if (localRaw !== null && localRaw !== void 0 && typeof localRaw === "object") {
      for (const key of ALL_TOGGLE_KEYS) {
        if (typeof localRaw[key] === "boolean") {
          toggles2[key] = localRaw[key];
          appliedLocalOverride = true;
        }
      }
      if (isValidGradeBand(localRaw.gradeBand)) {
        gradeBand2 = localRaw.gradeBand;
        appliedLocalOverride = true;
      }
    }
    const policy2 = {
      ...toggles2,
      gradeBand: gradeBand2,
      // Custom hotfix selectors are managed-only (BP-04): ignore any localRaw.extraHideSelectors.
      extraHideSelectors: createEmptyExtraHideSelectors(),
      source: appliedLocalOverride ? "local-unmanaged" : "defaults",
      isManaged: false,
      invalidFields: [],
      evaluatedAt
    };
    return { policy: policy2, errors };
  }
  const invalidFields = [];
  const toggles = { ...TOGGLE_DEFAULTS };
  for (const key of ALL_TOGGLE_KEYS) {
    if (key in managedRaw && managedRaw[key] !== void 0) {
      const rawValue = managedRaw[key];
      if (typeof rawValue === "boolean") {
        toggles[key] = rawValue;
      } else {
        invalidFields.push(key);
        toggles[key] = TOGGLE_DEFAULTS[key];
      }
    }
  }
  let gradeBand = "Unassigned";
  if ("gradeBand" in managedRaw && managedRaw.gradeBand !== void 0) {
    if (isValidGradeBand(managedRaw.gradeBand)) {
      gradeBand = managedRaw.gradeBand;
    } else {
      invalidFields.push("gradeBand");
      gradeBand = "Unassigned";
    }
  }
  let extraHideSelectors = createEmptyExtraHideSelectors();
  if ("extraHideSelectors" in managedRaw && managedRaw.extraHideSelectors !== void 0) {
    const parsedExtras = parseExtraHideSelectors(managedRaw.extraHideSelectors);
    extraHideSelectors = parsedExtras.value;
    if (!parsedExtras.valid) {
      invalidFields.push("extraHideSelectors");
    }
  }
  if (invalidFields.length > 0) {
    errors.push({
      code: "ERR_POLICY_INVALID",
      detail: invalidFields.join(", ")
    });
  }
  const policy = {
    ...toggles,
    gradeBand,
    extraHideSelectors,
    source: invalidFields.length > 0 ? "managed-degraded" : "managed",
    isManaged: true,
    invalidFields,
    evaluatedAt
  };
  return { policy, errors };
}
function formatAdminConsolePolicyJson(config) {
  const formatted = {
    gradeBand: { Value: config.gradeBand },
    masterEnabled: { Value: Boolean(config.masterEnabled) },
    hideAiOverviews: { Value: Boolean(config.hideAiOverviews) },
    hideAiModeUi: { Value: Boolean(config.hideAiModeUi) },
    blockAiModeNavigation: { Value: Boolean(config.blockAiModeNavigation) },
    forceWebOnlySearch: { Value: Boolean(config.forceWebOnlySearch) },
    hideAuxiliaryAiFeatures: { Value: Boolean(config.hideAuxiliaryAiFeatures) }
  };
  for (const key of TAB_TOGGLE_KEYS) {
    if (config[key]) {
      formatted[key] = { Value: true };
    }
  }
  if (config.extraHideSelectors) {
    const extraValue = {};
    for (const category of EXTRA_SELECTOR_CATEGORIES) {
      const rawList = config.extraHideSelectors[category];
      if (!Array.isArray(rawList)) {
        continue;
      }
      const cleaned = rawList.filter((item) => typeof item === "string").map((item) => trimCssWhitespace(item)).filter((item) => item.length > 0);
      if (cleaned.length > 0) {
        extraValue[category] = cleaned;
      }
    }
    if (Object.keys(extraValue).length > 0) {
      formatted.extraHideSelectors = { Value: extraValue };
    }
  }
  return formatted;
}
function validatePolicyDraft(config) {
  const errors = [];
  if (!isValidGradeBand(config.gradeBand)) {
    errors.push(`Invalid grade band "${String(config.gradeBand)}".`);
  }
  if (config.extraHideSelectors !== void 0) {
    if (config.extraHideSelectors === null || typeof config.extraHideSelectors !== "object" || Array.isArray(config.extraHideSelectors)) {
      errors.push("extraHideSelectors must be an object.");
    } else {
      for (const category of EXTRA_SELECTOR_CATEGORIES) {
        const rawList = config.extraHideSelectors[category];
        if (rawList === void 0) {
          continue;
        }
        if (!Array.isArray(rawList)) {
          errors.push(`extraHideSelectors.${category} must be an array.`);
          continue;
        }
        if (rawList.length > MAX_EXTRA_SELECTORS_PER_CATEGORY) {
          errors.push(`extraHideSelectors.${category} allows at most ${MAX_EXTRA_SELECTORS_PER_CATEGORY} selectors.`);
        }
        for (const item of rawList) {
          if (typeof item !== "string") {
            errors.push(`extraHideSelectors.${category} must contain strings only.`);
            break;
          }
          if (trimCssWhitespace(item).length > MAX_EXTRA_SELECTOR_LENGTH) {
            errors.push(`extraHideSelectors.${category} exceeds ${MAX_EXTRA_SELECTOR_LENGTH} characters per selector.`);
            break;
          }
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

// src/shared/storage.ts
var storageQueueTail = Promise.resolve();
function sanitizeMetrics(raw) {
  const metrics = createEmptyMetrics();
  if (!raw || typeof raw !== "object") {
    return metrics;
  }
  const obj = raw;
  for (const key of METRIC_KEYS) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      metrics[key] = Math.floor(val);
    }
  }
  return metrics;
}
function sanitizeDiagnosticLog(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const validCodes = new Set(ALL_ERROR_CODES);
  const entries = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const candidate = item;
    if (typeof candidate.code !== "string" || !validCodes.has(candidate.code)) {
      continue;
    }
    const code = candidate.code;
    const detail = typeof candidate.detail === "string" ? candidate.detail : "";
    const firstSeenDate = typeof candidate.firstSeenDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(candidate.firstSeenDate) ? candidate.firstSeenDate : getTodayDateBucket();
    const lastSeenDate = typeof candidate.lastSeenDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(candidate.lastSeenDate) ? candidate.lastSeenDate : firstSeenDate;
    const count = typeof candidate.count === "number" && Number.isFinite(candidate.count) && candidate.count > 0 ? Math.floor(candidate.count) : 1;
    const base = createDiagnosticEntry(code, detail, firstSeenDate);
    entries.push({
      ...base,
      count,
      firstSeenDate,
      lastSeenDate
    });
    if (entries.length >= MAX_DIAGNOSTIC_LOG_ENTRIES) {
      break;
    }
  }
  return entries;
}
function normalizeTelemetryState(raw) {
  const initial = createInitialTelemetryState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return initial;
  }
  const obj = raw;
  return {
    lifetimeMetrics: sanitizeMetrics(obj.lifetimeMetrics),
    diagnosticLog: sanitizeDiagnosticLog(obj.diagnosticLog)
  };
}

// src/ui/policy-generator-core.ts
var EXTRA_SELECTOR_LABELS = {
  overview: "AI Overview selectors",
  aimode: "AI Mode UI selectors",
  aux: "Auxiliary AI selectors"
};
var PRIMARY_BANDS = ["K-2", "3-5", "6-8", "9-12"];
var ALL_BANDS = ["K-2", "3-5", "6-8", "9-12", "Staff"];
var TOGGLE_LABELS = {
  masterEnabled: "Master Protection Switch",
  hideAiOverviews: "Hide AI Overviews",
  hideAiModeUi: "Hide AI Mode Buttons & Tabs",
  blockAiModeNavigation: "Block & Redirect AI Mode URLs",
  forceWebOnlySearch: "Force Web-Only Search (udm=14)",
  hideAuxiliaryAiFeatures: "Hide Auxiliary AI (Labs / Lens / Follow-Ups)",
  hideForumsTab: "Hide Forums Tab",
  hideShortVideosTab: "Hide Short Videos Tab",
  hideShoppingTab: "Hide Shopping Tab",
  hideVideosTab: "Hide Videos Tab"
};
var mountInstanceCounter = 0;
function createDefaultBandStates() {
  return {
    "K-2": { ...GRADE_BAND_PRESETS["K-2"].toggles, ...TAB_TOGGLE_DEFAULTS },
    "3-5": { ...GRADE_BAND_PRESETS["3-5"].toggles, ...TAB_TOGGLE_DEFAULTS },
    "6-8": { ...GRADE_BAND_PRESETS["6-8"].toggles, ...TAB_TOGGLE_DEFAULTS },
    "9-12": { ...GRADE_BAND_PRESETS["9-12"].toggles, ...TAB_TOGGLE_DEFAULTS },
    Staff: { ...GRADE_BAND_PRESETS.Staff.toggles, ...TAB_TOGGLE_DEFAULTS }
  };
}
function createDefaultExtraRawStates() {
  return {
    "K-2": { overview: "", aimode: "", aux: "" },
    "3-5": { overview: "", aimode: "", aux: "" },
    "6-8": { overview: "", aimode: "", aux: "" },
    "9-12": { overview: "", aimode: "", aux: "" },
    Staff: { overview: "", aimode: "", aux: "" }
  };
}
function parseExtraSelectorsInput(raw, checkSyntax = true) {
  const selectors = raw.split(/\r?\n/).map((line) => trimCssWhitespace(line)).filter((line) => line.length > 0);
  if (selectors.length > MAX_EXTRA_SELECTORS_PER_CATEGORY) {
    return {
      selectors,
      error: `At most ${MAX_EXTRA_SELECTORS_PER_CATEGORY} selectors per category are allowed.`
    };
  }
  for (const line of selectors) {
    if (line.length > MAX_EXTRA_SELECTOR_LENGTH) {
      return {
        selectors,
        error: `Each selector must be at most ${MAX_EXTRA_SELECTOR_LENGTH} characters.`
      };
    }
  }
  if (checkSyntax && typeof document !== "undefined" && typeof document.createDocumentFragment === "function") {
    const probe = document.createDocumentFragment();
    for (const line of selectors) {
      try {
        probe.querySelector(line);
      } catch {
        return {
          selectors,
          error: `Invalid CSS selector syntax: "${line.slice(0, 60)}"`
        };
      }
    }
  }
  return { selectors, error: null };
}
function buildBandAdminJsonString(gradeBand, toggles, extraHideSelectors) {
  const payload = formatAdminConsolePolicyJson({
    gradeBand,
    ...toggles,
    extraHideSelectors
  });
  return JSON.stringify(payload, null, 2);
}
async function copyTextToClipboard(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
  }
  if (typeof document === "undefined" || !document.body) {
    return false;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.className = "visually-hidden";
  document.body.append(textarea);
  textarea.select();
  let copied = false;
  try {
    copied = typeof document.execCommand === "function" && document.execCommand("copy");
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}
function triggerFileDownload(filename, content, mimeType = "application/json") {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  link.className = "visually-hidden";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1e3);
}
function syncFieldErrorLink(input, errorId, shown) {
  const existing = (input.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id.length > 0 && id !== errorId);
  if (shown) {
    existing.push(errorId);
  }
  if (existing.length > 0) {
    input.setAttribute("aria-describedby", existing.join(" "));
  } else {
    input.removeAttribute("aria-describedby");
  }
}
function mountPolicyGenerator(container, options) {
  mountInstanceCounter += 1;
  const idPrefix = `rm-pg-${mountInstanceCounter}`;
  let bandStates = createDefaultBandStates();
  let extraRawStates = createDefaultExtraRawStates();
  let showStaffBand = false;
  container.replaceChildren();
  const root = document.createElement("div");
  root.className = "pg-root";
  const errorAnnouncer = document.createElement("div");
  errorAnnouncer.setAttribute("aria-live", "polite");
  errorAnnouncer.className = "visually-hidden";
  root.append(errorAnnouncer);
  const introCard = document.createElement("section");
  introCard.className = "rm-card";
  const introTitle = document.createElement("h2");
  introTitle.className = "rm-section-title";
  introTitle.textContent = "4-Band Google Admin Console Policy Generator";
  const introDesc = document.createElement("p");
  introDesc.className = "rm-section-subtitle";
  introDesc.textContent = "Configure grade-band controls below, then paste each OU JSON into Google Admin Console under Devices → Chrome → Apps & extensions → Users & browsers → Policy for extensions.";
  const udmCallout = document.createElement("div");
  udmCallout.className = "rm-callout rm-callout-amber mt-sm";
  const udmText = document.createElement("span");
  udmText.textContent = "Note: Google's Web-only mode (udm=14) hides AI Overviews while keeping the Images, Videos, Short videos, Forums, Shopping, News, and Books tabs working, but also hides Knowledge Panels, Calculator, Unit Converter, and Dictionary cards. Recommended ON for Grades K–5 and OFF for Grades 6–12.";
  udmCallout.append(udmText);
  introCard.append(introTitle, introDesc, udmCallout);
  root.append(introCard);
  const toolbar = document.createElement("div");
  toolbar.className = "pg-toolbar";
  const leftButtons = document.createElement("div");
  leftButtons.className = "btn-row";
  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "rm-btn";
  resetBtn.textContent = "Reset to Recommended Presets";
  const staffToggleBtn = document.createElement("button");
  staffToggleBtn.type = "button";
  staffToggleBtn.className = "rm-btn";
  staffToggleBtn.setAttribute("aria-pressed", "false");
  staffToggleBtn.textContent = "Show Staff OU Preset";
  leftButtons.append(resetBtn, staffToggleBtn);
  const rightButtons = document.createElement("div");
  rightButtons.className = "btn-row";
  const downloadAllBtn = document.createElement("button");
  downloadAllBtn.type = "button";
  downloadAllBtn.className = "rm-btn rm-btn-navy";
  downloadAllBtn.textContent = "Download All 4 JSON Files";
  rightButtons.append(downloadAllBtn);
  toolbar.append(leftButtons, rightButtons);
  root.append(toolbar);
  const statusLine = document.createElement("p");
  statusLine.className = "status-line";
  statusLine.setAttribute("role", "status");
  statusLine.setAttribute("aria-live", "polite");
  root.append(statusLine);
  const setStatus = (message, isError = false) => {
    statusLine.textContent = message;
    statusLine.classList.toggle("status-line-error", isError);
    options?.onStatus?.(message);
  };
  const matrix = document.createElement("div");
  matrix.className = "pg-matrix";
  const cardRefs = {};
  for (const band of ALL_BANDS) {
    const preset = GRADE_BAND_PRESETS[band];
    const article = document.createElement("article");
    article.className = "band-card";
    article.dataset.gradeBand = band;
    if (band === "Staff") {
      article.hidden = !showStaffBand;
    }
    const header = document.createElement("div");
    header.className = "band-card-header";
    const title = document.createElement("h3");
    title.className = "band-card-title";
    title.textContent = band === "Staff" ? preset.label : `${preset.label} (${band})`;
    const subtitle = document.createElement("p");
    subtitle.className = "band-card-subtitle";
    subtitle.textContent = preset.subtitle;
    header.append(title, subtitle);
    const reminder = document.createElement("div");
    reminder.className = "band-reminder";
    reminder.dataset.aimodeReminder = band;
    reminder.append(
      document.createTextNode("Also set "),
      (() => {
        const code = document.createElement("code");
        code.textContent = "AIModeSettings = Do not allow (1)";
        return code;
      })(),
      document.createTextNode(" in this OU")
    );
    const togglesContainer = document.createElement("div");
    togglesContainer.className = "band-toggles";
    const toggleInputs = {};
    const toggleItems = {};
    for (const key of ALL_TOGGLE_KEYS) {
      if (key === TAB_TOGGLE_KEYS[0]) {
        const tabsHint = document.createElement("p");
        tabsHint.className = "field-hint";
        tabsHint.textContent = "Optional: hide search tabs. Off by default, and only added to the JSON when on.";
        togglesContainer.append(tabsHint);
      }
      const item = document.createElement("div");
      item.className = "band-toggle-item";
      const inputId = `${idPrefix}-${band}-${key}`;
      const label = document.createElement("label");
      label.htmlFor = inputId;
      label.className = "band-toggle-label";
      label.textContent = TOGGLE_LABELS[key];
      const input = document.createElement("input");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.className = "rm-switch";
      input.id = inputId;
      input.dataset.gradeBand = band;
      input.dataset.toggleKey = key;
      input.checked = bandStates[band][key];
      input.addEventListener("change", () => {
        bandStates[band][key] = input.checked;
        renderBandCard(band);
      });
      toggleInputs[key] = input;
      toggleItems[key] = item;
      item.append(label, input);
      togglesContainer.append(item);
    }
    const advancedDetails = document.createElement("details");
    advancedDetails.className = "band-advanced";
    advancedDetails.dataset.advancedBand = band;
    const advancedSummary = document.createElement("summary");
    advancedSummary.className = "band-advanced-summary";
    advancedSummary.textContent = "Advanced: Extra Hide Selectors (Hotfix)";
    const advancedBody = document.createElement("div");
    advancedBody.className = "band-advanced-body";
    const hintId = `${idPrefix}-${band}-extra-hint`;
    const advancedHint = document.createElement("p");
    advancedHint.id = hintId;
    advancedHint.className = "field-hint";
    advancedHint.textContent = `Optional CSS selectors (one per line, max ${MAX_EXTRA_SELECTORS_PER_CATEGORY} per category, max ${MAX_EXTRA_SELECTOR_LENGTH} chars each). Only emitted in JSON when filled.`;
    advancedBody.append(advancedHint);
    const extraTextareas = {};
    const extraErrors = {};
    for (const category of EXTRA_SELECTOR_CATEGORIES) {
      const row = document.createElement("div");
      row.className = "field-row";
      const inputId = `${idPrefix}-${band}-extra-${category}`;
      const errorId = `${inputId}-error`;
      const label = document.createElement("label");
      label.htmlFor = inputId;
      label.className = "field-label";
      label.textContent = EXTRA_SELECTOR_LABELS[category];
      const textarea = document.createElement("textarea");
      textarea.id = inputId;
      textarea.name = `${band}-extra-${category}`;
      textarea.className = "rm-textarea";
      textarea.rows = 2;
      textarea.setAttribute("autocorrect", "off");
      textarea.setAttribute("autocapitalize", "none");
      textarea.spellcheck = false;
      textarea.setAttribute("aria-invalid", "false");
      textarea.setAttribute("aria-describedby", hintId);
      textarea.dataset.gradeBand = band;
      textarea.dataset.extraCategory = category;
      const errorEl = document.createElement("p");
      errorEl.id = errorId;
      errorEl.className = "field-error";
      errorEl.hidden = true;
      textarea.addEventListener("input", () => {
        extraRawStates[band][category] = textarea.value;
        renderBandCard(band);
        if (textarea.getAttribute("aria-invalid") === "true") {
          const check = parseExtraSelectorsInput(textarea.value);
          if (!check.error) {
            textarea.setAttribute("aria-invalid", "false");
            errorEl.textContent = "";
            errorEl.hidden = true;
            syncFieldErrorLink(textarea, errorId, false);
          }
        }
      });
      textarea.addEventListener("blur", () => {
        validateExtraCategory(band, category, true);
      });
      extraTextareas[category] = textarea;
      extraErrors[category] = errorEl;
      row.append(label, textarea, errorEl);
      advancedBody.append(row);
    }
    advancedDetails.append(advancedSummary, advancedBody);
    const pre = document.createElement("pre");
    pre.className = "json-preview";
    const codeEl = document.createElement("code");
    codeEl.dataset.jsonOutput = band;
    pre.append(codeEl);
    const actions = document.createElement("div");
    actions.className = "band-actions";
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "rm-btn rm-btn-primary rm-btn-sm";
    copyBtn.dataset.copyBand = band;
    const copySr = document.createElement("span");
    copySr.className = "visually-hidden";
    copySr.textContent = ` for ${band}`;
    copyBtn.append(document.createTextNode("Copy Google Admin Console JSON"), copySr);
    copyBtn.addEventListener("click", async () => {
      const extraValidation = collectAndValidateBandExtras(band);
      const draftCheck = validatePolicyDraft({
        gradeBand: band,
        extraHideSelectors: extraValidation.selectors
      });
      const validationError = extraValidation.firstError ?? draftCheck.errors[0];
      if (validationError) {
        cardRefs[band].advancedDetails.open = true;
        setStatus(`Fix invalid selector before copying ${band} JSON: ${validationError}`, true);
        return;
      }
      const jsonText = buildBandAdminJsonString(band, bandStates[band], extraValidation.selectors);
      const copied = await copyTextToClipboard(jsonText);
      if (!copied) {
        setStatus(`Could not copy ${band} JSON automatically. Select and copy from the preview box.`, true);
        return;
      }
      setStatus(`Copied Google Admin Console JSON for ${band}.`);
    });
    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "rm-btn rm-btn-sm";
    dlBtn.dataset.downloadBand = band;
    const dlSr = document.createElement("span");
    dlSr.className = "visually-hidden";
    dlSr.textContent = ` for ${band}`;
    dlBtn.append(document.createTextNode("Download .json"), dlSr);
    dlBtn.addEventListener("click", () => {
      const extraValidation = collectAndValidateBandExtras(band);
      const draftCheck = validatePolicyDraft({
        gradeBand: band,
        extraHideSelectors: extraValidation.selectors
      });
      const validationError = extraValidation.firstError ?? draftCheck.errors[0];
      if (validationError) {
        cardRefs[band].advancedDetails.open = true;
        setStatus(`Fix invalid selector before downloading ${band} JSON: ${validationError}`, true);
        return;
      }
      const jsonText = buildBandAdminJsonString(band, bandStates[band], extraValidation.selectors);
      triggerFileDownload(`raisemark-ai-search-controls-${band}.json`, jsonText);
      setStatus(`Downloaded raisemark-ai-search-controls-${band}.json.`);
    });
    actions.append(copyBtn, dlBtn);
    article.append(header, reminder, togglesContainer, advancedDetails, pre, actions);
    matrix.append(article);
    cardRefs[band] = {
      article,
      reminder,
      advancedDetails,
      codeEl,
      toggleInputs,
      toggleItems,
      extraTextareas,
      extraErrors
    };
  }
  root.append(matrix);
  container.append(root);
  function validateExtraCategory(band, category, announceError) {
    const refs = cardRefs[band];
    const textarea = refs.extraTextareas[category];
    const errorEl = refs.extraErrors[category];
    const parsed = parseExtraSelectorsInput(extraRawStates[band][category]);
    const hasError = parsed.error !== null;
    textarea.setAttribute("aria-invalid", hasError ? "true" : "false");
    errorEl.textContent = parsed.error ?? "";
    errorEl.hidden = !hasError;
    syncFieldErrorLink(textarea, errorEl.id, hasError);
    if (hasError && announceError) {
      errorAnnouncer.textContent = "";
      errorAnnouncer.textContent = `${EXTRA_SELECTOR_LABELS[category]} (${band}): ${parsed.error}`;
    }
    return parsed;
  }
  function collectAndValidateBandExtras(band) {
    const selectors = {};
    let firstError = null;
    for (const category of EXTRA_SELECTOR_CATEGORIES) {
      const parsed = validateExtraCategory(band, category, false);
      selectors[category] = parsed.selectors;
      if (!firstError && parsed.error) {
        firstError = parsed.error;
      }
    }
    return { selectors, firstError };
  }
  function getBandExtraSelectors(band) {
    return {
      overview: parseExtraSelectorsInput(extraRawStates[band].overview, false).selectors,
      aimode: parseExtraSelectorsInput(extraRawStates[band].aimode, false).selectors,
      aux: parseExtraSelectorsInput(extraRawStates[band].aux, false).selectors
    };
  }
  function renderBandCard(band) {
    const refs = cardRefs[band];
    const toggles = bandStates[band];
    for (const key of ALL_TOGGLE_KEYS) {
      refs.toggleInputs[key].checked = toggles[key];
      if (key !== "masterEnabled") {
        refs.toggleItems[key].classList.toggle("band-toggle-item-paused", !toggles.masterEnabled);
      }
    }
    const showAiModeReminder = toggles.masterEnabled && (toggles.blockAiModeNavigation || toggles.hideAiModeUi);
    refs.reminder.hidden = !showAiModeReminder;
    refs.codeEl.textContent = buildBandAdminJsonString(band, toggles, getBandExtraSelectors(band));
  }
  function renderAllBands() {
    for (const band of ALL_BANDS) {
      renderBandCard(band);
    }
  }
  resetBtn.addEventListener("click", () => {
    bandStates = createDefaultBandStates();
    extraRawStates = createDefaultExtraRawStates();
    for (const band of ALL_BANDS) {
      const refs = cardRefs[band];
      for (const category of EXTRA_SELECTOR_CATEGORIES) {
        const textarea = refs.extraTextareas[category];
        const errorEl = refs.extraErrors[category];
        textarea.value = "";
        textarea.setAttribute("aria-invalid", "false");
        errorEl.textContent = "";
        errorEl.hidden = true;
        syncFieldErrorLink(textarea, errorEl.id, false);
      }
    }
    renderAllBands();
    setStatus("Reset all grade-band cards to recommended K–12 presets.");
  });
  staffToggleBtn.addEventListener("click", () => {
    showStaffBand = !showStaffBand;
    cardRefs.Staff.article.hidden = !showStaffBand;
    staffToggleBtn.setAttribute("aria-pressed", String(showStaffBand));
    staffToggleBtn.textContent = showStaffBand ? "Hide Staff OU Preset" : "Show Staff OU Preset";
  });
  downloadAllBtn.addEventListener("click", () => {
    const validatedBands = [];
    let firstError = null;
    for (const band of PRIMARY_BANDS) {
      const extraValidation = collectAndValidateBandExtras(band);
      const draftCheck = validatePolicyDraft({
        gradeBand: band,
        extraHideSelectors: extraValidation.selectors
      });
      const bandError = extraValidation.firstError ?? draftCheck.errors[0];
      if (bandError) {
        cardRefs[band].advancedDetails.open = true;
        if (!firstError) {
          firstError = `${band}: ${bandError}`;
        }
      }
      validatedBands.push({ band, selectors: extraValidation.selectors });
    }
    if (firstError) {
      setStatus(`Fix invalid selector before downloading JSON files (${firstError}).`, true);
      return;
    }
    for (const { band, selectors } of validatedBands) {
      const jsonText = buildBandAdminJsonString(band, bandStates[band], selectors);
      triggerFileDownload(`raisemark-ai-search-controls-${band}.json`, jsonText);
    }
    setStatus("Downloaded all 4 grade-band JSON files (K-2, 3-5, 6-8, 9-12).");
  });
  renderAllBands();
}

// src/ui/options.ts
var RESET_CONFIRM_WINDOW_MS = 1e4;
function sortDiagnosticEntries(entries) {
  return [...entries].sort((a, b) => {
    if (a.severity !== b.severity) {
      return a.severity === "error" ? -1 : 1;
    }
    if (a.lastSeenDate !== b.lastSeenDate) {
      return b.lastSeenDate.localeCompare(a.lastSeenDate);
    }
    if (a.count !== b.count) {
      return b.count - a.count;
    }
    return a.code.localeCompare(b.code);
  });
}
function buildZeroPiiDiagnosticBundle(snapshot) {
  const { policy, telemetry } = snapshot;
  return {
    schemaVersion: 1,
    extensionVersion: snapshot.extensionVersion,
    generatedAtDate: snapshot.generatedAtDate,
    activeRuleCount: snapshot.activeRuleCount,
    policy: {
      gradeBand: policy.gradeBand,
      source: policy.source,
      isManaged: policy.isManaged,
      masterEnabled: policy.masterEnabled,
      hideAiOverviews: policy.hideAiOverviews,
      hideAiModeUi: policy.hideAiModeUi,
      blockAiModeNavigation: policy.blockAiModeNavigation,
      forceWebOnlySearch: policy.forceWebOnlySearch,
      hideAuxiliaryAiFeatures: policy.hideAuxiliaryAiFeatures,
      hideForumsTab: policy.hideForumsTab,
      hideShortVideosTab: policy.hideShortVideosTab,
      hideShoppingTab: policy.hideShoppingTab,
      hideVideosTab: policy.hideVideosTab,
      extraHideSelectors: {
        overview: [...policy.extraHideSelectors?.overview ?? []],
        aimode: [...policy.extraHideSelectors?.aimode ?? []],
        aux: [...policy.extraHideSelectors?.aux ?? []]
      },
      invalidFields: [...policy.invalidFields]
    },
    metrics: {
      lifetime: { ...telemetry.lifetimeMetrics }
    },
    diagnosticLog: sortDiagnosticEntries(telemetry.diagnosticLog)
  };
}
function escapeCsvCell(value) {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function buildMetricsCsv(snapshot) {
  const header = [
    "RowType",
    "DateBucket",
    "GradeBand",
    "ExtensionVersion",
    "OverviewsHidden",
    "AiModeUiHidden",
    "AiModeRedirects",
    "OmniboxFallbackRedirects",
    "AuxAiHidden"
  ];
  const rows = [
    [
      "LIFETIME_TOTAL",
      snapshot.generatedAtDate,
      snapshot.policy.gradeBand,
      snapshot.extensionVersion,
      snapshot.telemetry.lifetimeMetrics.overviewsHidden,
      snapshot.telemetry.lifetimeMetrics.aiModeUiHidden,
      snapshot.telemetry.lifetimeMetrics.aiModeRedirects,
      snapshot.telemetry.lifetimeMetrics.omniboxFallbackRedirects,
      snapshot.telemetry.lifetimeMetrics.auxAiHidden
    ]
  ];
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n") + "\n";
}
async function fetchDiagnosticSnapshot() {
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_DIAGNOSTIC_SNAPSHOT"
      });
      if (response && response.policy && response.telemetry) {
        return response;
      }
    } catch {
    }
  }
  let managedRaw = null;
  let localRaw = null;
  let telemetry = createInitialTelemetryState();
  if (typeof chrome !== "undefined" && chrome.storage?.managed?.get) {
    try {
      managedRaw = await chrome.storage.managed.get(null);
    } catch {
      managedRaw = null;
    }
  }
  if (typeof chrome !== "undefined" && chrome.storage?.local?.get) {
    try {
      const localData = await chrome.storage.local.get([
        STORAGE_KEYS.LOCAL_OVERRIDES,
        STORAGE_KEYS.TELEMETRY
      ]);
      localRaw = localData[STORAGE_KEYS.LOCAL_OVERRIDES] ?? null;
      if (localData[STORAGE_KEYS.TELEMETRY]) {
        telemetry = normalizeTelemetryState(localData[STORAGE_KEYS.TELEMETRY]);
      }
    } catch {
    }
  }
  const parsed = parsePolicy(managedRaw, localRaw);
  const version = typeof chrome !== "undefined" && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : "1.0.2";
  return {
    policy: parsed.policy,
    telemetry,
    activeRuleCount: 0,
    extensionVersion: version,
    generatedAtDate: getTodayDateBucket()
  };
}
function setupAccessibleTabs(onTabActivated) {
  const tablist = document.querySelector('[role="tablist"]');
  if (!tablist) return () => {
  };
  const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
  const panels = tabs.map((tab) => document.querySelector(`[role="tabpanel"][aria-labelledby="${tab.id}"]`)).filter((panel) => panel !== null);
  if (tabs.length === 0 || tabs.length !== panels.length) {
    return () => {
    };
  }
  function activateTab(index, moveFocus) {
    const safeIndex = (index % tabs.length + tabs.length) % tabs.length;
    for (let i = 0; i < tabs.length; i += 1) {
      const isSelected = i === safeIndex;
      const tab = tabs[i];
      const panel = panels[i];
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
      if (isSelected) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", tab.hidden ? "" : "until-found");
      }
    }
    const activeTab = tabs[safeIndex];
    if (moveFocus) {
      activeTab.focus();
    }
    if (typeof activeTab.scrollIntoView === "function") {
      activeTab.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    onTabActivated?.(panels[safeIndex].id);
  }
  function findAvailable(from, step) {
    for (let n = 0; n < tabs.length; n += 1) {
      const index = (from + step * n + tabs.length * 2) % tabs.length;
      if (!tabs[index].hidden) {
        return index;
      }
    }
    return 0;
  }
  for (let i = 0; i < tabs.length; i += 1) {
    const tab = tabs[i];
    const panel = panels[i];
    tab.addEventListener("click", () => {
      activateTab(i, false);
    });
    tab.addEventListener("keydown", (event) => {
      if (event.key === "ArrowRight") {
        event.preventDefault();
        activateTab(findAvailable(i + 1, 1), true);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        activateTab(findAvailable(i - 1, -1), true);
      } else if (event.key === "Home") {
        event.preventDefault();
        activateTab(findAvailable(0, 1), true);
      } else if (event.key === "End") {
        event.preventDefault();
        activateTab(findAvailable(tabs.length - 1, -1), true);
      }
    });
    panel.addEventListener("beforematch", () => {
      activateTab(i, false);
    });
  }
  return (tabId, available) => {
    const index = tabs.findIndex((tab) => tab.id === tabId);
    if (index === -1 || tabs[index].hidden === !available) {
      return;
    }
    tabs[index].hidden = !available;
    if (tabs[index].getAttribute("aria-selected") === "true") {
      const hadFocus = document.activeElement === tabs[index] || panels[index].contains(document.activeElement);
      activateTab(findAvailable(0, 1), hadFocus);
    } else {
      panels[index].setAttribute("hidden", available ? "until-found" : "");
    }
  };
}
async function bootOptionsPage() {
  if (typeof document === "undefined") {
    return;
  }
  const tabStatus = document.getElementById("tab-status");
  if (!tabStatus) {
    return;
  }
  const diagnosticsPanel = document.getElementById("panel-diagnostics");
  let diagnosticsStale = false;
  let refreshSnapshotRef = null;
  const setTabAvailable = setupAccessibleTabs((panelId) => {
    if (panelId === "panel-diagnostics" && diagnosticsStale) {
      diagnosticsStale = false;
      if (refreshSnapshotRef) {
        void refreshSnapshotRef();
      }
    }
  });
  const globalAnnouncer = document.getElementById("global-announcer");
  const announce = (message) => {
    if (!globalAnnouncer) return;
    globalAnnouncer.textContent = "";
    globalAnnouncer.textContent = message;
  };
  const generatorRoot = document.getElementById("options-policy-generator-root");
  let generatorMounted = false;
  let detachedGenerator = [];
  function syncGeneratorAvailability(locked) {
    setTabAvailable("tab-generator", !locked);
    if (!generatorRoot || generatorMounted === !locked) {
      return;
    }
    generatorMounted = !locked;
    if (locked) {
      detachedGenerator = Array.from(generatorRoot.childNodes);
      generatorRoot.replaceChildren();
    } else if (detachedGenerator.length > 0) {
      generatorRoot.replaceChildren(...detachedGenerator);
    } else {
      mountPolicyGenerator(generatorRoot, {
        onStatus: (msg) => announce(msg)
      });
    }
  }
  const versionBadge = document.getElementById("ext-version-badge");
  const policyBanner = document.getElementById("policy-source-banner");
  const policyTitle = document.getElementById("policy-source-title");
  const policyDetail = document.getElementById("policy-source-detail");
  const policyModeBadge = document.getElementById("policy-mode-badge");
  const gradeBandPill = document.getElementById("active-grade-band-pill");
  const ruleCountPill = document.getElementById("active-rule-count-pill");
  const gradeBandSelect = document.getElementById("grade-band-select");
  const togglesSubtitle = document.getElementById("toggles-subtitle");
  const statusSaveFeedback = document.getElementById("status-save-feedback");
  const lockBadges = Array.from(document.querySelectorAll("[data-lock-badge]"));
  const toggleInputs = {};
  for (const key of ALL_TOGGLE_KEYS) {
    toggleInputs[key] = document.getElementById(`toggle-${key}`);
  }
  const metricEls = {
    overviewsHidden: document.getElementById("metric-overviewsHidden"),
    aiModeUiHidden: document.getElementById("metric-aiModeUiHidden"),
    aiModeRedirects: document.getElementById("metric-aiModeRedirects"),
    omniboxFallbackRedirects: document.getElementById("metric-omniboxFallbackRedirects"),
    auxAiHidden: document.getElementById("metric-auxAiHidden"),
    errorsWarnings: document.getElementById("metric-errorsWarnings"),
    errorsCard: document.getElementById("metric-card-errors")
  };
  const refreshDiagBtn = document.getElementById("btn-refresh-diag");
  const copyDiagBtn = document.getElementById("btn-copy-diag-json");
  const exportCsvBtn = document.getElementById("btn-export-csv");
  const resetMetricsBtn = document.getElementById("btn-reset-metrics");
  const cancelResetBtn = document.getElementById("btn-cancel-reset");
  const resetLockedNote = document.getElementById("reset-locked-note");
  const diagActionStatus = document.getElementById("diag-action-status");
  const diagTableBody = document.getElementById("diag-table-body");
  let currentSnapshot = null;
  let resetArmed = false;
  let resetArmTimer = null;
  function setStatusFeedback(message, isError = false) {
    if (!statusSaveFeedback) return;
    statusSaveFeedback.textContent = message;
    statusSaveFeedback.classList.toggle("status-line-error", isError);
    announce(message);
  }
  function setDiagFeedback(message, isError = false) {
    if (!diagActionStatus) return;
    diagActionStatus.textContent = message;
    diagActionStatus.classList.toggle("status-line-error", isError);
    announce(message);
  }
  function disarmResetConfirm() {
    resetArmed = false;
    if (resetArmTimer !== null) {
      window.clearTimeout(resetArmTimer);
      resetArmTimer = null;
    }
    if (resetMetricsBtn) {
      resetMetricsBtn.textContent = "Reset Local Counters";
      resetMetricsBtn.classList.remove("rm-btn-danger-confirm");
      resetMetricsBtn.classList.add("rm-btn-danger");
    }
    if (cancelResetBtn) {
      cancelResetBtn.hidden = true;
    }
  }
  function renderDiagnosticTable(entries) {
    if (!diagTableBody) return;
    diagTableBody.replaceChildren();
    const sorted = sortDiagnosticEntries(entries);
    if (sorted.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "diag-empty-cell";
      td.textContent = "No errors or warnings recorded. All protections are operating normally.";
      tr.append(td);
      diagTableBody.append(tr);
      return;
    }
    for (const entry of sorted) {
      const tr = document.createElement("tr");
      const codeTh = document.createElement("th");
      codeTh.scope = "row";
      codeTh.className = "diag-code-cell";
      const sevPill = document.createElement("span");
      sevPill.className = entry.severity === "error" ? "rm-pill rm-pill-red" : "rm-pill rm-pill-amber";
      sevPill.textContent = entry.severity === "error" ? "ERROR" : "WARNING";
      const codeEl = document.createElement("code");
      codeEl.className = "diag-code-text";
      codeEl.textContent = entry.code;
      codeTh.append(sevPill, codeEl);
      const countTd = document.createElement("td");
      countTd.textContent = String(entry.count);
      const dateTd = document.createElement("td");
      dateTd.textContent = entry.lastSeenDate;
      const detailTd = document.createElement("td");
      detailTd.textContent = entry.detail || entry.title;
      const fixTd = document.createElement("td");
      fixTd.className = "diag-remediation";
      const fixPrefix = document.createElement("strong");
      fixPrefix.textContent = "How to Fix: ";
      fixTd.append(fixPrefix, document.createTextNode(entry.remediation));
      tr.append(codeTh, countTd, dateTd, detailTd, fixTd);
      diagTableBody.append(tr);
    }
  }
  function renderSnapshot(snapshot) {
    currentSnapshot = snapshot;
    const { policy, telemetry } = snapshot;
    syncGeneratorAvailability(policy.isManaged);
    if (versionBadge) {
      versionBadge.textContent = `v${snapshot.extensionVersion}`;
    }
    if (policyBanner && policyTitle && policyDetail && policyModeBadge) {
      policyBanner.classList.remove(
        "policy-banner-managed",
        "policy-banner-degraded",
        "policy-banner-unmanaged"
      );
      policyModeBadge.classList.remove("rm-pill-navy", "rm-pill-red", "rm-pill-amber");
      if (policy.source === "admin-no-policy") {
        policyBanner.classList.add("policy-banner-managed");
        policyTitle.textContent = "Managed by Your School (No Grade-Band Policy Yet)";
        policyDetail.textContent = "Force-installed by your school, no grade-band policy yet. Maximum protection is active. IT: to configure this OU, open the Admin Policy Generator on a copy you install yourself, then paste its JSON into Google Admin Console.";
        policyModeBadge.classList.add("rm-pill-navy");
        policyModeBadge.textContent = "Locked";
      } else if (policy.isManaged && policy.source === "managed-degraded") {
        policyBanner.classList.add("policy-banner-degraded");
        policyTitle.textContent = "Managed by Google Admin Console (Degraded — Fail-Closed)";
        policyDetail.textContent = `Invalid managed policy fields (${policy.invalidFields.join(", ")}) are using their defaults: AI protections ON, optional search-tab switches OFF. See IT Diagnostics for exact fixes.`;
        policyModeBadge.classList.add("rm-pill-red");
        policyModeBadge.textContent = "Locked (Degraded)";
      } else if (policy.isManaged) {
        policyBanner.classList.add("policy-banner-managed");
        policyTitle.textContent = "Managed by Google Admin Console";
        policyDetail.textContent = "Policy is centrally enforced via chrome.storage.managed. Local browser overrides are disabled.";
        policyModeBadge.classList.add("rm-pill-navy");
        policyModeBadge.textContent = "Locked";
      } else {
        policyBanner.classList.add("policy-banner-unmanaged");
        policyTitle.textContent = "Unmanaged Local Testing Mode";
        policyDetail.textContent = policy.source === "local-unmanaged" ? "Running with local IT testing overrides saved in chrome.storage.local. Push managed JSON via Google Admin Console for student Chromebooks." : "No Google Admin Console policy detected — Strict Maximum Lockdown defaults are active. Toggle switches below to test locally.";
        policyModeBadge.classList.add("rm-pill-amber");
        policyModeBadge.textContent = "Interactive";
      }
    }
    if (gradeBandPill) {
      gradeBandPill.textContent = `Grade Band: ${policy.gradeBand}`;
    }
    if (ruleCountPill) {
      const label = snapshot.activeRuleCount === 1 ? "rule" : "rules";
      ruleCountPill.textContent = `${snapshot.activeRuleCount} active network ${label}`;
    }
    if (gradeBandSelect) {
      gradeBandSelect.value = policy.gradeBand;
      gradeBandSelect.disabled = policy.isManaged;
    }
    if (togglesSubtitle) {
      togglesSubtitle.textContent = policy.isManaged ? "All controls are read-only and enforced by your Google Admin Console OU policy." : "On unmanaged devices, switches save locally for IT testing and immediately sync network rules and active Google tabs.";
    }
    for (const badge of lockBadges) {
      badge.hidden = !policy.isManaged;
    }
    if (resetMetricsBtn instanceof HTMLButtonElement) {
      resetMetricsBtn.disabled = policy.isManaged;
      if (policy.isManaged) {
        disarmResetConfirm();
      }
    }
    if (resetLockedNote) {
      resetLockedNote.hidden = !policy.isManaged;
    }
    for (const key of ALL_TOGGLE_KEYS) {
      const input = toggleInputs[key];
      if (!input) continue;
      input.checked = policy[key];
      input.disabled = policy.isManaged;
    }
    if (metricEls.overviewsHidden) {
      metricEls.overviewsHidden.textContent = String(telemetry.lifetimeMetrics.overviewsHidden);
    }
    if (metricEls.aiModeUiHidden) {
      metricEls.aiModeUiHidden.textContent = String(telemetry.lifetimeMetrics.aiModeUiHidden);
    }
    if (metricEls.aiModeRedirects) {
      metricEls.aiModeRedirects.textContent = String(telemetry.lifetimeMetrics.aiModeRedirects);
    }
    if (metricEls.omniboxFallbackRedirects) {
      metricEls.omniboxFallbackRedirects.textContent = String(
        telemetry.lifetimeMetrics.omniboxFallbackRedirects
      );
    }
    if (metricEls.auxAiHidden) {
      metricEls.auxAiHidden.textContent = String(telemetry.lifetimeMetrics.auxAiHidden);
    }
    const diagCount = telemetry.diagnosticLog.length;
    const hasError = telemetry.diagnosticLog.some((entry) => entry.severity === "error");
    if (metricEls.errorsWarnings) {
      metricEls.errorsWarnings.textContent = String(diagCount);
    }
    if (metricEls.errorsCard) {
      metricEls.errorsCard.classList.toggle("metric-card-alert", hasError);
    }
    renderDiagnosticTable(telemetry.diagnosticLog);
  }
  let snapshotGeneration = 0;
  async function refreshSnapshot() {
    diagnosticsStale = false;
    const generation = ++snapshotGeneration;
    const snapshot = await fetchDiagnosticSnapshot();
    if (generation !== snapshotGeneration) {
      return;
    }
    renderSnapshot(snapshot);
  }
  refreshSnapshotRef = refreshSnapshot;
  async function persistLocalOverride(partial) {
    if (currentSnapshot?.policy.isManaged) {
      setStatusFeedback("Policy is locked by Google Admin Console and cannot be changed locally.", true);
      return;
    }
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      try {
        const updated = await chrome.runtime.sendMessage({
          type: "SET_LOCAL_OVERRIDES",
          toggles: partial
        });
        if (updated) {
          await refreshSnapshot();
          setStatusFeedback("Local testing setting saved and applied.");
          return;
        }
      } catch {
        setStatusFeedback("Failed to reach background service worker to save setting.", true);
        return;
      }
    }
    await refreshSnapshot();
  }
  if (gradeBandSelect) {
    gradeBandSelect.addEventListener("change", () => {
      const value = gradeBandSelect.value;
      if (VALID_GRADE_BANDS.includes(value)) {
        void persistLocalOverride({ gradeBand: value });
      }
    });
  }
  for (const key of ALL_TOGGLE_KEYS) {
    const input = toggleInputs[key];
    if (!input) continue;
    input.addEventListener("change", () => {
      void persistLocalOverride({ [key]: input.checked });
    });
  }
  refreshDiagBtn?.addEventListener("click", async () => {
    await refreshSnapshot();
    setDiagFeedback("Diagnostics refreshed.");
  });
  copyDiagBtn?.addEventListener("click", async () => {
    const snapshot = currentSnapshot ?? await fetchDiagnosticSnapshot();
    const bundle = buildZeroPiiDiagnosticBundle(snapshot);
    const copied = await copyTextToClipboard(JSON.stringify(bundle, null, 2));
    if (copied) {
      setDiagFeedback("Copied zero-PII Diagnostic JSON to clipboard.");
    } else {
      setDiagFeedback("Could not copy Diagnostic JSON to clipboard.", true);
    }
  });
  exportCsvBtn?.addEventListener("click", async () => {
    const snapshot = currentSnapshot ?? await fetchDiagnosticSnapshot();
    const csv = buildMetricsCsv(snapshot);
    triggerFileDownload(
      `raisemark-ai-search-controls-metrics-${snapshot.generatedAtDate}.csv`,
      csv,
      "text/csv;charset=utf-8"
    );
    setDiagFeedback("Exported local metrics CSV.");
  });
  resetMetricsBtn?.addEventListener("click", async () => {
    if (!resetArmed) {
      resetArmed = true;
      if (resetMetricsBtn) {
        resetMetricsBtn.textContent = "Click Again to Confirm Reset";
        resetMetricsBtn.classList.remove("rm-btn-danger");
        resetMetricsBtn.classList.add("rm-btn-danger-confirm");
      }
      if (cancelResetBtn) {
        cancelResetBtn.hidden = false;
      }
      setDiagFeedback('Click "Click Again to Confirm Reset" within 10 seconds to clear local counters.');
      resetArmTimer = window.setTimeout(() => {
        disarmResetConfirm();
      }, RESET_CONFIRM_WINDOW_MS);
      return;
    }
    disarmResetConfirm();
    if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      try {
        const res = await chrome.runtime.sendMessage({ type: "RESET_LOCAL_METRICS" });
        await refreshSnapshot();
        if (res?.ok === false) {
          setDiagFeedback("Reset refused: this device is managed by your school.", true);
          return;
        }
        setDiagFeedback("Local counters and diagnostic log cleared.");
      } catch {
        setDiagFeedback("Failed to reset local counters.", true);
      }
    }
  });
  cancelResetBtn?.addEventListener("click", () => {
    disarmResetConfirm();
    setDiagFeedback("Reset cancelled.");
  });
  if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "managed") {
        void refreshSnapshot();
        return;
      }
      if (areaName === "local") {
        const changedKeys = Object.keys(changes);
        const isTelemetryOnly = changedKeys.length > 0 && changedKeys.every(
          (key) => key === STORAGE_KEYS.TELEMETRY || key === STORAGE_KEYS.METRICS_RESET_EPOCH || key === STORAGE_KEYS.UNSUPPORTED_LANG_DATES
        );
        const diagnosticsVisible = diagnosticsPanel !== null && !diagnosticsPanel.hasAttribute("hidden");
        if (isTelemetryOnly && !diagnosticsVisible) {
          diagnosticsStale = true;
          return;
        }
        void refreshSnapshot();
      }
    });
  }
  await refreshSnapshot();
}
if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void bootOptionsPage();
    });
  } else {
    void bootOptionsPage();
  }
}
export {
  buildMetricsCsv,
  buildZeroPiiDiagnosticBundle,
  formatAdminConsolePolicyJson,
  parseExtraSelectorsInput,
  sortDiagnosticEntries,
  validatePolicyDraft
};
