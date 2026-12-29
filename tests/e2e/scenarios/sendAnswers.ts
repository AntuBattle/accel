import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { answering, toolCallCount } from "../providerRequest";

/**
 * A crewmate that asks in rounds on one card (docs/card-authoring.md, "Send
 * answers"): each captain reply under it is answered with the next round as a
 * revision. The revision is held until the spec lets it go, so the spec can
 * see the card wait for it.
 */
export const SEND_ANSWERS_PROMPT_MARKER = "interview me in rounds";
export const SEND_ANSWERS_LABEL = "Send answers";

export const sendAnswersTitle = (round: number): string =>
  `Round ${round} of the sign-in interview`;

const QUESTIONS = [
  "When do we ask for consent again?",
  "Who can read the consent record?",
  "What happens to a refused visitor?",
  "Where do we show the choice?",
];

function card(round: number) {
  return {
    id: "interview",
    title: sendAnswersTitle(round),
    body:
      `<p>One question decides round ${round}.</p>` +
      `<fieldset data-inf-options-only><legend>${QUESTIONS[round - 1]}</legend>` +
      `<label><input type="radio" name="round_${round}" value="yearly" required data-inf-recommended> Once a year</label>` +
      `<label><input type="radio" name="round_${round}" value="never" required> Never</label>` +
      "</fieldset>",
    actions: [
      {
        id: "send",
        label: SEND_ANSWERS_LABEL,
        default: true,
        effect: { kind: "send_answers" as const },
      },
      { id: "stop", label: "Stop and write the spec" },
    ],
  };
}

export const sendAnswers: Scenario =
  () =>
  ({
    body,
    isFirstmate,
    wantsStream,
    latestUserTail,
    hasToolResults,
  }): ScenarioAnswer | undefined => {
    if (isFirstmate || !wantsStream || !body.includes(SEND_ANSWERS_PROMPT_MARKER)) return undefined;
    if (hasToolResults) return { text: "The questions are on the card." };
    const named = answering(latestUserTail).answers_message;
    const shown = toolCallCount(body, "emit_card");
    if (shown === 0) return { calls: [{ name: "emit_card", args: card(1) }] };
    if (named === undefined) return undefined;
    return {
      threadHeld: [
        {
          name: "emit_card",
          args: {
            ...card(shown + 1),
            reply: `Round ${shown + 1} is ready.`,
            answers_message: named,
          },
        },
      ],
    };
  };
