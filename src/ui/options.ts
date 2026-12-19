/**
 * Options hub controller: Status & Local Testing, IT Diagnostics, and the Admin Policy
 * Generator tabs. The generator is only for copies IT installs itself: it stays hidden on locked
 * (school-managed) copies, so students don't see it.
 * Runs in: extension page (options.html).
 * Must never: export or display page content, queries, URLs or identifiers; diagnostics and
 * CSV exports are aggregate counts and catalog codes only.
 * Shared with: shared/defaults.ts, shared/errors.ts, shared/policy.ts, shared/storage.ts, ui/policy-generator-core.ts.
 */

import { ALL_TOGGLE_KEYS, STORAGE_KEYS, VALID_GRADE_BANDS, createInitialTelemetryState } from "../shared/defaults";
import { getTodayDateBucket } from "../shared/errors";
import { parsePolicy, formatAdminConsolePolicyJson, validatePolicyDraft } from "../shared/policy";
import { normalizeTelemetryState } from "../shared/storage";
import { copyTextToClipboard, mountPolicyGenerator, parseExtraSelectorsInput, triggerFileDownload } from "./policy-generator-core";
import type { DiagnosticEntry, DiagnosticSnapshot, RawRecord, TelemetryState, PolicyToggleKey } from "../shared/types";

// Reset needs a second click within this window.
const RESET_CONFIRM_WINDOW_MS = 1e4;

/**
 * Sort diagnostics: errors first, then newest, then highest count, then code.
 * @param entries - Diagnostic entries.
 * @returns New sorted array. Pure; never throws.
 */
function sortDiagnosticEntries(entries: DiagnosticEntry[]): DiagnosticEntry[] {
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

/**
 * Build the IT diagnostic JSON report (policy toggles, counts, catalog entries; no PII).
 * @param snapshot - Diagnostic snapshot.
 * @returns Report object. Pure; never throws.
 */
function buildZeroPiiDiagnosticBundle(snapshot: DiagnosticSnapshot) {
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
        overview: [...(policy.extraHideSelectors?.overview ?? [])],
        aimode: [...(policy.extraHideSelectors?.aimode ?? [])],
        aux: [...(policy.extraHideSelectors?.aux ?? [])]
      },
      invalidFields: [...policy.invalidFields]
    },
    metrics: {
      lifetime: { ...telemetry.lifetimeMetrics }
    },
    diagnosticLog: sortDiagnosticEntries(telemetry.diagnosticLog)
  };
}

/**
 * Escape one CSV cell per RFC 4180.
 * @param value - Cell value.
 * @returns Escaped cell text. Pure; never throws.
 */
function escapeCsvCell(value: unknown): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Export the lifetime counters as CSV (aggregate counts only).
 * @param snapshot - Diagnostic snapshot.
 * @returns CSV text. Pure; never throws.
 */
function buildMetricsCsv(snapshot: DiagnosticSnapshot): string {
  // Header names stay stable for existing spreadsheets; OverviewsHidden, AiModeUiHidden and
  // AuxAiHidden count searches/pages where that category was hidden (at most 1 per page, BP-14).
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

/**
 * Get the diagnostic snapshot from the service worker, or build one from storage if it doesn't answer.
 * @returns Snapshot; activeRuleCount is 0 in the fallback. Fails closed: fallback omits
 * installType, so missing managed keys lock, and raw local telemetry is normalized before use.
 */
async function fetchDiagnosticSnapshot(): Promise<DiagnosticSnapshot> {
  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "GET_DIAGNOSTIC_SNAPSHOT"
      }) as Partial<DiagnosticSnapshot> | null;
      if (response && response.policy && response.telemetry) {
        return response as DiagnosticSnapshot;
      }
    } catch {
    }
  }
  let managedRaw: RawRecord | null = null;
  let localRaw: RawRecord | null = null;
  let telemetry: TelemetryState = createInitialTelemetryState();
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
      localRaw = (localData[STORAGE_KEYS.LOCAL_OVERRIDES] ?? null) as RawRecord | null;
      if (localData[STORAGE_KEYS.TELEMETRY]) {
        telemetry = normalizeTelemetryState(localData[STORAGE_KEYS.TELEMETRY]);
      }
    } catch {
    }
  }
  // No install type here (only the worker reads it), so with no managed keys this locks: if the
  // worker is unreachable the page shows the locked view, never interactive test mode (BP-01).
  const parsed = parsePolicy(managedRaw, localRaw);
  const version = typeof chrome !== "undefined" && chrome.runtime?.getManifest ? chrome.runtime.getManifest().version : __RM_VERSION__;
  return {
    policy: parsed.policy,
    telemetry,
    activeRuleCount: 0,
    extensionVersion: version,
    generatedAtDate: getTodayDateBucket()
  };
}

/**
 * Wire the WAI-ARIA tabs pattern: arrow/Home/End keys, and hidden="until-found" panels so Ctrl+F still finds text.
 * @param onTabActivated - Optional callback invoked with the newly activated panel's id.
 * Tabs marked hidden are skipped by the keyboard, and their panels are fully hidden, even from Ctrl+F.
 * @returns setTabAvailable(tabId, available), which shows or hides one tab and moves to the first tab
 * if the hidden one was open. A no-op if tablist or matching tabpanels are missing/mismatched.
 */
function setupAccessibleTabs(onTabActivated?: (panelId: string) => void): (tabId: string, available: boolean) => void {
  const tablist = document.querySelector('[role="tablist"]');
  if (!tablist) return () => {};
  const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
  const panels = tabs.map((tab) => document.querySelector(`[role="tabpanel"][aria-labelledby="${tab.id}"]`)).filter((panel) => panel !== null);
  if (tabs.length === 0 || tabs.length !== panels.length) {
    return () => {};
  }
  /**
   * Select one tab by index, reveal its panel, and optionally move focus.
   * @param index - Tab index (wrapped modulo tab count).
   * @param moveFocus - Whether to move keyboard focus to the activated tab.
   * @returns Nothing; never throws.
   */
  function activateTab(index: number, moveFocus: boolean): void {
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
  /**
   * Find the next available tab, wrapping around.
   * @param from - Index to start at (included).
   * @param step - 1 or -1.
   * @returns Index of a tab that isn't hidden; the first tab if every tab is.
   */
  function findAvailable(from: number, step: 1 | -1): number {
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
    tab.addEventListener("keydown", (event: KeyboardEvent) => {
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
      // Keep keyboard users in the tab list when the part they were using disappears.
      const hadFocus = document.activeElement === tabs[index] || panels[index].contains(document.activeElement);
      activateTab(findAvailable(0, 1), hadFocus);
    } else {
      panels[index].setAttribute("hidden", available ? "until-found" : "");
    }
  };
}

/**
 * Wire the Options hub: status view, local test toggles, diagnostics, exports, generator
 * and live storage listeners. Controls are disabled when policy is managed.
 * @returns Resolves after initial snapshot render; no-op outside the Options DOM.
 */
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
  let refreshSnapshotRef: (() => Promise<void>) | null = null;
  const setTabAvailable = setupAccessibleTabs((panelId) => {
    if (panelId === "panel-diagnostics" && diagnosticsStale) {
      diagnosticsStale = false;
      if (refreshSnapshotRef) {
        void refreshSnapshotRef();
      }
    }
  });
  const globalAnnouncer = document.getElementById("global-announcer");
  const announce = (message: string) => {
    if (!globalAnnouncer) return;
    globalAnnouncer.textContent = "";
    globalAnnouncer.textContent = message;
  };
  const generatorRoot = document.getElementById("options-policy-generator-root");
  let generatorMounted = false;
  let detachedGenerator: ChildNode[] = [];
  /**
   * Show the policy generator only on copies IT installed itself. On a locked copy it isn't even
   * built, so students can't reach it through the page. If a working copy turns locked (a policy
   * arrives, or the worker stops answering for a moment), the generator is taken off the page but
   * kept in memory, so IT's unexported edits come back if the lock lifts.
   * @param locked - Whether the effective policy is managed (also true when the worker can't be reached).
   * @returns Nothing. No-op when the state hasn't changed, so repeated refreshes keep IT's edits.
   */
  function syncGeneratorAvailability(locked: boolean): void {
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
        onStatus: (msg: string) => announce(msg)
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
  const gradeBandSelect = document.getElementById("grade-band-select") as HTMLSelectElement;
  const togglesSubtitle = document.getElementById("toggles-subtitle");
  const statusSaveFeedback = document.getElementById("status-save-feedback");
  const lockBadges = Array.from(document.querySelectorAll<HTMLElement>("[data-lock-badge]"));
  const toggleInputs = {} as Record<PolicyToggleKey, HTMLInputElement | null>;
  for (const key of ALL_TOGGLE_KEYS) {
    toggleInputs[key] = document.getElementById(`toggle-${key}`) as HTMLInputElement | null;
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
  let currentSnapshot: DiagnosticSnapshot | null = null;
  let resetArmed = false;
  let resetArmTimer: number | null = null;
  /**
   * Display and announce a status feedback message under Protection Controls.
   * @param message - Status message text.
   * @param isError - Whether to apply error styling.
   * @returns Nothing. No-op when the feedback element is absent.
   */
  function setStatusFeedback(message: string, isError = false) {
    if (!statusSaveFeedback) return;
    statusSaveFeedback.textContent = message;
    statusSaveFeedback.classList.toggle("status-line-error", isError);
    announce(message);
  }
  /**
   * Display and announce a feedback message under Diagnostic Tools.
   * @param message - Diagnostic status text.
   * @param isError - Whether to apply error styling.
   * @returns Nothing. No-op when the status element is absent.
   */
  function setDiagFeedback(message: string, isError = false) {
    if (!diagActionStatus) return;
    diagActionStatus.textContent = message;
    diagActionStatus.classList.toggle("status-line-error", isError);
    announce(message);
  }
  /**
   * Reset the two-step Reset Local Counters confirmation button and timer.
   * @returns Nothing; safe when not armed.
   */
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
  /**
   * Populate the Actionable Errors & Warnings table from sorted diagnostic entries.
   * @param entries - Diagnostic log entries.
   * @returns Nothing. No-op when table body is absent; renders empty state if empty.
   */
  function renderDiagnosticTable(entries: DiagnosticEntry[]): void {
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
  /**
   * Render policy banner, lock state, local metric counters, and diagnostic table.
   * @param snapshot - Diagnostic snapshot to display.
   * @returns Nothing. Safely skips any absent DOM nodes.
   */
  function renderSnapshot(snapshot: DiagnosticSnapshot): void {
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
        policyTitle.textContent = "Managed by Google Admin Console (Degraded \u2014 Fail-Closed)";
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
        policyDetail.textContent = policy.source === "local-unmanaged" ? "Running with local IT testing overrides saved in chrome.storage.local. Push managed JSON via Google Admin Console for student Chromebooks." : "No Google Admin Console policy detected \u2014 Strict Maximum Lockdown defaults are active. Toggle switches below to test locally.";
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
    // BP-07: the worker refuses resets when locked; the page says so instead of offering it.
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
  // Newest refresh wins (BP-17): storage events can start refreshes that overlap, and an older
  // snapshot finishing last would otherwise replace the controls, counters and currentSnapshot.
  let snapshotGeneration = 0;
  /**
   * Fetch the latest diagnostic snapshot and render it unless a newer refresh started meanwhile.
   * @returns Resolves after render or stale-result drop; fetchDiagnosticSnapshot() fails closed on fallback.
   */
  async function refreshSnapshot(): Promise<void> {
    diagnosticsStale = false;
    const generation = ++snapshotGeneration;
    const snapshot = await fetchDiagnosticSnapshot();
    if (generation !== snapshotGeneration) {
      return;
    }
    renderSnapshot(snapshot);
  }
  refreshSnapshotRef = refreshSnapshot;
  /**
   * Persist one local IT test-mode override through the service worker when unlocked.
   * @param partial - Sanitized toggle or gradeBand patch.
   * @returns Resolves after refreshing UI state; refuses locally if managed and reports worker errors.
   */
  async function persistLocalOverride(partial: RawRecord): Promise<void> {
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
      if ((VALID_GRADE_BANDS as readonly string[]).includes(value)) {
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
        const res = await chrome.runtime.sendMessage({ type: "RESET_LOCAL_METRICS" }) as { ok?: boolean; reason?: string } | null;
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
        const isTelemetryOnly =
          changedKeys.length > 0 &&
          changedKeys.every(
            (key) =>
              key === STORAGE_KEYS.TELEMETRY ||
              key === STORAGE_KEYS.METRICS_RESET_EPOCH ||
              key === STORAGE_KEYS.UNSUPPORTED_LANG_DATES
          );
        const diagnosticsVisible =
          diagnosticsPanel !== null && !diagnosticsPanel.hasAttribute("hidden");
        // Skip telemetry-only re-renders while IT Diagnostics is hidden (BP-09); mark stale
        // so switching to Diagnostics fetches the latest counters once.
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
