/**
 * Turn a fix-agent or response-agent result JSON into the Markdown comment the workflow posts on
 * the bot PR. Model text is quoted and defanged (quoteForComment); test output goes in a code block.
 * Runs in: Node in GitHub Actions. No network.
 * Must never: post unescaped model text, mentions or links from the model.
 * Shared with: .github/workflows/fix-agent.yml, response-agent.yml.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { quoteForComment } from "./agent-common.mjs";

/**
 * Render one result.
 * @param {"fix"|"response"} kind - Which agent produced it.
 * @param {object} r - Result JSON.
 * @returns {string} Markdown (no leading mention; the notify step adds it).
 */
export function render(kind, r) {
  const adds = (r.additions ?? []).map((a) => `- \`${a.list}${a.lang && a.lang !== "none" ? `.${a.lang}` : ""}\`: \`${String(a.value).replace(/`/g, "")}\``).join("\n");
  const fence = (t) => `\`\`\`text\n${String(t).replace(/```/g, "'''").slice(0, 3000)}\n\`\`\``;
  const usage = r.usage?.input || r.usage?.output ? `\n\nModel tokens: ${r.usage.input} in, ${r.usage.output} out.` : "";
  if (kind === "fix") {
    // gate.why is built from numbers and option ids only (decision-gate.mjs), never model text.
    if (r.gate && !r.gate.go) return `the fix agent didn't try a fix; it needs you.\n\n${r.gate.why}`;
    const gate = r.gate?.go ? `\n\n${r.gate.why}` : "";
    if (r.status === "fixed") return `the fix agent added ${r.additions.length} entr${r.additions.length === 1 ? "y" : "ies"} to \`google-dom.json\` (attempt ${r.attempts}); local gates passed. CI and CodeRabbit review next, then the router merges it if both are clean.${gate}\n\n${adds}\n\nAgent's reasoning:\n${quoteForComment(r.rationale)}${usage}`;
    if (r.status === "already-fixed") return `the current selectors already hide this element, so this PR only adds it as a regression case (no release needed). CI and CodeRabbit review next.`;
    return `the fix agent parked this case after ${r.attempts} attempt(s); it needs you.${gate}\n\nAgent's reasoning:\n${quoteForComment(r.rationale)}\n\n${(r.failures ?? []).length ? fence(r.failures.join("\n\n")) : ""}${usage}`;
  }
  if (r.status === "revised") return `the response agent revised this PR's additions (cycle ${r.cycle}) after CodeRabbit's comments; local gates passed.\n\n${adds}\n\nReply to the review:\n${quoteForComment(r.reply)}${usage}`;
  if (r.status === "nothing-to-do") return `the response agent had nothing to do: ${r.reason}.`;
  return `the response agent escalated this PR: ${String(r.reason).split("\n")[0]}\n\nAgent's note:\n${quoteForComment(r.reply)}${String(r.reason).includes("\n") ? `\n\n${fence(r.reason)}` : ""}${usage}`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, file] = process.argv.slice(2);
  process.stdout.write(`${render(kind, JSON.parse(readFileSync(file, "utf8")))}\n`);
}
