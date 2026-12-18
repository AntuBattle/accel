import { describe, expect, it } from "vitest";
import { type LiveFacts, liveAgents } from "./agents";

// Which agents the mirror shows (the captain's brief: "all the agents that
// are running inside Axel and the crewmates"): the first mate, and each
// crewmate with a live session on this computer.

const task = (over: Partial<LiveFacts["tasks"][number]>): LiveFacts["tasks"][number] => ({
  id: "t1",
  key: "INA-4",
  title: "Plan a terminal card",
  status: "active",
  activity: "running",
  startedAt: 1_700_000_000_000,
  waitingCardId: null,
  ...over,
});

describe("liveAgents", () => {
  it("always shows the first mate, idle when nothing runs", () => {
    expect(liveAgents({ tasks: [], cards: [], firstMateBusy: false })).toEqual([
      { name: "first mate", title: "", taskId: null, state: "idle" },
    ]);
  });

  it("adds each started task here, working while its crewmate runs", () => {
    const rows = liveAgents({ tasks: [task({})], cards: [], firstMateBusy: true });
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ["first mate", "working"],
      ["INA-4", "working"],
    ]);
  });

  it("leaves out a task that is closed, never started or placed on another computer", () => {
    const rows = liveAgents({
      tasks: [
        task({ id: "a", key: "INA-1", status: "done" }),
        task({ id: "b", key: "INA-2", startedAt: null }),
        task({ id: "c", key: "INA-3", place: "other-mac" as never }),
      ],
      cards: [],
      firstMateBusy: false,
    });
    expect(rows.map((row) => row.name)).toEqual(["first mate"]);
  });

  it("marks a task blocked with its waiting card's title", () => {
    const rows = liveAgents({
      tasks: [task({ activity: "idle", waitingCardId: "c1" })],
      cards: [{ id: "c1", title: "Plan ready", taskId: "t1", author: "crewmate", actions: [] }],
      firstMateBusy: false,
    });
    expect(rows[1]).toMatchObject({ name: "INA-4", state: "blocked", message: "Plan ready" });
  });
});
