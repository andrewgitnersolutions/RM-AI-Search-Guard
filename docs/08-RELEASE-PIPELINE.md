# 08 — Automated Fix & Release Pipeline

**Status (2026-12-10):** built and tested offline. The Chrome Web Store kill switch `CWS_PUBLISH_ENABLED` is **off** (dry run) until the owner turns it on. The Chromebook canary isn't built yet. Owner decisions: **D9** (only CI release jobs touch the store) and **D10** (bots edit only `src/shared/google-dom.json`) in `docs/07` §2.

Google changes its Search markup often. When an AI surface starts leaking past RaiseMark, this pipeline turns one pasted example of the leaked element into a tested selector update, a GitHub Release and a Chrome Web Store submission, with no human approval step. You get an email at each step.

## 1. How a fix flows

1. **You start it.** Actions → **fix-agent** → *Run workflow* on `main`, or from a terminal:
   ```bash
   gh workflow run fix-agent.yml --ref main -f surface=overview -f lang=en -f snippet="$(pbpaste)"
   ```
   Inputs: the leaked element's `outerHTML` (DevTools → right-click the element → *Copy* → *Copy outerHTML*), the surface (`overview`, `aimode` or `aux`) and the Google UI language (`en` or `es`). Only the owner (`NOTIFY_USER`) can start it, and only one unparked bot PR can be open at a time.
2. **Sanitize and open a draft PR.** `scripts/bot/sanitize-snippet.mjs` strips the snippet in a JavaScript-off, offline Chromium. It drops scripts, styles, images, organic results, search inputs, links outside Google, and any text that isn't a short heading, tab or button label. The result is committed as `tests/browser/fixtures/bot-<id>.html` plus `tests/browser/bot-cases/<id>.json`, and a **draft PR to `staging`** opens with an `@mention`. That mention is your "agent started" email, with the PR link.
3. **Propose selectors.** `scripts/bot/fix-agent.mjs` asks **Gemini 4 Hydrogen on Vertex AI** (`gemini-4-hydrogen`, JSON-schema output) for at most 5 additions to `src/shared/google-dom.json`. The script validates them, writes the file, and runs the build plus every static, unit and bot browser test. If they fail, it feeds the failure back once. It then marks the PR ready, or parks it (`parked-upstream-change` + `needs-human`) when the leak can't be fixed by data alone.
4. **Review.** `ci-gate` runs on the PR and CodeRabbit reviews it. If CodeRabbit posts actionable comments, the **bot-router** starts the **response-agent**. That agent revises the additions or escalates, for at most 3 cycles, and never resolves or dismisses review threads.
5. **Merge.** The **bot-router** (on CI completion, on CodeRabbit reviews, and every 20 minutes) squash-merges into `staging` only when `ci-gate` is green **and** CodeRabbit is clean on the PR's current commit. It never uses GitHub auto-merge. It flags the PR `needs-human` and emails you if CI fails, the PR stays a draft over 2 hours, CodeRabbit is silent for 6 hours, or the 3 cycles run out. PRs labeled `pipeline-test` never merge; the router only says it *would* merge.
6. **Release.** Any `src/` change on `staging` starts **release**:
   - it merges `main` into `staging` and bumps the patch version above the latest release tag;
   - it builds and runs every test, promotes `dist/` and re-runs the tests (S-02b proves `dist/` came from `src/`);
   - it commits `release: vX.Y.Z` and zips `dist/` **once**, recording a SHA-256;
   - one atomic push updates `staging`, fast-forwards `main` and adds the tag;
   - it creates the GitHub Release with the zip and checksum.
7. **Publish.** In the `production` environment, the same zip, checked against its SHA-256, goes to the **Chrome Web Store API v2** (`fetchStatus` → `upload` → `publish`, `DEFAULT_PUBLISH`). It never publishes a version at or below the live one. It never cancels a review: if an older version is in review, the new one waits. Each PR the release shipped gets an `@mention` comment with the result.
8. **Store sync.** Every 6 hours **store-sync** compares the latest release with the store:
   - when Google publishes it, store-sync sets the `raisemark/store-live` commit status and emails you;
   - it submits a release that was waiting behind an earlier review;
   - it opens one `needs-human` issue on a rejection or takedown.
9. **Browser check.** A Claude desktop scheduled task on the owner's Mac (`raisemark-live-check`, 9am and 5pm) runs only when the latest release is store-live but not yet checked.
   - It confirms Chrome has updated to that version, then runs the English and Spanish live-Google checks (the L-tests) in the owner's Chrome, on synthetic queries.
   - It posts the `raisemark/live-check` status plus a PR comment.
   - On a CAPTCHA or "unusual traffic" page it records **INCONCLUSIVE** and never tries to get past it.

## 2. What a bot may change (D10)

Only these, enforced by `scripts/bot/check-allowlist.mjs` in `ci-gate` and again before the response agent runs:

- **Modify** `src/shared/google-dom.json`. Existing entries are frozen; bots append new ones only.
- **Add** `tests/browser/fixtures/bot-*.html`: sanitized, ≤20 KB, no scripts, frames, handlers or `javascript:`.
- **Add** `tests/browser/bot-cases/*.json`: exactly `{fixture, surface, lang}`.

Everything else (code, tests, workflows, `static-guard.css`, the safety guard, `schema.json`, the manifest) is human-only. Other layers of defense:

- **`scripts/bot/validate-google-dom.mjs`:** selectors ≤200 characters with a class, id or attribute; no bare tags, no `*`, no commas, no pseudo-elements, no protected landmarks (`#search`, `#rso`, `[name="q"]`, …) and only Chrome 134 pseudo-classes. Labels must be lowercase, mention "AI"/"IA", and never name core Google UI. Every entry carries a `fragile` note with its date.
- **B-19:** every selector parses and matches no organic result, landmark or search box on the clean fixtures.
- **B-20:** each bot case loads a **locked template page** (6 organic results, a search box, nav tabs, PAA, footer) with the leaked element injected. The element must disappear, and everything in the template must stay visible. The agent can't choose these expectations.
- **At runtime,** every hide still passes the Organic Results Safety Guard (`isUnsafeToHide`).

Bot-added selectors hide through the JavaScript sweep, not `static-guard.css`. A new layout may flash briefly before the first sweep until a human mirrors the selector into the CSS.

## 3. Privacy

- **Capture snippets only from a synthetic query** on a test account (for example "how do volcanoes form"), **never from a student device or a real student search.** The sanitized fixture is committed to this **public** repository, and Actions logs are public too.
- The model sees only the sanitized fixture, the current `google-dom.json` and the rules. It never sees a student, a device, a URL with a query, or any district data. The extension itself is unchanged: it still sends nothing anywhere (`PRIVACY.md`).
- Model calls go from GitHub Actions to Vertex AI in the owner's Google Cloud project, through keyless Workload Identity Federation. No key is stored in GitHub.

## 4. The emails you get

Every email is a GitHub notification for an `@mention` of `NOTIFY_USER`. Keep *Participating and @mentions* email on in GitHub settings.

| When | Where | Says |
|---|---|---|
| Agent starts | New draft PR | Surface, language, fixture, run link |
| Agent finishes | PR comment | Entries added (or parked) and the model's reasoning, quoted |
| Response agent revises or escalates | PR comment | New entries or why it stopped |
| PR stuck or failed | PR comment + `needs-human` | Which rule fired |
| Release submitted, dry run, queued or refused | Each shipped PR (or a closed issue if none) | Version and store result |
| Store published it | Each shipped PR | "vX is live" |
| Rejected or taken down | New `needs-human` issue | Check the store email and dashboard |
| Release blocked | New `needs-human` issue | Run link; nothing was published |
| Browser check | Release PR comment + `raisemark/live-check` status | PASS, FAIL or INCONCLUSIVE per check |

## 5. Controls and emergencies

- **Kill switch:** repository variable `CWS_PUBLISH_ENABLED`. Anything but `true` makes every store step a dry run that only reads `fetchStatus`.
- **Pause bots:** add `needs-human` to a bot PR (the router leaves it alone), or close it.
- **Emergency revert** (owner only): Actions → **emergency-revert** with `to_tag` (an earlier pipeline release, for example `v1.0.4`).
  - It first cancels a submission still in review (unless you untick `cancel_pending`).
  - It then restores `src/` and the bot fixtures and cases from that tag on `staging`. The release workflow ships them as the next, higher version, because the store never accepts a lower one.
- **Human changes** still go through a PR to `main` with `dist/` promoted, as before. They ship with the next bot release, or right away from Actions → **release** → *Run workflow* with `dry_run` unticked.
- **Rehearsal:** run **release** with `dry_run` ticked (the default). It builds, tests and zips, then only reads the store status. Or run **fix-agent** with `pipeline_test` ticked: the PR goes through review but never merges.

## 6. Setup reference

**GitHub (repository settings):**

- **Branches:** `main` and `staging`. Both have a ruleset: PR required, `ci-gate` required, no force-push or deletion, and the RaiseMark Bot App as the only bypass.
- **Environment:** `production`, deployment branches `main` and `staging`.
- **Labels:** `bot-fix`, `needs-human`, `parked-upstream-change`, `pipeline-test`.
- **GitHub App "RaiseMark Bot"** (installed on this repository only):
  - **Read and write:** Contents, Pull requests, Issues, Commit statuses, and Workflows. The release merges `main`'s workflow edits into `staging`, and GitHub refuses that push from an App without Workflows.
  - **Read:** Actions, Checks.
  - The App's client ID goes in the variable `BOT_APP_CLIENT_ID` and its private key in the secret `BOT_APP_PRIVATE_KEY`.
- **Variables** (not secrets): `NOTIFY_USER`, `CWS_PUBLISH_ENABLED`, `CWS_ITEM_ID`, `CWS_PUBLISHER_ID`, `GEMINI_MODEL` (`gemini-4-hydrogen`), `VERTEX_LOCATION` (`global`), `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT` (agents' Vertex account) and `GCP_PUBLISHER_SERVICE_ACCOUNT` (Chrome Web Store account).

**Google Cloud (owner's project, billing on, budget alert set):**

- **APIs enabled:** Vertex AI, Chrome Web Store, IAM Credentials, Security Token Service.
- **Workload Identity pool and provider:**
  - It trusts GitHub's OIDC issuer only for this repository on `refs/heads/main` and `refs/heads/staging`.
  - The provider maps `google.subject = assertion.sub`, plus `repository` and `ref` attributes.
- **Service accounts:**
  - **`raisemark-agent`** has `roles/aiplatform.user`. Only the subject `repo:<owner>/<repo>:ref:refs/heads/main` may impersonate it (the agent jobs).
  - **`raisemark-publisher`** has no project roles. Only the subject `repo:<owner>/<repo>:environment:production` may impersonate it (the store jobs).
  - **Add the publisher's email in the Chrome Web Store dashboard → Account → Service account.** The store allows one per publisher.

## 7. Costs

- **Free:** GitHub Actions on a public repository, the GitHub App, rulesets, environments, releases and emails; CodeRabbit (open source); the Chrome Web Store API; Workload Identity Federation.
- **Claude plan usage:** the twice-daily browser check.
- **Vertex AI tokens:** the only new bill, paid by the owner's Google Cloud project, and only when you start a fix. Each attempt logs its token counts in the PR comment. Check current Gemini pricing in the Google Cloud console.

## 8. Tests

See `docs/07` §8 for test IDs: S-08, S-09, U-26–U-32, B-19–B-21b. Run them with `npm test` and `npm run test:browser` like every other test.

**Not covered until the owner finishes setup:**
- a real store upload;
- the browser check on a real bot release;
- the Chromebook canary.
