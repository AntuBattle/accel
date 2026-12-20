import { countedAs, nowGroupOf } from "@shared/nowPanel";
import type { RequiredAction } from "@shared/requiredActions";
import { taskDetailSchema } from "@shared/tasks";
import { taskStatusOf } from "@shared/taskPresentation";
import { describe, expect, it } from "vitest";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import { indexRank, indexStatus } from "../orchestrator/firstmateContext";
import { seedTask } from "./seedTask";
import { queryTasks } from "./taskQuery";

// INA-16's plan, part blocked-step-state: a step whose recorded state is
// blocked waits on work, not on the captain, so no surface lists or counts it
// as waiting on the captain until the host marks it ready.

const step = (id: string, prerequisites: string[] = []): RequiredAction => ({
  id,
  target: "this Mac",
  title: `Run ${id}`,
  consequence: "Until then nothing changes.",
  instructions: ["Do it."],
  criterion: "It is done.",
  prerequisites,
  completion: { kind: "manual", label: "Done" },
});

/** A plan's two steps from real producers: the second waits on an open task, as INA-12 waits on its prerequisites. */
function setup() {
  const f = taskProtocolFixture();
  seedTask(f.tasks, { id: "source", title: "Source", status: "completed" });
  seedTask(f.tasks, { id: "blocker", title: "Build the harbour", status: "queued" });
  f.tasks.delivery.declareRequiredActions(
    "source",
    {
      cardId: "card-source",
      offerId: "offer-source",
      actions: [step("first"), step("second", ["blocker"])],
    },
    true,
  );
  const rows = f.tasks.listOpen().filter((task) => task.delivery?.captainAction);
  const byAction = (id: string) => {
    const row = rows.find((task) =>
      task.delivery?.captainAction?.requirements.some((entry) => entry.action.id === id),
    );
    if (!row) throw new Error(`no step ${id}`);
    return row.id;
  };
  const view = (id: string) => {
    const found = f.protocol.board().tasks.find((task) => task.id === id);
    if (!found) throw new Error(`no row ${id}`);
    return found;
  };
  const first = byAction("first");
  // The host raises a step's card, and so marks it ready, once nothing holds it.
  f.tasks.delivery.presentCaptainAction(first);
  return { f, first, second: byAction("second"), view };
}

describe("a step blocked by its prerequisites", () => {
  it("lists in its own group with its wait, and counts nowhere as waiting on the captain", () => {
    const { f, first, second, view } = setup();
    try {
      const blocked = view(second);
      expect(blocked.requiredAction?.state).toBe("blocked");
      expect(nowGroupOf(blocked)).toBe("waitingOnWork");
      expect(countedAs(blocked)).toBeNull();
      expect(blocked.flags.needsYou).toBe(false);
      expect(blocked.queueWait?.line).toMatch(/^Waiting for .+ · /);
      expect(taskStatusOf(blocked)).toMatchObject({
        mark: "queued",
        reason: blocked.queueWait?.line,
      });
      const counts = f.protocol.projects().map((project) => project.counts.waitingOnYou);
      // Only the first step, which is ready, waits on the captain.
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
      expect(nowGroupOf(view(first))).toBe("waiting");
      expect(view(first).flags.needsYou).toBe(true);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("moves to Waiting on you once its prerequisite task is done and the host marks it ready", () => {
    const { f, second, view } = setup();
    try {
      f.tasks.close("blocker", { status: "done", reason: "finished", actor: "host" });
      // The host raises the step's card, and so marks it ready, once its waits clear.
      f.tasks.delivery.presentCaptainAction(second);
      const ready = view(second);
      expect(ready.requiredAction?.state).toBe("ready");
      expect(nowGroupOf(ready)).toBe("waiting");
      expect(countedAs(ready)).toBe("waiting");
      expect(ready.flags.needsYou).toBe(true);
      expect(f.protocol.projects().reduce((sum, p) => sum + p.counts.waitingOnYou, 0)).toBe(2);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("keeps a put-off step under Waiting on you", () => {
    const { f, first, view } = setup();
    try {
      f.tasks.delivery.deferCaptainAction(first, { state: "deferred" });
      expect(nowGroupOf(view(first))).toBe("waiting");
      expect(countedAs(view(first))).toBe("waiting");
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("reads as waiting on work to the first mate and the tasks reader, and ranks below a ready step", () => {
    const { f, first, second } = setup();
    try {
      const blocked = f.tasks.get(second);
      const ready = f.tasks.get(first);
      if (!blocked || !ready) throw new Error("no step record");
      expect(indexStatus(blocked)).toBe("waiting on its prerequisites");
      expect(indexRank(blocked)).toBe(2);
      expect(indexRank(ready)).toBe(0);
      const row = queryTasks(f.tasks, { ids: [second] }).rows[0];
      expect(row?.waiting).toMatch(/^Waiting for .+ · /);
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("waits only on its prerequisites, while a ready step keeps its own waits", () => {
    const { f, first, second, view } = setup();
    try {
      const kinds = (id: string) => (view(id).waits ?? []).map((wait) => wait.kind);
      expect(kinds(second)).toEqual(["dependency"]);
      expect(kinds(first)).toContain("decision");
    } finally {
      f.protocol.dispose();
      f.db.close();
    }
  });

  it("shows in its plan's parts tree as waitingOnWork, and the record still parses", () => {
    const { f, second } = setup();
    f.tasks.setParent(second, "source", "host");
    const detail = f.protocol.detail("source");
    expect(detail.tree?.nodes.find((node) => node.id === second)?.group).toBe("waitingOnWork");
    expect(() => taskDetailSchema.parse(detail)).not.toThrow();
    f.protocol.dispose();
    f.db.close();
  });
});
