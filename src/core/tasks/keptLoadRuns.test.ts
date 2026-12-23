import { describe, expect, it } from "vitest";
import { openInMemoryDatabase } from "../storage/db";
import { keptLoadRunInEvent } from "./keptLoadRuns";
import { seedTask } from "./seedTask";
import { TaskService } from "./taskService";

// The approved plan for stopping a run: "The task's Timeline shows a new ending,
// Stopped, and Activity gets one line. No card is raised."
const GIB = 1024 ** 3;
const run = (n: number, extra: object) => ({
  taskId: "soundings",
  run: {
    id: `5d2c1b0a-9e8f-4a7b-8c6d-5e4f3a2b1c0${n}`,
    computer: null,
    how: "stopped" as const,
    readings: 2,
    ended: 1_000 * n,
    ...extra,
  },
});

describe("a stopped run kept on its task", () => {
  it("is one Activity line, in its own words, however often it is answered", () => {
    const tasks = new TaskService({ db: openInMemoryDatabase(), strict: true });
    seedTask(tasks, {
      id: "soundings",
      title: "Take the soundings",
      intent: { goal: "Take the soundings.", userWords: "Take the soundings for me." },
      status: "idle",
    });
    const demand = { cpu: 1, memoryBytes: 2 * GIB };
    const runs = [
      run(1, { demand, stopped: { why: "over-ask", usedBytes: 6 * GIB } }),
      run(2, { demand, stopped: { why: "memory-short", usedBytes: 4 * GIB } }),
      // A command that never joined the line declared nothing.
      run(3, { stopped: { why: "memory-short", usedBytes: GIB } }),
    ];
    tasks.keepLoadRuns(runs);
    tasks.keepLoadRuns(runs);
    const kept = tasks.timeline("soundings").filter((event) => keptLoadRunInEvent(event));
    expect(kept.map((event) => [event.feed, event.text])).toEqual([
      [true, "You stopped a heavy run that used 6.0 GB and asked for 2.0 GB"],
      [
        true,
        "You stopped a heavy run that used 4.0 GB of the 2.0 GB it asked for, with memory short",
      ],
      [true, "You stopped a crew command that used 1.0 GB"],
    ]);
  });
});
