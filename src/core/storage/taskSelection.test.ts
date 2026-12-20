import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { selectClosedTasks, selectTasks } from "./taskSelection";

/** Task search finds a task by every word, in any order (task INA-29, word search). */
describe("task word search", () => {
  function fixture() {
    const db = freshDatabase();
    const tasks = new TaskService({ db, now: () => 1_000_000 });
    seedTask(tasks, { id: "a", title: "Herder terminal rows", status: "queued" });
    seedTask(tasks, {
      id: "b",
      title: "Pin the board",
      status: "queued",
      goal: "Keep the pinned key visible",
      intent: { goal: "Keep the pinned key visible", userWords: "please pin S01-800 for me" },
    });
    seedTask(tasks, { id: "c", title: "Unrelated", status: "queued" });
    tasks.turns.recordReport("c", { text: "Shipped S01-800 fix.", summary: "Fixed S01-800." });
    tasks.close("c", { status: "done", reason: "settled", actor: "host" });
    return { db, tasks };
  }

  it("finds a task for the same words in either order", () => {
    const { db } = fixture();
    const ids = (text: string) => selectTasks(db, { text, limit: 10, skip: 0 }).ids;
    expect(ids("terminal Herder")).toEqual(["a"]);
    expect(ids("Herder terminal")).toEqual(["a"]);
    expect(ids("terminal herdr")).toEqual([]);
  });

  it("reads the captain's words, the goal and the outcome as fields", () => {
    const { db } = fixture();
    const ids = (text: string) => selectTasks(db, { text, limit: 10, skip: 0 }).ids.sort();
    expect(ids("pin s01-800")).toEqual(["b"]);
    expect(ids("S01-800")).toEqual(["b", "c"]);
    expect(ids("shipped fix")).toEqual(["c"]);
  });

  it("searches earlier closed work by the same rule", () => {
    const { db } = fixture();
    const earlier = (text: string) =>
      selectClosedTasks(db, { text, recentFrom: Number.MAX_SAFE_INTEGER, limit: 10 }).ids;
    expect(earlier("fix S01-800")).toEqual(["c"]);
    expect(earlier("")).toEqual([]);
  });
});
