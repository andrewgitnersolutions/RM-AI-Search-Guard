# 08 — Maintenance & Release Process

**Status (2026-12-17):** the automated detector, signal watcher, fix agent and bot router (2026-12-10, D10/D11) were removed when Google announced its own Search AI controls. What remains:
1. a **two-week triage** that turns bug-report emails into GitHub issues and drafts a fix plan for each;
2. **human-reviewed PRs** to `main`, with CodeRabbit and `ci-gate`;
3. **publish on merge** (D9): a merged PR that raises the version is tested again and submitted to the Chrome Web Store.

The kill switch `CWS_PUBLISH_ENABLED` decides whether the store step really publishes (see §4).

## 1. Two-week triage

A Claude desktop scheduled task on the owner's Mac runs every other week. It needs Gmail and `gh` signed in as the owner. Each run it:
1. reads new bug reports sent to info@raisemarkai.com since the last run;
2. opens one GitHub issue per new report, or comments on an existing issue for the same problem;
3. reads every open issue and drafts a fix plan in each, to be finished in a Claude Code session.

It opens issues, but never pushes code, opens PRs, or touches the store.

**Privacy (PRIVACY.md).** The repository is public. An issue describes the problem in the triage's own words: the Google surface, the language, the Chrome version, and what was expected. It never includes the sender's name, email address, school or district, any student information, or attachments.

## 2. Fixing

Work in a Claude Code session on a feature branch:
1. edit `src/`;
2. `npm run build`, then the S/U/B tests against `build/`;
3. `npm run promote`;
4. if `dist/` changed, `npm run bump` (patch version) and rebuild and promote again so `dist/manifest.json` carries the new version;
5. open a PR to `main`.

CodeRabbit reviews the PR (`.coderabbit.yaml`). `ci-gate` is the required check. It runs:
- typecheck and build;
- the `google-dom.json` validator;
- every static, unit and browser test (mock Google pages only);
- the **version gate** (`scripts/release/check-version.mjs`, test U-36): if the PR changes `dist/`, it must raise the version, because merging it publishes.

A PR that leaves `dist/` alone (docs, tests, workflows, comments) ships nothing.

## 3. Publish on merge (`release.yml`)

On a push to `main` that touches `src/manifest.json`, the release workflow compares the manifest version with the newest `v*` tag. If the manifest version is higher, it:
1. runs every check again, including S-02b (the committed `dist/` equals a fresh build);
2. zips `dist/` once and records its SHA-256;
3. creates the tag and the GitHub Release with the zip and checksum, using the workflow's own `GITHUB_TOKEN`. Nothing is pushed to a branch;
4. in the `production` environment, verifies the checksum, gets a 15-minute Chrome Web Store token through Workload Identity Federation, and calls the **Chrome Web Store API v2** (`fetchStatus` → `upload` → `publish`, `DEFAULT_PUBLISH`);
5. comments the result on each PR the release ships.

A separate `attest` job signs the zip's build provenance (`actions/attest`), so anyone can run `gh attestation verify` on it. Only that job has the signing permissions, and it runs no npm code. It skips rehearsals. If it fails, publishing still goes ahead; re-run the failed job from the Actions page. v1.0.2 has no attestation.

It never publishes a version at or below the live one, and never cancels a review. If an older version is still in review, the new one waits. `store-sync.yml` runs every 6 hours. It submits a queued release once that review ends, marks the release commit `raisemark/store-live` when Google publishes it, and opens an issue if the store rejects the release or takes the item down.

## 4. Controls

- **Kill switch:** repository variable `CWS_PUBLISH_ENABLED`. Anything but `true` makes every store step a dry run that only reads `fetchStatus`.
- **Rehearsal:** Actions → **release** → *Run workflow* with `dry_run` ticked (the default) builds, tests and zips, then only reads the store status.
- **Roll back:** revert the bad PR in a new PR, run `npm run bump`, rebuild and promote, and merge. The old code ships as the next, higher version, because the store never accepts a lower one. If the bad version is still in review, cancel it in the Chrome Web Store dashboard first.

## 5. Setup reference

**GitHub (repository settings):**
- **Branch:** `main`, with a ruleset: PR required, `ci-gate` required, no force-push or deletion.
- **Environment:** `production`, deployment branch `main`.
- **Access:** only collaborators can open issues and pull requests.
- **Security:** private vulnerability reporting, Dependabot alerts (no automatic fix PRs), CodeQL default setup, secret scanning with push protection.
- **Variables:** `CWS_PUBLISH_ENABLED`, `CWS_ITEM_ID`, `CWS_PUBLISHER_ID`, `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_PUBLISHER_SERVICE_ACCOUNT`.
- **No secrets.** The store token comes from Workload Identity Federation.
- **CodeRabbit** (free for open source): repositories under 10 stars get no automatic reviews, so tick **Trigger review** in its PR comment. Leave **Autofix** off; it's a paid add-on.

**Google Cloud (owner's project):**
- **APIs enabled:** Chrome Web Store, IAM Credentials, Security Token Service.
- **Workload Identity pool and provider:** trusts GitHub's OIDC issuer only for this repository, matched by numeric owner and repository IDs. The subject prefix is `repo:andrewgitnersolutions@246602164/RM-AI-Search-Guard@1465969418:` (check it with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub`).
- **Service account `raisemark-publisher`:** no project roles. Only the subject `<prefix>environment:production` may impersonate it. Its email is registered in the Chrome Web Store dashboard → Account → Service account.

## 6. Costs

Free: GitHub Actions on a public repository, rulesets, environments, releases; CodeRabbit (open source); the Chrome Web Store API; Workload Identity Federation. The two-week triage uses the owner's Claude plan.

## 7. Tests

See `docs/07` §8: S-08, S-09, U-26, U-28, U-29, U-31, U-36. Run them with `npm test`.

**Not covered offline:** a real store upload (the first live release is the test).
