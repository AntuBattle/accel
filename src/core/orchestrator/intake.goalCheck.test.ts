/**
 * A parent that never started closes only after the first mate was served
 * its goal check since its newest part closed and its turn on it ended
 * (docs/task-graph.md, "The close rules"; captain's INA-29 ask: "when is a
 * parent task closed as of now?"). Each case drives a real CrewSupervisor
 * through the crew harness and reads the wakes it queued and the record.
 */

import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
} from "../../../tests/helpers/crewHarness";
import { FIRSTMATE_RECIPIENT } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";

fakeCrewTimersEachTest();

function parentWithParts() {
  const h = setup(fakeCrewmate());
  const planOf = (title: string, parent?: string, goal = title) =>
    h.supervisor.intake.plan({
      title,
      intent: intentOf(goal),
      ...(parent ? { parent } : {}),
    });
  const checks = () => h.opWakes.filter((entry) => entry.wake.facts.kind === "parent-goal-check");
  return { ...h, planOf, checks };
}

describe("a parent's goal check", () => {
  it("is served once the last part closed, and the parent closes on the sweep after it", () => {
    const { supervisor, tasks, planOf, checks } = parentWithParts();
    const parent = planOf("Declutter the settings page", undefined, "declutter the settings page");
    const part = planOf("Plan the layout", parent.key);
    tasks.close(part.id, { status: "done", reason: "answered", actor: "captain" });

    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("open");
    expect(checks()).toHaveLength(1);
    expect(checks()[0]?.ref).toBe(parent.id);
    expect(checks()[0]?.line).toContain(`${parent.key} "Declutter the settings page"`);
    expect(checks()[0]?.line).toContain(`${part.key} "Plan the layout" (done/answered)`);
    expect(checks()[0]?.line).toContain('Its goal: "declutter the settings page".');

    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)).toMatchObject({ status: "done", closedReason: "finished" });
    expect(checks()).toHaveLength(1);
  });

  it("holds the parent while its lane row is unhandled", () => {
    const { supervisor, tasks, inbox, planOf } = parentWithParts();
    const parent = planOf("Declutter the settings page");
    tasks.close(planOf("Plan it", parent.key).id, {
      status: "done",
      reason: "answered",
      actor: "captain",
    });
    supervisor.intake.completeContainers();
    inbox.enqueueWake(
      FIRSTMATE_RECIPIENT,
      {
        facts: {
          kind: "dead-gate",
          task: { id: parent.id, key: "X-1", title: "x" },
          blocker: { id: "b", key: "X-2", title: "y" },
          edgeGeneration: "1",
          closed: "dropped",
        },
      },
      "agent",
      parent.id,
    );
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("open");
    inbox.ack(inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => row.id));
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("done");
  });

  it("is not sent again when the close's own answer carried the note", () => {
    const { supervisor, tasks, planOf, checks } = parentWithParts();
    const parent = planOf("Rebuild the home page");
    const part = planOf("Record the hero shot", parent.key);
    supervisor.intake.firstmateTurnBegan();
    supervisor.intake.dropTask(part.id, { reason: "not wanted" });
    expect(supervisor.intake.parentCloseNote(part.id)).toContain("on-request part");
    supervisor.intake.completeContainers();
    supervisor.intake.firstmateTurnEnded();
    expect(checks()).toHaveLength(0);
    expect(tasks.get(parent.id)?.status).toBe("dropped");
  });

  it("is sent after a quit between the close's answer and the end of its turn", () => {
    const { supervisor, tasks, planOf, checks } = parentWithParts();
    const parent = planOf("Rebuild the home page");
    const part = planOf("Record the hero shot", parent.key);
    supervisor.intake.firstmateTurnBegan();
    supervisor.intake.dropTask(part.id, { reason: "not wanted" });
    supervisor.intake.parentCloseNote(part.id);
    supervisor.intake.firstmateTurnEnded(false);
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("open");
    expect(checks()).toHaveLength(1);
  });

  it("is served again for a part filed after the check and closed later", () => {
    const { supervisor, tasks, planOf, checks } = parentWithParts();
    const parent = planOf("Rebuild the home page");
    tasks.close(planOf("Plan it", parent.key).id, {
      status: "done",
      reason: "answered",
      actor: "captain",
    });
    supervisor.intake.completeContainers();
    const late = planOf("Build it", parent.key);
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("open");
    tasks.close(late.id, { status: "done", reason: "merged", actor: "host" });
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("open");
    expect(checks()).toHaveLength(2);
    supervisor.intake.completeContainers();
    expect(tasks.get(parent.id)?.status).toBe("done");
  });

  it("names a parent that records no goal", () => {
    const { supervisor, tasks, planOf, checks } = parentWithParts();
    const parent = seedTask(tasks, {
      id: "tidyfeed",
      title: "Tidy the feed",
      status: "queued",
      startPolicy: "on-request",
    });
    tasks.close(planOf("Plan it", parent.key).id, {
      status: "done",
      reason: "answered",
      actor: "captain",
    });
    supervisor.intake.completeContainers();
    expect(checks()[0]?.line).toContain("It records no goal.");
  });
});
