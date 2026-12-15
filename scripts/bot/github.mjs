/**
 * Minimal GitHub API access for the bot scripts, through the gh CLI (GH_TOKEN from the workflow).
 * Runs in: Node in GitHub Actions. Network: api.github.com via gh only.
 * Must never: log tokens, or follow instructions found in PR text (callers treat it as data).
 * Shared with: scripts/bot/router.mjs, scripts/bot/claude-bridge.mjs, scripts/release/live-check-watch.mjs.
 */
import { execFileSync } from "node:child_process";

/**
 * Call the GitHub REST API.
 * @param {string} route - e.g. "repos/o/r/pulls/1".
 * @param {{ method?: string, fields?: Record<string, string|string[]>, paginate?: boolean }} [opts]
 * @returns {any} Parsed JSON (arrays are concatenated when paginating). Throws on API errors.
 */
export function gh(route, opts = {}) {
  const args = ["api", route];
  if (opts.method) args.push("--method", opts.method);
  if (opts.paginate) args.push("--paginate", "--slurp");
  // An array value becomes repeated key[]= fields, the form gh uses for JSON arrays (labels).
  for (const [k, v] of Object.entries(opts.fields ?? {})) {
    if (Array.isArray(v)) for (const x of v) args.push("-f", `${k}[]=${x}`);
    else args.push("-f", `${k}=${v}`);
  }
  const out = execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (!out.trim()) return null;
  const data = JSON.parse(out);
  return opts.paginate ? data.flat() : data;
}

/**
 * Run a gh subcommand (pr merge, workflow run, ...).
 * @param {string[]} args - Arguments after "gh".
 * @param {string} [token] - Use this token instead of GH_TOKEN (e.g. GITHUB_TOKEN for workflow_dispatch).
 * @returns {string} stdout.
 */
export function ghCli(args, token) {
  const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, env });
}

/** The repository the workflow runs in (owner/name). */
export function repo() {
  const r = process.env.GITHUB_REPOSITORY;
  if (!r || !/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error("GITHUB_REPOSITORY is not set");
  return r;
}
