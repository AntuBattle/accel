/**
 * The rule behind a parent's goal check, checked across generated
 * sequences (docs/task-graph.md, "The close rules"): the host closes a
 * never-started parent only after a goal check was served since its newest
 * part closed - by a wake, or by the note a close's answer carried - and
 * the first mate's turn on it ended, with no lane row about the parent
 * still unhandled and no part closed in the turn still running. A fixed
 * seed makes each generated sequence replay.
 */

import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { pickFrom, seededRandom } from "../../../tests/helpers/seededRandom";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";

fakeCrewTimersEachTest();

type Op =
  | "file"
  | "close-done"
  | "close-dropped"
  | "read-note"
  | "sweep"
  | "turn-begin"
  | "turn-end";
const OPS: readonly Op[] = [
  "file",
  "close-done",
  "close-done",
  "close-dropped",
  "close-dropped",
  "read-note",
  "sweep",
  "sweep",
  "sweep",
  "turn-begin",
  "turn-end",
  "turn-end",
];

describe("the rule: a never-started parent closes only after its goal check was served and the turn on it ended", () => {
  it("holds across 150 generated sequences of filings, closes, notes, turns and sweeps", () => {
    const h = setup(fakeCrewmate());
    const { supervisor, tasks, inbox, opWakes } = h;
    const next = seededRandom(20261219);
    let closedByHost = 0;

    for (let run = 0; run < 150; run++) {
      const parent = supervisor.intake.plan({
        title: `Parent ${run}`,
        intent: intentOf(`goal ${run}`),
      });
      const partIds: string[] = [];
      let step = 0;
      let lastPartClose = -1;
      let lastServed = -1;
      let turnRunning = false;
      let closedInTurn = new Set<string>();
      let endedSinceServed = false;
      const served = () => {
        lastServed = step;
        endedSinceServed = false;
      };
      // One read of the parent after any op that may have closed it.
      const observe = (before: string | undefined) => {
        const after = tasks.get(parent.id)?.status;
        if (before !== "open" || after === "open") return;
        closedByHost++;
        expect(lastServed, `run ${run} step ${step}: closed before a check`).toBeGreaterThan(
          lastPartClose,
        );
        expect(endedSinceServed, `run ${run} step ${step}: closed before the turn ended`).toBe(
          true,
        );
        expect(inbox.holdsUnhandled(FIRSTMATE_RECIPIENT, parent.id)).toBe(false);
        expect(turnRunning && partIds.some((id) => closedInTurn.has(id))).toBe(false);
      };
      /** A sweep: a goal-check wake it queues waits on the first mate's lane. */
      const sweepOnce = (sweep: () => void) => {
        const before = tasks.get(parent.id)?.status;
        const seen = opWakes.length;
        sweep();
        for (const entry of opWakes.slice(seen)) {
          if (entry.ref !== parent.id || entry.wake.facts.kind !== "parent-goal-check") continue;
          served();
          inbox.enqueueWake(FIRSTMATE_RECIPIENT, entry.wake, "agent", parent.id);
        }
        observe(before);
      };

      for (; step < 40 && tasks.get(parent.id)?.status === "open"; step++) {
        const op = pickFrom(next, OPS);
        if (op === "file") {
          partIds.push(
            supervisor.intake.plan({
              title: `Part ${partIds.length} of ${run}`,
              intent: intentOf("a part"),
              parent: parent.key,
            }).id,
          );
        } else if (op === "close-done" || op === "close-dropped") {
          const id = pickFrom(
            next,
            partIds.filter((part) => tasks.get(part)?.status === "open"),
          );
          if (!id) continue;
          tasks.close(id, {
            status: op === "close-done" ? "done" : "dropped",
            reason: op === "close-done" ? "merged" : "cancelled",
            actor: "host",
          });
          lastPartClose = step;
          if (turnRunning) closedInTurn.add(id);
        } else if (op === "read-note") {
          // A close's answer comes within the turn that made the close.
          const id = pickFrom(next, [...closedInTurn]);
          if (turnRunning && id && supervisor.intake.parentCloseNote(id) !== "") served();
        } else if (op === "turn-begin") {
          if (turnRunning) continue;
          supervisor.intake.firstmateTurnBegan();
          turnRunning = true;
          closedInTurn = new Set();
        } else if (op === "turn-end") {
          if (!turnRunning) continue;
          turnRunning = false;
          inbox.ack(inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
          endedSinceServed = true;
          sweepOnce(() => supervisor.intake.firstmateTurnEnded());
        } else {
          sweepOnce(() => supervisor.intake.completeContainers());
        }
      }
      if (turnRunning) supervisor.intake.firstmateTurnEnded(false);
      inbox.ack(inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
    }
    expect(closedByHost).toBeGreaterThan(40);
  });
});
