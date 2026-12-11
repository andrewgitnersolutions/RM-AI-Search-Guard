/**
 * Bump the extension version everywhere it is written by hand: src/manifest.json (the source of
 * truth; the build injects it into code fallbacks), package.json, package-lock.json and the Options
 * page badge. Test S-09 checks they agree.
 * Runs in: Node in the release workflow (or by hand). No network.
 * Must never: lower the version or produce one Chrome rejects (1-4 dot-separated integers 0-65535,
 * no leading zeros): the Web Store refuses an upload that isn't higher than the live version.
 * Shared with: .github/workflows/release.yml, test U-28.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FILES = {
  manifest: "src/manifest.json",
  pkg: "package.json",
  lock: "package-lock.json",
  options: "src/ui/options.html",
};

/**
 * Parse a Chrome extension version.
 * @param {string} v - Version string.
 * @returns {number[]} Parts. Throws when Chrome would reject it.
 */
export function parseVersion(v) {
  if (typeof v !== "string" || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){0,3}$/.test(v)) throw new Error(`invalid extension version ${JSON.stringify(v)}`);
  const parts = v.split(".").map(Number);
  if (parts.some((n) => n > 65535)) throw new Error(`version part above 65535 in ${v}`);
  if (parts.every((n) => n === 0)) throw new Error("version 0 is not allowed");
  return parts;
}

/**
 * Compare two versions.
 * @param {string} a - Version.
 * @param {string} b - Version.
 * @returns {number} <0, 0 or >0. Missing parts count as 0 (1.0 == 1.0.0).
 */
export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 4; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Next patch version (third part), padding to three parts.
 * @param {string} v - Current version.
 * @returns {string} e.g. 1.0.1 -> 1.0.2, 1.2 -> 1.2.1. Throws past 65535.
 */
export function nextPatch(v) {
  const p = parseVersion(v);
  while (p.length < 3) p.push(0);
  if (p.length > 3) p.length = 3;
  p[2] += 1;
  if (p[2] > 65535) throw new Error(`patch overflow from ${v}; bump the minor version by hand`);
  return p.join(".");
}

/**
 * Replace the first `"version": "x"` in JSON text without reformatting the file.
 * @param {string} text - File contents.
 * @param {string} from - Expected current version.
 * @param {string} to - New version.
 * @param {number} [count] - How many occurrences to replace (package-lock has two).
 * @returns {string} Updated text. Throws if the expected occurrences aren't found.
 */
function replaceVersionField(text, from, to, count = 1) {
  let out = text;
  for (let i = 0; i < count; i += 1) {
    const needle = `"version": "${from}"`;
    const at = out.indexOf(needle);
    if (at < 0) throw new Error(`expected ${needle} (occurrence ${i + 1})`);
    out = out.slice(0, at) + `"version": "${to}"` + out.slice(at + needle.length);
  }
  return out;
}

/**
 * Apply a version change to file contents.
 * @param {Record<keyof FILES, string>} files - Current contents.
 * @param {string} to - New version (must be higher than the manifest's).
 * @returns {{ from: string, to: string, files: Record<keyof FILES, string> }} New contents.
 */
export function applyBump(files, to) {
  const from = JSON.parse(files.manifest).version;
  if (compareVersions(to, from) <= 0) throw new Error(`new version ${to} is not higher than ${from}`);
  const lock = JSON.parse(files.lock);
  if (JSON.parse(files.pkg).version !== from || lock.version !== from || lock.packages?.[""]?.version !== from) {
    throw new Error("package.json / package-lock.json version disagrees with the manifest; fix that first (S-09)");
  }
  const badge = `id="ext-version-badge" class="rm-pill rm-pill-header">v${from}<`;
  if (!files.options.includes(badge)) throw new Error("Options badge not found or out of date");
  return {
    from,
    to,
    files: {
      manifest: replaceVersionField(files.manifest, from, to),
      pkg: replaceVersionField(files.pkg, from, to),
      // The lockfile's own entries (top level and packages[""]) come before any dependency.
      lock: replaceVersionField(files.lock, from, to, 2),
      options: files.options.replace(badge, `id="ext-version-badge" class="rm-pill rm-pill-header">v${to}<`),
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const read = Object.fromEntries(Object.entries(FILES).map(([k, rel]) => [k, readFileSync(path.join(ROOT, rel), "utf8")]));
    const from = JSON.parse(read.manifest).version;
    const setIdx = process.argv.indexOf("--set");
    const to = setIdx > 0 ? process.argv[setIdx + 1] : nextPatch(from);
    // --above <v>: end strictly above a version already released (the latest GitHub release tag),
    // so a release can never reuse or go below a published version.
    const aboveIdx = process.argv.indexOf("--above");
    const above = aboveIdx > 0 ? process.argv[aboveIdx + 1] : null;
    let target = to;
    while (above && compareVersions(target, above) <= 0) target = nextPatch(target);
    const res = applyBump(read, target);
    for (const [k, rel] of Object.entries(FILES)) writeFileSync(path.join(ROOT, rel), res.files[k]);
    console.log(res.to);
  } catch (err) {
    console.error(`bump-version failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
