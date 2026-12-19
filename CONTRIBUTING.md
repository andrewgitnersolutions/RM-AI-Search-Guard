# Contributing

Only approved collaborators can open issues and pull requests, which keeps this repository free of spam for school districts. Anyone can read, audit and fork the code under the [MIT License](LICENSE).

- **Report a bug or a Google page change:** email [info@raisemarkai.com](mailto:info@raisemarkai.com). Don't include student information.
- **Report a vulnerability:** follow [SECURITY.md](SECURITY.md).
- **Contribute code, selectors or translations:** email info@raisemarkai.com with your GitHub username and what you'd like to change.

## Making a change

You need Node.js 24.

```bash
npm ci
npx playwright install chromium
npm run typecheck
npm run build
npm test
npm run test:browser
```

1. Edit `src/`. Never edit `dist/` by hand.
2. Build, then run the tests above.
3. If the extension itself changed, run `npm run bump`, rebuild and test again, then run `npm run promote` to copy `build/` to `dist/`. Add the new version to [CHANGELOG.md](CHANGELOG.md).
4. Open a pull request against `main`. The `ci-gate` check must pass.

Merging a pull request that raises the version publishes it to the Chrome Web Store. See [docs/08-RELEASE-PIPELINE.md](docs/08-RELEASE-PIPELINE.md).

## Limits on every change

- No new permissions or host permissions without the owner's approval.
- Nothing may leave the device: no page text, searches, URLs, identifiers or analytics.
- No remote code, configuration or selectors.
- If settings or browser state are uncertain, protection stays on.

[AGENTS.md](AGENTS.md) has the full rules, the commenting standard and the test requirements.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
