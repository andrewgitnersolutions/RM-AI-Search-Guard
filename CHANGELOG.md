# Changelog

What changed for districts in each version. From v1.0.2 on, [GitHub Releases](https://github.com/andrewgitnersolutions/RM-AI-Search-Guard/releases) has the exact zip sent to the Chrome Web Store and its checksum.

## 1.0.2 (2026-12-18)

**Added**
- Optional settings to hide the Forums, Short videos, Shopping and Videos tabs. All four are off by default.
- The setting that hides AI Mode buttons now covers Google's new homepage AI buttons, including the search box **+** menu and **Create images**.

**Fixed**
- With Web-only search on, the Videos, Short videos, Forums and Books tabs open correctly instead of going to Web results.
- Unknown or repeated `udm` values in a link no longer get around Web-only search.

**Changed**
- The Admin Policy Generator is hidden on managed copies, so students don't see it. IT uses it on a copy they install themselves.

## 1.0.1 (2026-11-24)

**Security**
- Closed ways to reach AI Mode through alternate homepage addresses, encoded links and embedded frames.
- Tightened checks on messages inside the extension, and blocked the extension's own pages from contacting outside servers.
- The Policy Generator no longer exports invalid policies.
