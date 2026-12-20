/**
 * The rule behind a parent's goal check, checked across generated
 * sequences (docs/task-graph.md, "The close rules"): the host closes a
 * never-started parent only after a goal check was served since its newest
 * part closed - by a wake, or by the note a close's answer carried - and
 * the first mate's turn on it ended, with no lane row about the parent
 * still unhandled and no part closed in the turn still running. A note
 * counts as served only once the turn that read it ended whole, so a quit
 * in between leaves the boot sweep to send the wake. A fixed seed makes
 * each generated sequence replay.
 *
 * It is a property test, not a spec check: the project has no spec language,
 * and the rule is an order of events over the real task service and lane,
 * which the generated sequences (quits included) drive directly.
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
  | "turn-end"
  | "quit";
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
  "quit",
];

describe("the rule: a never-started parent closes only after its goal check was served and the turn on it ended", () => {
  it("holds across 400 generated sequences of filings, closes, notes, turns and sweeps", () => {
    const h = setup(fakeCrewmate());
    const { supervisor, tasks, inbox, opWakes } = h;
    const next = seededRandom(20261219);
    let closedByHost = 0;

    for (let run = 0; run < 400; run++) {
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
      let pendingNote = -1;
      let turnBeganStep = -1;
      let handed: number[] = [];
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
          if (turnRunning && id && supervisor.intake.parentCloseNote(id) !== "") pendingNote = step;
        } else if (op === "turn-begin") {
          if (turnRunning) continue;
          supervisor.intake.firstmateTurnBegan();
          turnRunning = true;
          turnBeganStep = step;
          handed = inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id);
          closedInTurn = new Set();
        } else if (op === "turn-end") {
          if (!turnRunning) continue;
          turnRunning = false;
          // The turn was handed the rows on the lane when it began, not a wake queued since.
          inbox.ack(handed);
          if (pendingNote > lastPartClose) {
            served();
            endedSinceServed = true;
          } else if (lastServed > lastPartClose && lastServed <= turnBeganStep) {
            endedSinceServed = true;
          }
          pendingNote = -1;
          sweepOnce(() => supervisor.intake.firstmateTurnEnded());
        } else if (op === "quit") {
          if (!turnRunning) continue;
          turnRunning = false;
          pendingNote = -1;
          supervisor.intake.firstmateTurnEnded(false);
          sweepOnce(() => supervisor.intake.completeContainers());
        } else {
          sweepOnce(() => supervisor.intake.completeContainers());
        }
      }
      // Liveness: once the running turn ends whole and a turn is spent on each
      // queued check, a parent with every part closed is closed.
      if (tasks.get(parent.id)?.status === "open") {
        if (turnRunning) {
          turnRunning = false;
          inbox.ack(handed);
          if (pendingNote > lastPartClose) {
            served();
            endedSinceServed = true;
          } else if (lastServed > lastPartClose && lastServed <= turnBeganStep) {
            endedSinceServed = true;
          }
          pendingNote = -1;
          sweepOnce(() => supervisor.intake.firstmateTurnEnded());
        }
        for (let turns = 0; turns < 3 && tasks.get(parent.id)?.status === "open"; turns++) {
          supervisor.intake.firstmateTurnBegan();
          inbox.ack(inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
          endedSinceServed = lastServed > lastPartClose;
          sweepOnce(() => supervisor.intake.firstmateTurnEnded());
        }
        const allClosed =
          partIds.length > 0 && partIds.every((id) => tasks.get(id)?.status !== "open");
        if (allClosed) {
          expect(tasks.get(parent.id)?.status, `run ${run}: left open after its check`).not.toBe(
            "open",
          );
        }
      }
      if (tasks.get(parent.id)?.status === "open") {
        supervisor.intake.firstmateTurnBegan();
        supervisor.intake.firstmateTurnEnded(false);
      }
      inbox.ack(inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
    }
    expect(closedByHost).toBeGreaterThan(40);
  });
});
