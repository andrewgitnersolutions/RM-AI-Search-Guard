/**
 * Turn a fix-agent result JSON into the Markdown comment the workflow posts on the bot PR. Model text is quoted and defanged (quoteForComment); test output goes in a code block.
 * Runs in: Node in GitHub Actions. No network.
 * Must never: post unescaped model text, mentions or links from the model.
 * Shared with: .github/workflows/fix-agent.yml, test U-32.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quoteForComment } from "./agent-common.mjs";

/**
 * Render one fix-agent result.
 * @param {object} r - Result JSON.
 * @returns {string} Markdown (no leading mention; the notify step adds it).
 */
export function render(r) {
  const adds = (r.additions ?? []).map((a) => `- \`${a.list}${a.lang && a.lang !== "none" ? `.${a.lang}` : ""}\`: \`${String(a.value).replace(/`/g, "")}\``).join("\n");
  const fence = (t) => `\`\`\`text\n${String(t).replace(/```/g, "'''").slice(0, 3000)}\n\`\`\``;
  const usage = r.usage?.input || r.usage?.output ? `\n\nModel tokens: ${r.usage.input} in, ${r.usage.output} out.` : "";
  // gate.why is built from numbers and option ids only (decision-gate.mjs), never model text.
  if (r.gate && !r.gate.go) return `the fix agent didn't try a fix; it needs you.\n\n${r.gate.why}`;
  const gate = r.gate?.go ? `\n\n${r.gate.why}` : "";
  if (r.status === "fixed") return `the fix agent added ${r.additions.length} entr${r.additions.length === 1 ? "y" : "ies"} to \`google-dom.json\` (attempt ${r.attempts}); local gates passed. CI runs next; the router merges it into \`staging\` once ci-gate is green. To stop it, add the \`needs-human\` label or close the PR.${gate}\n\n${adds}\n\nAgent's reasoning:\n${quoteForComment(r.rationale)}${usage}`;
  if (r.status === "already-fixed") return `the current selectors already hide this element, so this PR only adds it as a regression case (no release needed). The router merges it once ci-gate is green.`;
  return `the fix agent parked this case after ${r.attempts} attempt(s); it needs you.${gate}\n\nAgent's reasoning:\n${quoteForComment(r.rationale)}\n\n${(r.failures ?? []).length ? fence(r.failures.join("\n\n")) : ""}${usage}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file] = process.argv.slice(2);
  process.stdout.write(`${render(JSON.parse(readFileSync(file, "utf8")))}\n`);
}
