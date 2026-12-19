# Security Policy

## Supported versions

Only the latest version in the [Chrome Web Store](https://chromewebstore.google.com/detail/raisemark-ai-search-contr/dajhiagnoeihacmlcdlclkmglffdgefc) gets security fixes. Chrome installs updates automatically.

## Report a vulnerability

Please report privately, not in a public issue or comment:

1. **Preferred:** [open a private report on GitHub](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/security/advisories/new). You need a GitHub account. Only you and the maintainers can see it.
2. **Or email** [info@raisemarkai.com](mailto:info@raisemarkai.com) with "Security" in the subject.

Include the extension version, the Chrome or ChromeOS version, the steps to reproduce, and what an attacker or student could do.

**Never include student information.** Leave out names, email addresses, real searches and screenshots that show them.

## What to expect

- We acknowledge your report within 5 business days.
- We send a first assessment or a progress update within 14 days.
- Fixes ship through the Chrome Web Store, so timing also depends on Google's review.
- We credit you in the release notes if you'd like.

Please give us a reasonable chance to ship a fix before you publish details.

## In scope

- Any way the extension could send data off the device or expose student information
- A student bypassing or changing settings on a managed, force-installed copy
- Code execution, or another site or extension controlling RaiseMark
- The build and release process in this repository

## Not a security issue

- **An AI feature that reappears** because Google changed its pages. Email info@raisemarkai.com so we can fix it.
- **Using another search engine, browser or unmanaged device.** RaiseMark only covers Google Search in Chrome and is not a web filter.
- **Vulnerabilities in Google Search or Chrome.** Report those to Google.
