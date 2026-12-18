import { describe, expect, it } from "vitest";
import { countedAs, type NowGroupInput, nowGroupOf } from "./nowPanel";
import type { ProjectView, TaskView } from "./tasks";
import { stepWaitsOnWork, taskStatusOf } from "./taskPresentation";
import { presentProjects } from "./taskWaiting";

// INA-16's plan, part blocked-step-state, the rule the captain asked for:
// "No open task whose step is blocked is listed or counted as waiting on you,
// and every ready or put-off step still is." Checked over nowGroupOf's whole
// finite input table, with countedAs and presentProjects agreeing on the same
// rows (projectViews, which builds the same count from records, is read from
// real records in src/core/tasks/blockedStep.test.ts).

const STATES = [
  undefined,
  "blocked",
  "ready",
  "deferred",
  "confirmed",
  "checked",
  "cancelled",
] as const;
const STATUSES = ["open", "active", "done", "dropped"] as const;
const flag = [false, true] as const;

type Row = TaskView & NowGroupInput;

function* inputs(): Generator<Row> {
  for (const status of STATUSES)
    for (const state of STATES)
      for (const kind of ["work", "operation"] as const)
        for (const card of flag)
          for (const note of flag)
            for (const minimized of flag)
              for (const starting of flag)
                for (const backlog of flag)
                  for (const handed of flag)
                    for (const onRequest of flag) {
                      yield {
                        id: "t",
                        projectId: "p",
                        status,
                        kind,
                        activity: null,
                        startPolicy: onRequest ? "on-request" : "when-ready",
                        waitingCardId: card ? "card" : null,
                        ...(note ? { answerNoteId: "note" } : {}),
                        ...(minimized ? { minimizedCardId: "min" } : {}),
                        ...(starting ? { startAttempt: { phase: "preparing" } } : {}),
                        ...(backlog ? { backlogSince: 1 } : {}),
                        ...(handed ? { firstmate: "handed" } : {}),
                        ...(state ? { requiredAction: { cardId: "c", state, result: "" } } : {}),
                      } as unknown as Row;
                    }
}

const project = { id: "p", counts: { waitingOnYou: 0 } } as unknown as ProjectView;
const projectCount = (row: Row) => presentProjects([project], [row])[0]?.counts.waitingOnYou;

describe("a blocked step is not waiting on you", () => {
  it("lists in its own group, outside both counts, over every input", () => {
    let blocked = 0;
    let waiting = 0;
    for (const row of inputs()) {
      const live = row.status === "open" || row.status === "active";
      const cardOrNote = Boolean(row.answerNoteId || row.minimizedCardId);
      const stepOnCaptain =
        live && row.requiredAction !== undefined && row.requiredAction.state !== "blocked";
      const blockedStep =
        row.status === "open" &&
        row.requiredAction?.state === "blocked" &&
        !row.waitingCardId &&
        !cardOrNote;
      const waitsOnYou = cardOrNote || (live && (stepOnCaptain || Boolean(row.waitingCardId)));
      const where = JSON.stringify(row);
      if (blockedStep) {
        blocked += 1;
        expect(nowGroupOf(row), where).toBe("waitingOnWork");
        expect(countedAs(row), where).not.toBe("waiting");
        expect(projectCount(row), where).toBe(0);
        expect(taskStatusOf(row as never).mark, where).toBe("queued");
      } else {
        expect(nowGroupOf(row), where).not.toBe("waitingOnWork");
      }
      if (waitsOnYou) {
        waiting += 1;
        expect(nowGroupOf(row), where).toBe("waiting");
        expect(countedAs(row), where).toBe("waiting");
        if (live) expect(projectCount(row), where).toBe(1);
      }
    }
    // The table reaches both sides of the rule, so neither can pass by being empty.
    expect(blocked).toBeGreaterThan(0);
    expect(waiting).toBeGreaterThan(0);
  });

  it("agrees with the one predicate the surfaces share", () => {
    for (const row of inputs()) {
      expect(stepWaitsOnWork(row), JSON.stringify(row)).toBe(
        row.status === "open" &&
          row.requiredAction?.state === "blocked" &&
          !row.waitingCardId &&
          !row.answerNoteId &&
          !row.minimizedCardId,
      );
    }
  });
});
