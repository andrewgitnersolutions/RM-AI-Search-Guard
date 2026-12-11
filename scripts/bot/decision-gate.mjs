/**
 * Decision gate (D11): before the fix agent spends a writing-model call on a leak the detector
 * reported, Gemini Decision 1 independently judges whether the captured element really is a
 * Google AI feature. Only a confident "yes" lets the fix go ahead; anything else parks the PR for
 * the owner. Decision 1 only scores the options defined here, so the element's own text can at
 * worst tilt the score; it can't make the gate say anything else.
 * Runs in: Node in GitHub Actions (fix-agent.yml, through fix-agent.mjs) or locally with a mock.
 * Must never: see anything but the sanitized fixture (not the detector's free-text note); let a
 * failed or uncertain call count as a yes (fail closed: no fix without a confident yes).
 * Shared with: scripts/bot/agent-common.mjs (askDecisions), scripts/bot/fix-agent.mjs; test U-34.
 */
import { askDecisions } from "./agent-common.mjs";

/** Lowest calibrated P(yes) that lets a detector-started fix go ahead. */
export const MIN_P_AI = 0.7;

export const GATE_QUESTIONS = {
  is_ai_feature: {
    type: "noul",
    instructions:
      "The input is an HTML fragment cut from a Google Search page, with scripts, styles, images and long text removed; " +
      "tag names, short attribute values and short labels remain. Is this fragment a Google AI feature shown to the searcher, or a container of one?",
    criteria: {
      true_description:
        "An AI Overview or other AI-generated answer, an AI Mode tab, button, chip or link, an AI follow-up or 'ask anything' box, " +
        "a Search Labs, Lens or Gemini entry point, or an 'AI-generated' badge or label.",
      false_description:
        "Organic results, ads, People Also Ask without AI badges, navigation tabs other than AI Mode, the search box itself, " +
        "images, videos, news, or ordinary text that merely mentions AI.",
    },
  },
  surface: {
    type: "choice",
    instructions: "Which kind of Google Search element is this fragment?",
    criteria: {
      overview: "An AI Overview or another AI-generated answer block.",
      aimode: "An AI Mode entry point: a tab, button, chip or link that opens AI Mode.",
      aux: "Another AI feature: Lens or Labs entry points, AI follow-up boxes, AI-badged People Also Ask.",
      none: "Not an AI feature.",
    },
  },
};

/**
 * Turn Decision 1's answers into go / no-go.
 * @param {Record<string, any>} answers - Answers keyed like GATE_QUESTIONS.
 * @param {"overview"|"aimode"|"aux"} surface - The surface the detector reported.
 * @returns {{ go: boolean, pAi: number, readAs: string, why: string }} why is a fixed sentence
 * built from numbers and option ids only (no model text), safe to post.
 */
export function gateVerdict(answers, surface) {
  const pAi = Number(answers?.is_ai_feature?.noul);
  const readAs = String(answers?.surface?.choice ?? "");
  if (!Number.isFinite(pAi) || !Object.hasOwn(GATE_QUESTIONS.surface.criteria, readAs)) {
    return { go: false, pAi: 0, readAs: "none", why: "Gemini Decision 1 gave no usable answer, so the agent didn't try a fix." };
  }
  const p = pAi.toFixed(2);
  if (pAi < MIN_P_AI || readAs === "none") {
    return { go: false, pAi, readAs, why: `Gemini Decision 1 isn't confident the captured element is a Google AI feature (P = ${p}, below ${MIN_P_AI}; read as \`${readAs}\`), so the agent didn't try a fix. If it is a real leak, start the fix agent yourself.` };
  }
  const note = readAs === surface ? "" : ` It reads it as \`${readAs}\` rather than \`${surface}\`; the agent keeps \`${surface}\`.`;
  return { go: true, pAi, readAs, why: `Gemini Decision 1 agrees this is a Google AI feature (P = ${p}).${note}` };
}

/**
 * Ask Decision 1 about one sanitized fixture.
 * @param {{ html: string, surface: string, mock?: Record<string, any> }} o
 * @returns {Promise<ReturnType<typeof gateVerdict> & { tokens: number }>} Never throws: a failed
 * call is a no-go (fail closed) with the error in why.
 */
export async function runGate(o) {
  try {
    const { answers, tokens } = await askDecisions({ input: o.html, questions: GATE_QUESTIONS, mock: o.mock });
    return { ...gateVerdict(answers, o.surface), tokens };
  } catch (err) {
    // The error text goes into a PR comment unquoted, so keep only plain characters.
    const msg = (err instanceof Error ? err.message : String(err)).replace(/[^\w .,:;()/-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    return { go: false, pAi: 0, readAs: "none", why: `The Gemini Decision 1 check couldn't run (${msg}), so the agent didn't try a fix.`, tokens: 0 };
  }
}
