/**
 * The rule this task's brief set: no click or reply on a card that continues
 * its task files a plan's parts. A bounded check on the real path: every
 * sequence of up to three steps - the planner revising its plan card as the
 * plan card, as a card that continues its task with or without a plan on it,
 * putting up a second continuing card, the captain's click or "build it"
 * reply on the newest open card, and the first mate's start_plan - runs
 * through the real emit_card, `CardActions` and `startPlan`. After each step
 * the planning task has children only once start_plan ran while the plan
 * card's latest accepted revision was the plan card, worked out here from the
 * steps alone.
 */

import { describe, expect, it } from "vitest";
import { endTurn, fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { CHAIN, plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { initOverflowDir } from "../overflow";
import { CardChoiceUnavailableError } from "./cardActions";

fakeCrewTimersEachTest();
initOverflowDir(scratchDir("plan-continues-bounded-overflow-"));

const STEPS = [
  "plan-card",
  "continues-with-plan",
  "continues",
  "second-card",
  "click",
  "reply",
  "start",
] as const;
type Step = (typeof STEPS)[number];
const BOUND = 3;

function* sequences(length: number): Generator<Step[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const head of sequences(length - 1)) for (const step of STEPS) yield [...head, step];
}

async function run(steps: readonly Step[]): Promise<void> {
  const h = await plannerWithPlanCard({ continues: true });
  const open = () => h.cardStore.listOpen().filter((card) => card.taskId === h.taskId);
  const filed = () => h.tasks.graph.children(h.taskId).length;
  const active = () => h.tasks.get(h.taskId)?.status !== "done";
  /** A plan is kept from the plan card's latest accepted revision. */
  let kept = false;
  let started = false;
  /** The planner's turn on the captain's click or words ends, which returns its cards. */
  const turnEnds = async () => {
    await tick();
    if (active()) await endTurn(h.crewmate, h.taskId);
  };

  for (const [index, step] of steps.entries()) {
    const at = `${steps.join(" > ")} (step ${index + 1})`;
    if (step === "start") {
      const answer = h.supervisor.startPlan(h.taskId);
      expect("refused" in answer, at).toBe(!kept);
      started ||= kept;
    } else if (step === "click") {
      // The newest card that takes the press: one behind another is not ready.
      for (const card of open().reverse()) {
        const pressed = await (async () =>
          h.supervisor.cardActions.act(card.id, "build", "chrome"))().then(
          () => true,
          (error: unknown) => {
            expect(error, at).toBeInstanceOf(CardChoiceUnavailableError);
            return false;
          },
        );
        if (pressed) break;
      }
      await turnEnds();
    } else if (step === "reply") {
      const card = open().at(-1);
      if (card) h.supervisor.cardActions.replyToCard(card.id, "Looks good, build it.");
      await turnEnds();
    } else if (active()) {
      const fields = {
        "plan-card": { ...CHAIN },
        "continues-with-plan": { ...CHAIN, continues: true },
        continues: { continues: true },
        "second-card": { id: "interview", continues: true },
      }[step];
      const emit = (extra: { reply?: string; answers_message?: number } = {}) =>
        (async () => h.planCard({ ...fields, ...extra }))().then(
          () => "up",
          (error: unknown) => String(error),
        );
      let emitted = await emit();
      // A card under the captain's reply also says what it changed, and which message that answers.
      for (
        let retry = 0;
        retry < 2 && /waits on your answer|does not name it|without saying how/.test(emitted);
        retry += 1
      ) {
        const message = /captain's message (\d+)/.exec(emitted)?.[1];
        emitted = await emit({
          reply: "Updated the card.",
          ...(message ? { answers_message: Number(message) } : {}),
        });
      }
      // An answered card's id takes no new choices: the card stays as it was.
      if (emitted.includes("already answered")) continue;
      if (step === "continues-with-plan")
        expect(emitted, at).toContain("continues its task asks for no build");
      else expect(emitted, at).toBe("up");
      if (step === "plan-card") kept = true;
      if (step === "continues") kept = false;
    }
    await tick();
    expect(filed() > 0, at).toBe(started);
  }
}

describe("no click or reply on a continuing card files a plan's parts", () => {
  const all = [1, 2, BOUND].flatMap((length) => [...sequences(length)]);

  it(`holds for every sequence of up to ${BOUND} steps (${all.length} sequences)`, async () => {
    for (const steps of all) await run(steps);
  }, 300_000);
});
