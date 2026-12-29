import type { CardAnswer } from "@shared/cards";
import { describe, expect, it } from "vitest";
import {
  endTurn,
  type FakeCrewmate,
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  reboot,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { InboxStore } from "../storage/inboxStore";
import { TaskService } from "../tasks/taskService";

/**
 * The rules, from the brief of the Send answers action: a press never closes
 * the card, never counts as an approval or a closing choice, and delivers
 * each round's answers exactly once, through a restart, a double press and
 * two open windows.
 *
 * A bounded check: every order, up to STEPS long, of a press on the round
 * shown (twice in a row is the double press, or the second window), a press a
 * window still showing the round before makes, the author's turn ending, the
 * next round, the author answering with no next round, and a restart, each run
 * on the real core. The expected answer is the rule's own: a round takes the
 * first press made on it and no other, until its author answers that press
 * without a next round and ends their turn; then it takes one more.
 */

const STEPS = 4;
const OPS = ["press", "stale", "turnEnd", "nextRound", "answer", "restart"] as const;
type Op = (typeof OPS)[number];

fakeCrewTimersEachTest();

function* orders(prefix: Op[] = []): Generator<Op[]> {
  if (prefix.length === STEPS) {
    yield prefix;
    return;
  }
  for (const op of OPS) yield* orders([...prefix, op]);
}

const ACTIONS = [
  { id: "send", label: "Send answers", default: true, sendsAnswers: true as const },
  { id: "stop", label: "Stop and write the spec" },
];

async function interview() {
  const sessions: FakeCrewmate[] = [fakeCrewmate()];
  const first = sessions[0] as FakeCrewmate;
  const h = setup(first);
  const { taskId } = await h.supervisor.intake.commission({
    title: "Specify sign-in",
    intent: intentOf("interview me about the sign-in feature"),
  });
  await tick();
  let round = 1;
  const show = (answering?: number) =>
    h.specs.at(-1)?.onCard?.({
      ...(answering === undefined
        ? {}
        : { reply: "I wrote the next round.", answersMessage: answering }),
      id: "interview",
      title: `Round ${round}`,
      body: `<p>Question of round ${round}</p><input name="q">`,
      actions: ACTIONS,
    });
  await show();
  await endTurn(first, taskId);
  const cardId = h.supervisor.cards.snapshot().find((card) => card.taskId === taskId)?.id;
  if (!cardId) throw new Error("the interview card did not go up");

  let supervisor = h.supervisor;
  let tasks = h.tasks;
  let live: FakeCrewmate | undefined = first;
  const open = async () => {
    live = fakeCrewmate();
    sessions.push(live);
    return live;
  };
  return {
    taskId,
    cardId,
    get supervisor() {
      return supervisor;
    },
    get tasks() {
      return tasks;
    },
    /** Every text any session of the crewmate was handed. */
    heard: () =>
      sessions.flatMap((session) => [
        ...session.promptCalls,
        ...(session.steer as unknown as { mock: { calls: string[][] } }).mock.calls.map(
          (call) => String(call[0]),
        ),
      ]),
    shown: () => supervisor.cards.shown(cardId),
    async turnEnd() {
      if (live) await endTurn(live, taskId);
    },
    /** The author's next round, which only a session of theirs can write. */
    async nextRound(): Promise<boolean> {
      if (!live) return false;
      round += 1;
      // A revision under the person's reply answers it, or the app refuses it.
      const asked = supervisor.cards
        .thread(cardId)
        .messages.findLast((message) => message.who === "captain");
      await show(asked?.id);
      await endTurn(live, taskId);
      return true;
    },
    /** The author answers the press in the thread, shows no new round and ends the turn. */
    async answer(): Promise<boolean> {
      if (!live) return false;
      const asked = supervisor.cards
        .thread(cardId)
        .messages.findLast((message) => message.who === "captain");
      if (!asked) return false;
      // An author answers only what reached them: the press starts their turn first.
      await tick();
      h.specs.at(-1)?.onReply?.({ cardId, text: "I need a moment.", answersMessage: asked.id });
      await endTurn(live, taskId);
      return true;
    },
    async restart() {
      supervisor.disposeAll();
      live = undefined;
      tasks = new TaskService({ db: h.db, strict: true });
      supervisor = reboot({ paths: h.paths, db: h.db, workspace: h.workspace }, open, {
        tasks,
        inbox: new InboxStore(h.db),
        specs: h.specs,
      });
      supervisor.setFirstmateHooks({ notifyOp: () => {}, retryConverse: () => {} });
      await tick();
    },
    async drain() {
      for (let pass = 0; pass < 3; pass += 1) {
        await tick();
        await supervisor.watch.sweepInbox(Date.now());
        if (live) await endTurn(live, taskId);
      }
    },
    dispose: () => supervisor.disposeAll(),
  };
}

async function run(order: Op[]) {
  const world = await interview();
  /** The offer of each round shown so far; the last is on screen. */
  const offers = [world.shown()?.offerId ?? ""];
  const taken = new Set<string>();
  const accepted: string[] = [];
  const refused: string[] = [];
  let presses = 0;

  const press = (offerId: string) => {
    presses += 1;
    const mark = `pick-${presses}-end`;
    const answers: CardAnswer[] = [{ name: "q", values: [mark], changed: true }];
    const stale = offerId !== offers.at(-1);
    const due = !stale && !taken.has(offerId);
    const act = () =>
      world.supervisor.cardActions.act(
        world.cardId,
        "send",
        "chrome",
        { answers },
        { id: `gesture-${presses}`, offerId },
      );
    if (stale) expect(act).toThrow();
    else expect(act()).toEqual({});
    if (due) {
      taken.add(offerId);
      accepted.push(mark);
    } else refused.push(mark);
  };

  for (const op of order) {
    if (op === "press") press(offers.at(-1) ?? "");
    else if (op === "stale") {
      const before = offers.at(-2);
      if (before !== undefined) press(before);
    } else if (op === "turnEnd") await world.turnEnd();
    else if (op === "restart") await world.restart();
    else if (op === "answer") {
      const current = offers.at(-1) ?? "";
      // Only a press still owed its round has anything to answer.
      if (taken.has(current) && (await world.answer())) taken.delete(current);
    } else await world.nextRound();
    const card = world.shown();
    expect(card?.status).toBe("ready");
    // A round reaches the screen when its author's turn ends, or at a restart.
    const offer = card?.offerId ?? "";
    if (offer !== offers.at(-1)) offers.push(offer);
  }

  await world.drain();
  const heard = world.heard();
  const count = (mark: string) => heard.filter((text) => text.includes(mark)).length;
  expect(accepted.map(count)).toEqual(accepted.map(() => 1));
  expect(refused.map(count)).toEqual(refused.map(() => 0));
  const sentLines = world.supervisor.cards
    .thread(world.cardId)
    .messages.filter((message) => message.who === "captain");
  expect(sentLines).toHaveLength(accepted.length);
  expect(world.shown()?.status).toBe("ready");
  const kinds = world.tasks.timeline(world.taskId).map((event) => event.kind);
  expect(kinds).not.toContain("card_resolved");
  world.dispose();
}

describe("a Send answers press", () => {
  it(`keeps the card and delivers each round's answers once, in every order of ${STEPS} steps`, async () => {
    for (const order of orders()) {
      try {
        await run(order);
      } catch (caught) {
        throw new Error(`order ${order.join(" > ")}: ${(caught as Error).message}`);
      }
    }
  }, 300_000);
});
