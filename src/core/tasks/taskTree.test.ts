import { describe, expect, it } from "vitest";
import { taskProtocolFixture } from "../../../tests/helpers/taskProtocol";
import { seedTask } from "./seedTask";

// The captain's ask (INA-29): the record's parts show the whole tree, with
// the captain's choices on the cards of tasks in it.
describe("a record's parts tree", () => {
  it("lists every descendant after its parent, with how each stands and closed", () => {
    const f = taskProtocolFixture();
    const later = { status: "queued", startPolicy: "on-request" } as const;
    seedTask(f.tasks, { id: "top", title: "Ship the export", ...later });
    seedTask(f.tasks, { id: "plan", title: "Plan the export", parentId: "top", ...later });
    seedTask(f.tasks, { id: "build", title: "Build the export", parentId: "plan", ...later });
    seedTask(f.tasks, { id: "docs", title: "Write its page", parentId: "top", ...later });
    seedTask(f.tasks, { id: "old", title: "Try the old way", parentId: "top", ...later });
    f.tasks.close("old", { status: "dropped", reason: "superseded", actor: "host" });
    f.tasks.close("plan", { status: "done", reason: "answered", actor: "host" });

    const tree = f.protocol.detail("top").tree;
    expect(tree?.nodes.map((node) => [node.id, node.parentId])).toEqual([
      ["plan", "top"],
      ["build", "plan"],
      ["docs", "top"],
      ["old", "top"],
    ]);
    expect(tree?.nodes.find((node) => node.id === "plan")).toMatchObject({
      status: "done",
      closedReason: "answered",
      group: "landed",
      word: "Answered",
      parts: 1,
    });
    expect(tree?.nodes.find((node) => node.id === "build")).toMatchObject({
      status: "open",
      group: "backlog",
      mark: "backlog",
    });
    expect(tree?.nodes.find((node) => node.id === "old")).toMatchObject({
      status: "dropped",
      closedReason: "superseded",
      group: null,
    });
    f.protocol.dispose();
    f.db.close();
  });

  it("carries the captain's chosen button and answer labels from tasks in the tree", () => {
    const f = taskProtocolFixture();
    const later = { status: "queued", startPolicy: "on-request" } as const;
    seedTask(f.tasks, { id: "top", title: "Ship the export", ...later });
    seedTask(f.tasks, { id: "plan", title: "Plan the export", parentId: "top", ...later });
    f.cards.push({
      id: "card-1",
      taskId: "plan",
      author: "crewmate",
      priority: 1,
      title: "Which format?",
      meta: "",
      body: "",
      actions: [
        { id: "csv", label: "Use CSV", default: true },
        { id: "json", label: "Use JSON" },
      ],
      status: "ready",
      createdAt: f.clock(),
    });
    f.tasks.capture.recordCardResolved("plan", {
      cardId: "card-1",
      title: "Which format?",
      action: "json",
      answers: [{ name: "scope", values: ["all"], labels: ["Every project"], changed: true }],
    });
    // A dismissal names no button and no answer, so it is no choice.
    f.tasks.capture.recordCardResolved("plan", {
      cardId: "card-2",
      title: "Skipped",
      action: "dismissed",
    });

    expect(f.protocol.detail("top").tree?.choices).toEqual([
      {
        taskId: "plan",
        cardId: "card-1",
        cardTitle: "Which format?",
        chosen: "Use JSON",
        answers: [{ question: "scope", labels: ["Every project"] }],
        at: expect.any(Number),
      },
    ]);
    f.protocol.dispose();
    f.db.close();
  });

  it("sends no tree for a task with no parts", () => {
    const f = taskProtocolFixture();
    seedTask(f.tasks, { id: "solo", title: "Alone", status: "queued" });
    expect(f.protocol.detail("solo").tree).toBeUndefined();
    f.protocol.dispose();
    f.db.close();
  });
});
