# 08 — Automated Fix & Release Pipeline

**Status (2026-12-10):** built and tested offline. The Chrome Web Store kill switch `CWS_PUBLISH_ENABLED` is **off** (dry run) until the owner turns it on. The Chromebook canary isn't built yet; until it is, the detector runs on the owner's Mac. Owner decisions in `docs/07` §2:
- **D9:** only CI release jobs touch the store;
- **D10:** bots edit only `src/shared/google-dom.json`;
- **D11:** detection and fix starts are automatic;
- **D12 (2026-12-15):** Chrome-side changes go to a Claude fix session in a private work repo, and its PR merges only with the owner's approval (§10);
- **D13 (2026-12-15):** every release waits on `staging` until a live check on the owner's Mac passes (§11);
- **D14 (2026-12-15):** the bot secrets live in the `bots` and `production` environments (§7).

Google changes its Search markup often. When an AI surface starts leaking past RaiseMark, this pipeline:
1. notices it on its own;
2. turns one captured example of the leaked element into a tested selector update;
3. after a live check passes, ships it as a GitHub Release and a Chrome Web Store submission.

Selector fixes need no approval step: you get an email when an agent starts work and at each later step. Chrome-side changes need code or admin guidance, so a Claude session researches them and proposes a change. That change ships only after you approve it (§10).

## 0. How often things change (measured 2026-12-10)

- **Chrome itself:** since Chrome 153 (September 8, 2026), a major version ships every 2 weeks, about 2 a month. Each has a Beta 3 weeks earlier, plus several small security updates a week. Most can't affect RaiseMark, which uses only stable extension APIs. What matters are Chrome's own AI features, such as the address-bar AI Mode button, the `AIModeSettings` policy and Gemini in Chrome. Those come a few times a year and need code changes, so the signal watcher reports them to the owner instead of starting the bot. When the Claude bridge is on, it also starts a Claude fix session (§10).
- **Google Search's AI markup:** Google publishes no change log. The most-starred open-source AI Overview blocker (`zbarnz/Google_AI_Overviews_Blocker`) shipped fixes for Google changes in about 6–8 bursts over the 14 months to December 2026, recently about once a month, often 2–4 fixes in a week. **Expect the fix agent to start about 1–2 times a month, sometimes several times in one week.**

## 1. How a fix flows

1. **Something starts it.**
   - **Normally the detector does** (§2): it saw a leak in a real browser on two test searches, or on two runs in a row.
   - **You can still start it by hand** with Actions → **fix-agent** → *Run workflow* on `main`, or from a terminal:
   ```bash
   gh workflow run fix-agent.yml --ref main -f surface=overview -f lang=en -f snippet="$(pbpaste)"
   ```
   - **Inputs:** the leaked element's `outerHTML` (DevTools → right-click the element → *Copy* → *Copy outerHTML*), the surface (`overview`, `aimode` or `aux`) and the Google UI language (`en` or `es`).
   - **Limits:** only the owner's GitHub account (`NOTIFY_USER`) can start it; the detector uses that account's `gh` login on the Mac. Only one unparked bot PR can be open at a time, and there are at most 3 runs a day.
2. **Sanitize and open a draft PR.** `scripts/bot/sanitize-snippet.mjs` strips the snippet in a JavaScript-off, offline Chromium. It drops scripts, styles, images, organic results, search inputs, links outside Google, and any text that isn't a short heading, tab or button label. The result is committed as `tests/browser/fixtures/bot-<id>.html` plus `tests/browser/bot-cases/<id>.json`, and a **draft PR to `staging`** opens with an `@mention`. That mention is your "agent started" email, with the PR link.
3. **Confirm (detector starts only).** Before any writing-model call, **Gemini Decision 1** (`gemini-decision-1`, `scripts/bot/decision-gate.mjs`) judges the sanitized fixture on its own:
   - It answers two closed questions: is this a Google AI feature (yes/no), and which kind is it.
   - The fix goes ahead only if the calibrated P(yes) is at least 0.7. Otherwise the PR is parked and you get an email with the number.
   - A failed call also parks it (fail closed).
   - The detector's free-text note never reaches it.
   - Fixes you start yourself skip this step.
4. **Propose selectors.** The fix agent runs `staging`'s scripts and tests, so it first stops if they differ from `main`'s (see §3, "Staging sync"). Then `scripts/bot/fix-agent.mjs` checks that the detector's probe sees the element as an AI feature (test B-22b). If it doesn't, no selector change could pass CI, so the case parks before any model call. Otherwise it asks **Gemini 4 Hydrogen on Vertex AI** (`gemini-4-hydrogen`, JSON-schema output) for at most 5 additions to `src/shared/google-dom.json`. The script validates them, writes the file, and runs the build plus every static and unit test, the bot browser tests and the detector probe tests (the browser tests `ci-gate` runs on bot cases). If they fail, it feeds the failure back once. It then marks the PR ready, or parks it (`parked-upstream-change` + `needs-human`) when the leak can't be fixed by data alone.
5. **Check.** `ci-gate` runs on the PR. There is no CodeRabbit step for bot PRs: CodeRabbit won't review a PR opened by a bot account unless the bot has a CodeRabbit seat, and the owner's plan can't assign one. It refused both the bot's and the owner's `@coderabbitai review` (2026-12-12). The email you get when the agent opens the PR is your chance to stop it: add `needs-human` or close it.
6. **Merge.** The **bot-router** (on CI completion and every 20 minutes) squash-merges into `staging` once `ci-gate` from GitHub Actions is green on the PR's current commit. It never uses GitHub auto-merge. It flags the PR `needs-human` and emails you if CI fails, CI hasn't finished within 6 hours, the PR stays a draft over 2 hours, or it stays parked over 3 days. PRs labeled `pipeline-test` never merge; the router only says it *would* merge.
7. **Release candidate.** Any `src/` change on `staging` starts **release**, and so does a Claude fix the router merges into `main` (commit subject `claude: …`):
   - it merges `main` into `staging` and bumps the patch version above the latest release tag;
   - it builds and runs every test, promotes `dist/` and re-runs the tests (S-02b proves `dist/` came from `src/`);
   - it commits `release: vX.Y.Z` and zips `dist/` **once**, recording a SHA-256, as the run's `release-zip` artifact;
   - it pushes that commit to **`staging` only** and sets the commit status `raisemark/staging-live-check` to *pending*, linked to the run.
8. **Live check, promote and publish** (D13, §11).
   - Your Mac opens that zip in a separate test window on four fixed searches and asks you **Pass / Fail / Later**. Your answer is posted as the status (*success* or *failure*; *error* if the check couldn't start).
   - On *success* from your account, **release-promote** checks that the commit is still `staging`'s head, came from a green release run, and has a green `ci-gate`.
   - It then checks the zip against its SHA-256, and in one atomic push fast-forwards `main` and adds the tag. It creates the GitHub Release with the zip and checksum.
   - In the `production` environment, the same zip goes to the **Chrome Web Store API v2** (`fetchStatus` → `upload` → `publish`, `DEFAULT_PUBLISH`).
   - It never publishes a version at or below the live one. It never cancels a review: if an older version is in review, the new one waits.
   - Each PR the release shipped gets an `@mention` comment with the result.
9. **Store sync.** Every 6 hours **store-sync** compares the latest release with the store:
   - when Google publishes it, store-sync sets the `raisemark/store-live` commit status and emails you;
   - it submits a release that was waiting behind an earlier review;
   - it opens one `needs-human` issue on a rejection or takedown.
10. **Browser check.** A Claude desktop scheduled task on the owner's Mac (`raisemark-live-check`, 9am and 5pm) runs only when the latest release is store-live but not yet checked.
   - It confirms Chrome has updated to that version, then runs the English and Spanish live-Google checks (the L-tests) in the owner's Chrome, on synthetic queries.
   - It posts the `raisemark/live-check` status plus a PR comment.
   - On a CAPTCHA or "unusual traffic" page it records **INCONCLUSIVE** and never tries to get past it.

## 2. Detection (D11)

Nothing in GitHub Actions looks at Google Search itself. Cloud servers get "unusual traffic" CAPTCHAs, automated searching goes against Google's terms, and getting past either is forbidden (AGENTS.md). Detection has two parts:

- **The signal watcher** (`signal-watch.yml`, every 6 hours, free) reads public early warnings:
  - **News and blogs:** Search Engine Roundtable, the Google Search, Search Central and Chrome blogs, and 9to5Google's Search feed.
  - **Your Google Alerts** (optional): RSS feeds whose URLs go in the secret `ALERTSRSSFEEDS`.
  - **Tavily news search** (optional): set the secret `TAVILYAPI`. The free tier gives 1,000 credits a month; this uses about 240.
  - **Other blockers:** commits to other open-source AI Overview blockers.

  **Gemini Decision 1** classifies each new item in its own request, as `search_ui`, `chrome` or `none`, with a calibrated confidence. It writes no text. It only picks among options defined in `scripts/signals/watch.mjs`, so a planted article can at worst be misclassified; it can't put its own words into the issue or into the detector's searches.
  - **Google-side signals** (confidence 0.6 or higher) go into the **Detector signals** issue. It's edited in place, so updates send no email. Each signal carries a test search Decision 1 picked from a fixed list of six English and Spanish queries.
  - **A Chrome-side change** at confidence 0.85 or higher opens a `needs-human` issue that emails you. Decision 1 also picks its Chrome topic (Gemini in Chrome, address-bar AI Mode, enterprise policy, extension APIs, other). Only one issue opens per topic in 14 days; later reports are added to its body without an email. Posts on social media (Facebook, Instagram, X, YouTube, Reddit, LinkedIn and similar) are recorded as signals but never alert.
  - Signals never start a fix.
- **The detector** is a Claude desktop scheduled task on the owner's Mac (`raisemark-live-check`, 9am and 5pm, Sonnet 5.5). Its instructions are reviewed in [`scripts/detector/DETECTOR.md`](../scripts/detector/DETECTOR.md). In the owner's Chrome, with RaiseMark from the store, it does this each run:
  - runs two English and two Spanish test searches, plus up to three signal searches;
  - takes a screenshot of each and runs the read-only probe [`scripts/detector/probe.js`](../scripts/detector/probe.js) to list visible AI-labelled elements;
  - checks that organic results and the search box stay visible, and that AI Mode URLs still redirect.

  Then it decides:
  - **Confirmed, fixable leak** (2 searches, or 2 runs in a row, and no bot PR already open for it): it extracts the element and starts the fix agent, whose draft PR emails you.
  - **A leak inside the search box, over-hiding, a broken redirect, or RaiseMark not running:** it opens a `needs-human` issue that emails you, once per problem.
  - **A CAPTCHA:** the run is inconclusive and it does nothing.
  - **After a publish,** it also posts `raisemark/live-check`.

  **Limit:** it only runs while the Mac is awake with Claude and Chrome open. A change that appears overnight is caught at the next run. The Chromebook canary will remove this limit later.

## 3. What a bot may change (D10)

Only these, enforced by `scripts/bot/check-allowlist.mjs` in `ci-gate`:

- **Modify** `src/shared/google-dom.json`. Existing entries are frozen; bots append new ones only.
- **Add** `tests/browser/fixtures/bot-*.html`: sanitized, ≤20 KB, no scripts, frames, handlers or `javascript:`.
- **Add** `tests/browser/bot-cases/*.json`: exactly `{fixture, surface, lang}`.

Everything else (code, tests, workflows, `static-guard.css`, the safety guard, `schema.json`, the manifest) is human-only. Other layers of defense:

- **`scripts/bot/validate-google-dom.mjs`:** selectors ≤200 characters with a class, id or attribute; no bare tags, no `*`, no commas, no pseudo-elements, no protected landmarks (`#search`, `#rso`, `[name="q"]`, …) and only Chrome 134 pseudo-classes. Labels must be lowercase, mention "AI"/"IA", and never name core Google UI. Every entry carries a `fragile` note with its date.
- **B-19:** every selector parses and matches no organic result, landmark or search box on the clean fixtures.
- **B-20:** each bot case loads a **locked template page** (6 organic results, a search box, nav tabs, PAA, footer) with the leaked element injected. The element must disappear, and everything in the template must stay visible. The agent can't choose these expectations.
- **At runtime,** every hide still passes the Organic Results Safety Guard (`isUnsafeToHide`).

Bot-added selectors hide through the JavaScript sweep, not `static-guard.css`. A new layout may flash briefly before the first sweep until a human mirrors the selector into the CSS.

**Staging sync (2026-12-12).** One bot PR may change files outside the list above: the sync PR, which copies only what a human has already merged into `main`. The fix agent and `ci-gate` on bot PRs run `staging`'s scripts and tests, but pipeline changes land on `main`, and `staging` used to catch up only at the next release. In between, bot fixes crashed or failed on stale tests.

- **What it copies:** everything except `src/`, `dist/`, `tests/browser/fixtures/bot-*` and `tests/browser/bot-cases/`. Those reach `staging` only through bot fix PRs and releases, so unreleased bot work survives and a sync never starts a release.
- **How:** `sync-staging.yml` runs on every push to `main`. It rebuilds the branch `sync/staging-from-main` as one commit on `staging` (`scripts/bot/staging-sync.mjs apply`), opens or updates the PR (label `staging-sync`), or closes it when `staging` already matches.
- **Check:** for `sync/*` branches, `ci-gate` runs `staging-sync.mjs verify`. The PR must be exactly one commit that names a `main` commit (`Main-Commit:` line), match it on every copied path, and touch nothing kept. The router merges it once `ci-gate` is green, without an email; if CI fails it flags `needs-human` and emails you as usual.
- **Guards:** the fix agent runs `staging-sync.mjs drift` before anything else and stops, without using up a daily run, if `staging` is behind; start it again after the sync PR merges. The release runs the same copy before merging `main`, so a sync PR that hasn't landed yet can't make that merge conflict. Each of these runs `main`'s copy of the script, since `staging`'s may be the stale one.

## 4. Privacy

- **Capture snippets only from a synthetic query** (for example "how do volcanoes form"), **never from a student device or a real student search.** The detector only runs its fixed test searches and signal searches that pass a strict character check. The sanitized fixture is committed to this **public** repository, and Actions logs are public too.
- The signal watcher reads only public web pages and, if you set them up, your own Google Alerts feeds (it never logs their URLs) and Tavily searches with fixed query text.
- The model sees only the sanitized fixture, the current `google-dom.json` and the rules. It never sees a student, a device, a URL with a query, or any district data. The extension itself is unchanged: it still sends nothing anywhere (`PRIVACY.md`).
- **Claude fix sessions** (§10) read this public repository and public primary sources only. They have no connectors, so no email, calendar or files, and they can't reach student or district data.
- **The live check** (§11) opens four fixed synthetic searches in a separate test profile on the owner's Mac, for the owner to look at. Only *Pass* or one reason from a fixed list goes to GitHub, never free text.
- Writing-model calls go from GitHub Actions to Vertex AI in the owner's Google Cloud project, through keyless Workload Identity Federation. **Gemini Decision 1 is only on the Gemini Developer API for now** (Google lists Google Cloud support as "coming soon"), so its calls use an API key from the same project, stored as the secret `GEMINI_DECISIONS_API_KEY`. It sees only public news items and the sanitized fixture. With a paid-tier key (billing on), Google doesn't use the inputs to improve its products.

## 5. The emails you get

Every email is a GitHub notification for an `@mention` of `NOTIFY_USER`. Keep *Participating and @mentions* email on in GitHub settings.

| When | Where | Says |
|---|---|---|
| Agent starts (by the detector or by you) | New draft PR | Who started it, surface, language, fixture, run link |
| Detector finds something the bot can't fix | New `needs-human` issue | What it saw, on which test search |
| Signal watcher sees a likely Chrome-side change | New `needs-human` issue | Source link and why it matters |
| Agent finishes | PR comment | Entries added (or parked) and the model's reasoning, quoted |
| PR stuck or failed | PR comment + `needs-human` | Which rule fired |
| Release submitted, dry run, queued or refused | Each shipped PR (or a closed issue if none) | Version and store result |
| Store published it | Each shipped PR | "vX is live" |
| Rejected or taken down | New `needs-human` issue | Check the store email and dashboard |
| Release blocked | New `needs-human` issue | Run link; nothing was published |
| Release candidate built | Each PR it carries | "vX is on `staging`, waiting for the live check" |
| Release candidate ready to check | Mac notification, test window and a Pass / Fail / Later dialog | Look at the 4 tabs and click; *Later* asks again in an hour |
| You clicked Fail, the check couldn't start, or nobody answered within 24 hours of the request | New `needs-human` issue "Live check failed / inconclusive / waiting: vX" (and a message in the Claude chat when the bridge is on) | What happened; comment `/retry` or reply "retry" in the chat |
| Claude session started on a Chrome alert | Comment on the alert issue | It's researching |
| Claude session finished | Comment on the alert issue | Its report: no change needed (alert closed), needs you, or a fix PR coming |
| Claude fix PR opened or updated | New PR to `main` (bot) | The report, guard results; approve to merge |
| Claude fix ready | PR comment | `ci-gate` passed; approve that commit to merge it |
| Claude fix blocked by the change guard | Comment on the alert issue | Which paths or patterns; nothing imported |
| Browser check | Release PR comment + `raisemark/live-check` status | PASS, FAIL or INCONCLUSIVE per check |

## 6. Controls and emergencies

- **Kill switch:** repository variable `CWS_PUBLISH_ENABLED`. Anything but `true` makes every store step a dry run that only reads `fetchStatus`.
- **Pause bots:** add `needs-human` to a bot PR (the router leaves it alone), or close it.
- **Pause detection:** pause the `raisemark-live-check` scheduled task in Claude, and/or disable the **signal-watch** workflow in Actions.
- **Pause Claude sessions:** delete the `CLAUDE_WORK_REPO` variable (the bridge then does nothing), or pause the routine in Claude. A Claude PR never merges without your approval of its exact commit; to reject one, request changes or close it.
- **Live check:** comment `/retry` on a "Live check …" issue (or reply "retry" in the Claude chat) to check again. **Emergency only:** Actions → **release-promote** with `skip_live_check` ticked (and `dry_run` unticked) promotes the current candidate without it. Rehearse with `dry_run` ticked.
- **Emergency revert** (owner only): Actions → **emergency-revert** with `to_tag` (an earlier pipeline release, for example `v1.0.4`).
  - It first cancels a submission still in review (unless you untick `cancel_pending`).
  - It then restores `src/` and the bot fixtures and cases from that tag on `staging`. The release workflow ships them as the next, higher version, because the store never accepts a lower one.
- **Human changes** still go through a PR to `main` with `dist/` promoted, as before. They ship with the next release candidate, or right away from Actions → **release** → *Run workflow* with `dry_run` unticked. Either way, the candidate waits for the live check.
- **Rehearsal:** run **release** with `dry_run` ticked (the default). It builds, tests and zips, then only reads the store status. Or run **fix-agent** with `pipeline_test` ticked: the PR goes through CI and the router but never merges.

## 7. Setup reference

**GitHub (repository settings):**

- **Branches:** `main` and `staging`. Both have a ruleset: PR required, `ci-gate` required, no force-push or deletion, and the RaiseMark Bot App as the only bypass.
- **Environments** (D14), both with deployment branches `main` and `staging` only:
  - `bots`: secrets `BOT_APP_PRIVATE_KEY`, `GEMINI_DECISIONS_API_KEY`, `TAVILYAPI`, `ALERTSRSSFEEDS`. Used by the router, bridge, signal watcher, staging sync, release build, release promote, fix agent and the revert's restore job.
  - `production`: secret `BOT_APP_PRIVATE_KEY`. Used by the store jobs.
  - No repository-level secrets: a workflow on any other branch can't read them. Test S-10 fails if a job reads a secret outside these environments.
- **Labels:** `bot-fix`, `needs-human`, `parked-upstream-change`, `pipeline-test`, `signal`, `staging-sync` (`sync-staging.yml` creates it if it's missing), `claude-fix`, `claude-research`.
- **Interaction limits:** collaborators only (Settings → Moderation). They expire after 6 months, so renew them.
- **GitHub App "RaiseMark Bot"** (installed on this repository and on the private work repo, §10):
  - **Read and write:** Contents, Pull requests, Issues, Commit statuses, and Workflows. The release merges `main`'s workflow edits into `staging`, and GitHub refuses that push from an App without Workflows.
  - **Read:** Actions, Checks.
  - The App's client ID goes in the variable `BOT_APP_CLIENT_ID` and its private key in the secret `BOT_APP_PRIVATE_KEY`.
- **CodeRabbit** (free for open source) is optional and only reviews your own PRs: tick **Trigger review** in its comment (repositories under 10 stars get no automatic reviews). It isn't part of the bot pipeline, because it skips PRs opened by a bot account without a seat. Leave **Autofix** off; it's a paid add-on.
- **Variables** (not secrets): `NOTIFY_USER`, `CWS_PUBLISH_ENABLED`, `CWS_ITEM_ID`, `CWS_PUBLISHER_ID`, `GEMINI_MODEL` (`gemini-4-hydrogen`), `VERTEX_LOCATION` (`global`), `GCP_PROJECT_ID`, `GCP_WIF_PROVIDER`, `GCP_SERVICE_ACCOUNT` (agents' Vertex account) and `GCP_PUBLISHER_SERVICE_ACCOUNT` (Chrome Web Store account).
- **Secret `GEMINI_DECISIONS_API_KEY`:** a Gemini API key created in Google AI Studio for the owner's billing-enabled project. In the Cloud console, restrict it to the Generative Language API. Optional variable `DECISION_MODEL` (default `gemini-decision-1`).
- **Optional signal sources:**
  - secret `ALERTSRSSFEEDS`: Google Alerts RSS URLs separated by spaces or line breaks (in Google Alerts set *Deliver to* → *RSS feed*). It must be a secret, not a variable: run logs on this public repository are public, GitHub prints variable values in them, and each feed URL carries the owner's Google account number;
  - secret `TAVILYAPI` (free Tavily account).

**The detector's Mac:**
- Claude desktop with the `raisemark-live-check` scheduled task.
- Claude in Chrome connected.
- `gh` signed in as the owner.
- A local clone of this repository.
- RaiseMark added by hand from the Chrome Web Store on an ordinary (unmanaged) Chrome profile, with its local settings changed to the Grades 6–8 band: everything hidden but **Web-only search off**. With Web-only on, Google never shows AI Overviews, so there would be nothing to watch.

**Google Cloud (owner's project, billing on, budget alert set):**

- **APIs enabled:** Vertex AI, Generative Language (for the Decision 1 key), Chrome Web Store, IAM Credentials, Security Token Service.
- **Workload Identity pool and provider:**
  - It trusts GitHub's OIDC issuer only for this repository, matched by its numeric owner and repository IDs (`repository_owner_id`, `repository_id`), on `refs/heads/main` and `refs/heads/staging`.
  - The provider maps `google.subject = assertion.sub`, plus `repository`, `repository_id` and `ref` attributes.
  - This repository was created after July 15, 2026, so GitHub's subject claims carry the numeric IDs too: `repo:andrewgitnersolutions@246602164/RM-AI-Search-Guard@1465969418:…` (written `<subject>` below). Check the live prefix with `gh api repos/<owner>/<repo>/actions/oidc/customization/sub`.
- **Service accounts:**
  - **`raisemark-agent`** has `roles/aiplatform.user`. Only the subject `<subject>:environment:bots` may impersonate it: the agent jobs run in the `bots` environment (D14), which changes their subject from `…:ref:refs/heads/main`.
  - **`raisemark-publisher`** has no project roles. Only the subject `<subject>:environment:production` may impersonate it (the store jobs).
  - **Add the publisher's email in the Chrome Web Store dashboard → Account → Service account.** The store allows one per publisher.

## 8. Costs

- **Free:** GitHub Actions on a public repository, the GitHub App, rulesets, environments, releases and emails; CodeRabbit (open source); the Chrome Web Store API; Workload Identity Federation.
- **Claude plan usage:** the twice-daily browser check, and Claude fix sessions (at most 3 a day; a Chrome change needing one comes a few times a year).
- **Free tiers:** Tavily (1,000 credits a month; the watcher uses about 240) and Google Alerts.
- **Gemini usage,** the only new bill, paid by the owner's Google Cloud project:
  - **Gemini 4 Hydrogen on Vertex AI** for fix attempts, about 1–2 fixes a month. Each attempt logs its token counts in the PR comment.
  - **Gemini Decision 1** for signal classification and the fix gate. It costs $0.10 per million input tokens, with no output tokens (Google's pricing page, December 2026). Each item is about 700 tokens, so even 60 items a run, 4 runs a day, stays under $1 a month; a typical month is a few cents.

  Check current Gemini pricing in the Google Cloud console.

## 9. Tests

See `docs/07` §8 for test IDs: S-08–S-10, U-26–U-38c, B-19–B-22c. Run them with `npm test` and `npm run test:browser` like every other test.

**Not covered until the owner finishes setup:**
- a real store upload;
- the browser check on a real bot release;
- a full Claude fix session and its import;
- the Mac live check on a real candidate;
- the Chromebook canary.

## 10. Claude fix sessions for Chrome-side changes (D12)

A Chrome-side change can't be fixed with selector data. A **Claude Code routine** (cloud, hands-off) researches it and, when RaiseMark or its admin docs need a change, proposes one. Its safety rests on four things:
- it can't write here;
- a guard filters what it may change;
- you approve each commit;
- the live check runs before the store.

**Why a separate repo.** A Claude cloud session acts on GitHub as you, through the Claude GitHub App. Installed here, it could push workflows, dispatch them, label and merge in your name, so an approval step here would mean nothing. Instead:
- The Claude App is installed **only on a private work repo** (variable `CLAUDE_WORK_REPO`, for example `andrewgitnersolutions/RM-AI-Search-Guard-claude`).
- That repo has Actions disabled, no secrets, and a ruleset that blocks changes to its default branch.
- Sessions read this public repo and push only `claude/chrome-<alert>` branches there.

**The flow.**
1. **Mirror.** The signal watcher opens a Chrome alert (`needs-human`, at most one per Chrome topic per 14 days; social-media posts never alert).
   - The **claude-bridge** workflow (`scripts/bot/claude-bridge.mjs`, every 15 minutes and on issue events; runs as the RaiseMark Bot) mirrors it as an issue in the work repo and comments here that a session started.
   - It mirrors only alerts from the last 48 hours, or ones you label `claude-research`, and at most 3 a day.
2. **Research and fix.** The routine starts on that issue (filter: opened by `raisemark-bot[bot]`, label `chrome-alert`). The session follows [`.claude/skills/chrome-change-fix/SKILL.md`](../.claude/skills/chrome-change-fix/SKILL.md):
   - It researches primary sources only. The article is untrusted.
   - It picks one outcome: no impact, docs, code, or needs you.
   - It makes the change on this repo's `main`, runs every test and the change guard, and has a fresh **change-auditor** subagent ([`.claude/agents/change-auditor.md`](../.claude/agents/change-auditor.md)) audit it, with up to 2 fix rounds.
   - It pushes the branch and posts one outcome comment. The routine's prompt and settings are in [`scripts/claude/ROUTINE.md`](../scripts/claude/ROUTINE.md). It has no connectors, and its network is limited to package registries and primary Chrome and Google sources.
3. **Guard and import.** The bridge runs **`scripts/bot/claude-guard.mjs`** on the branch.
   - **Blocked:**
     - anything outside `src/`, `dist/`, `tests/unit/`, `tests/browser/`, `docs/*.md`, `README.md` and `PRIVACY.md`;
     - workflows, scripts, `.claude/`, `AGENTS.md` and package files;
     - the manifest, schema and `google-dom.json`;
     - pipeline and bot tests;
     - executables, binaries, and more than 40 files.
   - **Your explicit OK needed** (the PR gets `needs-human`; remove it only if you accept every item):
     - DNR rule changes;
     - any change to the Organic Results Safety Guard or fewer `isUnsafeToHide()` calls;
     - added `src/` lines that call the network, navigate, inject HTML or code, use storage or new browser APIs, or encode strings;
     - links to unknown hosts;
     - `PRIVACY.md`;
     - deleted tests.
   - If nothing is blocked, the bridge squashes the branch into **one bot-authored commit on `main`'s history** (with a `Claude-Work-Commit:` line) and pushes it here as `claude/chrome-<alert>`. It then opens or updates a **PR to `main`** labelled `claude-fix`, with the session's report quoted: only primary-source links, no mentions. `ci-gate` runs the same guard again.
   - Claude PRs target `main`, not `staging`, because the staging sync would overwrite their docs and tests.
4. **Your approval.** The router merges a Claude PR only when all of these hold:
   - `ci-gate` is green on its head;
   - your latest review **approves that exact commit**;
   - it has no `needs-human` label.

   A new push needs a new approval. Read the whole diff, not just the report.
5. **Ship.** The merge (subject `claude: …`) starts a release candidate (§1 step 7). It reaches the store only after the live check (§11). The router closes the alert.

When a session finds no impact, the bridge posts its report on the alert and closes it. When the guard blocks a branch, the bridge comments why and imports nothing.

## 11. Pre-store live check on the owner's Mac (D13)

Every release candidate, from a bot, a Claude fix or a person, waits on `staging` until you check it on real Google. It's one click, about a minute per release.

- **What runs:** `scripts/live-check/raisemark-live-check.sh`, started by launchd every 10 minutes and after the Mac wakes. It keeps a copy of `main`'s scripts (never a candidate's) in `~/Library/Application Support/RaiseMark Live Check`. It runs `scripts/live-check/run.mjs poll`, which does nothing unless `staging`'s head is a release candidate with a pending `raisemark/staging-live-check`. When one is waiting, it:
  1. downloads that candidate's zip and checks its SHA-256 and version. It takes the zip from the release run the RaiseMark Bot linked to the candidate, found exactly as **release-promote** finds it, so you always test the run that would ship;
  2. sets the test profile's local RaiseMark settings to Web-only search **off**, the setting where AI Overviews appear. It does this in a short headless start with every web request blocked, so it never touches Google;
  3. opens an ordinary Chromium window on that separate profile, never your own Chrome, with the candidate loaded and four tabs:
     - "how do volcanoes form" (English);
     - "cómo se forman los volcanes" (Spanish);
     - an AI Mode `udm=50` link;
     - an `/aimode` link;
  4. shows a notification and a **Pass / Fail / Later** dialog. Pass only if:
     - no AI Overview or AI Mode button is visible;
     - normal results and the search box are there;
     - both AI Mode links land on normal results.
- **Your answer:**
  - **Pass** posts *success* under your account, linked to the release run you tested. **release-promote** then ships that run's zip, and refuses if your Pass names any other run or none.
  - **Fail** asks for a reason from a fixed list and posts *failure*: the candidate stays held, and you get an email.
  - **Later**, or no answer within 55 minutes, closes the window and asks again an hour later.
- **CAPTCHAs:** if Google shows one in the window, solve it yourself, as in any browser. Nothing automated drives Google or gets past a CAPTCHA (AGENTS.md).
  - An automated check was tried first (2026-12-15). Google answered its first search with an "unusual traffic" CAPTCHA, so it was replaced by this one-click check.
- **Reminders:** the router's watcher opens one `needs-human` issue as soon as you click Fail or the check can't start. It also opens one when nobody has answered 24 hours after the check was requested (the Mac's hourly re-asks don't reset that clock). With the bridge on, the issue is mirrored to the work repo and the Claude routine tells you in the Claude chat. Comment `/retry` on the issue, or reply "retry" in the chat, to be asked again.

**Setup (once):**
1. Create a fine-grained personal access token. It applies to this repository only. It needs **Commit statuses: read and write**, **Contents: read** and **Actions: read**, and it expires in 1 year.
2. Store it in your login Keychain as a password item named `raisemark-live-check`. Use Keychain Access → File → New Password Item, so the token is never typed into a terminal.
3. From a clone of this repository, run `scripts/live-check/install.sh`. It copies `main`'s runner and loads the LaunchAgent `com.raisemark.live-check`.

To try the window and dialog on a local build without posting anything: `node scripts/live-check/run.mjs local build`. The log is `live-check.log` in the folder above.
