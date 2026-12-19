# RaiseMark: AI Search Controls for K-12

**Granular, Zero-PII, Zero-Cost Google Search AI Controls for K-12 School Districts**

[![ci-gate](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/actions/workflows/ci-gate.yml/badge.svg?branch=main)](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/actions/workflows/ci-gate.yml)
[![Latest release](https://img.shields.io/github/v/release/andrewgitnersolutions/RM-AI-Search-Guard)](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**[Get RaiseMark from the Chrome Web Store](https://chromewebstore.google.com/detail/raisemark-ai-search-contr/dajhiagnoeihacmlcdlclkmglffdgefc)**

Extension ID: `dajhiagnoeihacmlcdlclkmglffdgefc`. This is the only official listing. Check that the ID matches before you force-install it.

> **Transparency & License Model:** Open-source under the **[MIT License](LICENSE)**. Every line of code is publicly inspectable so school district IT directors, privacy officers, and security teams can verify zero PII collection and zero external network traffic without vendor lock-in or third-party DPAs.

---

## What This Project Does

**RaiseMark: AI Search Controls for K-12** is a Manifest V3 Chrome extension and Google Admin Console deployment kit that restores granular, grade-level control over Google Search AI features (`AI Overviews`, `AI Mode` web/search buttons & tabs, the homepage AI buttons such as the search-box **+** menu and **Create images**, direct `udm=50` / `google.com/ai` navigations, optional `udm=14` classic Web-only search, and auxiliary AI/Labs/Lens surfaces) across K–2, 3–5, 6–8, and 9–12 Organizational Units (OUs) and Groups.

### Core Design Pillars
* **Hybrid Defense-in-Depth for Omnibox & Search:** Pairs Chrome's native `AIModeSettings = 1` enterprise policy (removes Omnibox & New Tab Page AI Mode buttons cleanly on Chrome/ChromeOS 138+) with network-level `declarativeNetRequest` silent redirects (keeping the student's search query on `/aimode?q=…` and catching in-page single-page-app switches into AI Mode) and zero-flash `document_start` fail-closed DOM hiding—plus automatic `WARN_OMNIBOX_POLICY_MISSING` detection if an OU misses the native Chrome policy.
* **Strict Fail-Closed Defaults & Managed Lock:** Ships with all 6 protections enabled by default (`masterEnabled`, `hideAiOverviews`, `hideAiModeUi`, `blockAiModeNavigation`, `forceWebOnlySearch`, `hideAuxiliaryAiFeatures`). Force-installed devices stay strictly locked even before an OU policy JSON is pushed (`admin-no-policy`), local counter resets are blocked and the Policy Generator is hidden on managed devices (IT uses it on a copy they install themselves), and minimum browser support is **Chrome / ChromeOS 134+** (full two-layer coverage on **138+**).
* **Optional Search Tab Controls (Off by Default):** Districts can also hide the **Forums**, **Short videos**, **Shopping** and **Videos** tabs on Google Search (`hideForumsTab`, `hideShortVideosTab`, `hideShoppingTab`, `hideVideosTab`). Each one hides the tab and sends its direct links to ordinary results for the same search. They hide a tab, not the content: forum pages and videos can still appear in ordinary results.
* **Zero PII & Absolute Least Privilege:** Strictly scoped to `https://www.google.com/*` and `https://google.com/*` with only `storage` and `declarativeNetRequestWithHostAccess` permissions. Zero external network requests, zero analytics servers, and zero `tabs`, `webRequest`, `webNavigation`, `identity`, `history`, or `<all_urls>` permissions.
* **Zero Hosting Cost Forever:** Runs 100% locally in Chrome with no backend servers, subscriptions, or external telemetry dependencies.
* **Zero District Maintenance Burden:** Multi-tier English + Spanish (`en*` / `es*`) semantic/ARIA/URL selector engine bundled inside the extension, with optional Admin Console `extraHideSelectors` hotfix overrides, visible-surface leak & unsupported-language diagnostics (`WARN_AI_SURFACE_VISIBLE`, `WARN_UNSUPPORTED_UI_LANGUAGE`), and automated static, unit, and Playwright browser test suites (`npm test` and `npm run test:browser`).

---

## Screenshots

**Policy Generator:** set each grade band, then copy its policy into Google Admin Console.

![Policy Generator with settings for grades K-2, 3-5, 6-8 and 9-12 side by side](docs/images/policy-generator-v1.0.2.png)

**Options:** AI protections are on by default. Hiding search tabs is optional and off by default.

![Options page with AI protection switches on and the four optional search tab switches off](docs/images/options-v1.0.2.png)

---

## Known Limitations

- **Not yet tested on a school-managed device.** Automated tests pass, and the main protections were checked on live Google Search with an ordinary install. Force-installing through Google Admin Console (locked settings, missing or invalid policies, and live policy changes) hasn't been confirmed on a real managed device. **Try it in a small test OU first** and check the results against the [deployment runbook](docs/04-ADMIN-DEPLOYMENT-RUNBOOK.md).
- **Not yet run on Chrome 134 itself,** the oldest version supported. Automated browser tests use a newer version.
- **Google can change its pages at any time,** so an AI feature may reappear until an update ships.
- **English and Spanish only.** In other Google display languages, some AI features may not be recognized.

The full test record is in [`docs/07-BREAKPOINT-AUDIT-LOG.md`](docs/07-BREAKPOINT-AUDIT-LOG.md).

---

## Documentation Index

| # | Document | Purpose |
| :--- | :--- | :--- |
| **1** | [`docs/01-PRD-AND-SCOPE.md`](docs/01-PRD-AND-SCOPE.md) | Research brief, K-12 pain points, personas, scope boundaries, compliance posture, and Acceptance Criteria. |
| **2** | [`docs/02-ARCHITECTURE.md`](docs/02-ARCHITECTURE.md) | System architecture, Mermaid diagrams (Surface Ownership, Sequence, DNR Priority Engine, Policy Resolution), security & privacy invariants. |
| **3** | [`docs/03-DEVELOPER-SPEC.md`](docs/03-DEVELOPER-SPEC.md) | Implementation spec: directory tree, `manifest.json`, `schema.json`, TypeScript types, DNR rules, multi-tier selector engine, error catalog, UI specs, and build/test scripts. |
| **4** | [`docs/04-ADMIN-DEPLOYMENT-RUNBOOK.md`](docs/04-ADMIN-DEPLOYMENT-RUNBOOK.md) | Step-by-step Google Admin Console deployment guide (`AIModeSettings`, force-install, K–2 / 3–5 / 6–8 / 9–12 policy JSON presets, troubleshooting). |
| **5** | [`docs/07-BREAKPOINT-AUDIT-LOG.md`](docs/07-BREAKPOINT-AUDIT-LOG.md) | Active engineering roadmap, breakpoint audit log (`BP-01`–`BP-19`), owner decisions, and verification test matrix. |
| **6** | [`docs/08-RELEASE-PIPELINE.md`](docs/08-RELEASE-PIPELINE.md) | How bug reports become fixes, and how a merged fix is tested and published to the Chrome Web Store. |
| **7** | [`PRIVACY.md`](PRIVACY.md) | K-12 Privacy Policy (zero PII, 100% local-only processing, zero external network transmissions). |
| **8** | [`SECURITY.md`](SECURITY.md) | How to report a vulnerability privately, and what to expect. |
| **9** | [`CHANGELOG.md`](CHANGELOG.md) | What changed for districts in each version. |
| **10** | [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to get contributor access and make a change. |
| **11** | [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) | Expected behavior and how to report a problem. |
| **12** | [`LICENSE`](LICENSE) | MIT License. |

---

## How Updates Ship

Maintainers review bug reports and Google markup changes every two weeks ([`docs/08-RELEASE-PIPELINE.md`](docs/08-RELEASE-PIPELINE.md)). Each fix is a pull request that a maintainer reviews, with an automated code review and every static, unit and browser test run against mock Google pages. When a fix that changes the extension is merged, it is built, tested again and submitted to the Chrome Web Store automatically. Each release on GitHub carries the exact zip sent to the store and its SHA-256 checksum. Chrome installs updates automatically, so districts don't need to do anything.

### Verify a release

Download the zip and its `.sha256` file from [GitHub Releases](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/releases) into the same folder.

1. Check that the download is intact (this example uses v1.0.2):

   ```bash
   shasum -a 256 -c raisemark-v1.0.2.zip.sha256
   ```

2. For releases after v1.0.2, also confirm that GitHub built the zip from this repository. Use your version's file name:

   ```bash
   gh attestation verify raisemark-vX.Y.Z.zip --repo andrewgitnersolutions/RM-AI-Search-Guard
   ```

The second check needs the [GitHub CLI](https://cli.github.com). v1.0.2 has only the checksum.

---

## Contributing, Issues & Support

To keep this repository focused and free of spam for K-12 school districts, only approved contributors can open issues and pull requests.

* **Report a Bug or Google DOM Change:** Email **[info@raisemarkai.com](mailto:info@raisemarkai.com)**
* **Report a Security Vulnerability:** Follow **[SECURITY.md](SECURITY.md)** to report it privately.
* **School District IT Deployment Questions:** Email **[info@raisemarkai.com](mailto:info@raisemarkai.com)**
* **Request Contributor Access:** If you would like to contribute code, selector updates, or translations, email **[info@raisemarkai.com](mailto:info@raisemarkai.com)** with your GitHub username and a brief description of your proposed contribution.

---

## License & Trademark Notice

### Source Code License (MIT)
The source code in this repository is licensed under the **[MIT License](LICENSE)** (`Copyright (c) 2026 RaiseMark AI`).

### Trademark & Brand Reservation
The MIT License applies solely to the source code and grants no trademark rights. **"RaiseMark"**, **"RaiseMark AI"**, **"RaiseMark: AI Search Controls for K-12"**, **"RaiseMark AI Search Guard"**, and the RaiseMark logos and extension icons are trademarks of **RaiseMark AI**.

You are free to fork, modify, and redistribute the source code under the terms of the MIT License, provided that you:
1. **Remove all RaiseMark branding, product names, and logos/icons** from any modified or redistributed builds.
2. **Do not publish or distribute** any fork, clone, or modified version under the "RaiseMark" name or branding on the Chrome Web Store or any other extension marketplace.

### Scope, Best-Effort UI Control & Non-Affiliation Disclaimer
* **Pedagogical UI Control (Not a Content Filter):** This extension is an instructional pacing and UI preference tool designed to help school districts manage generative AI features on Google Search by grade band. It is **not** a CIPA content filter, web filter, or child-safety monitoring system. Because Google Search HTML and URL parameters are controlled by Google LLC and may change at any time without notice, UI hiding and redirection are provided on a best-effort, `"AS IS"` basis under the [MIT License](LICENSE).
* **Non-Affiliation:** RaiseMark AI is an independent organization. This project is not affiliated with, endorsed by, or sponsored by Google LLC. Google, Google Search, Google Chrome, and ChromeOS are trademarks of Google LLC.
