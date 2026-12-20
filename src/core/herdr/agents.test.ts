import { CARD_REPLY_MAX_CHARS } from "@shared/cardAnswers";
import { CONVERSE_TEXT_MAX_CHARS } from "@shared/cards";
import { describe, expect, it } from "vitest";
import type { CoreDispatch } from "../dispatcher";
import { type AgentRow, type LiveFacts, liveAgents, paneAgents } from "./agents";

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
      { name: "firstmate", label: "First mate", title: "", taskId: null, state: "idle" },
    ]);
  });

  it("adds each started task here, working while its crewmate runs", () => {
    const rows = liveAgents({ tasks: [task({})], cards: [], firstMateBusy: true });
    expect(rows.map((row) => [row.name, row.state])).toEqual([
      ["firstmate", "working"],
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
    expect(rows.map((row) => row.name)).toEqual(["firstmate"]);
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

describe("paneAgents", () => {
  const rows: AgentRow[] = [
    { name: "firstmate", label: "First mate", title: "", taskId: null, state: "idle" },
    { name: "INA-4", title: "Plan", taskId: "t1", state: "working" },
  ];
  const line = (id: string, text: string) => ({ id, kind: "said", text }) as never;

  it("holds a crewmate's line to the Crewmate tab's limit and the first mate's to the message box's", () => {
    const agents = paneAgents((async () => undefined) as unknown as CoreDispatch, () => rows);
    expect(agents.lineMax("INA-4")).toBe(CARD_REPLY_MAX_CHARS);
    expect(agents.lineMax("firstmate")).toBe(CONVERSE_TEXT_MAX_CHARS);
    expect(agents.lineMax("INA-9")).toBeNull();
  });

  it("asks the transcript again with the revision it holds and prints only what is new", async () => {
    const asked: unknown[] = [];
    const dispatch = (async (channel: string, args: unknown[]) => {
      asked.push([channel, ...args]);
      if (args[1] === undefined)
        return { taskId: "t1", earlier: 0, lines: [line("a", "first")], revision: "r1" };
      return { taskId: "t1", revision: "r1", unchanged: true };
    }) as unknown as CoreDispatch;
    const agents = paneAgents(dispatch, () => rows);
    expect((await agents.read("INA-4", true))?.text).toBe("● first");
    expect((await agents.read("INA-4", false))?.text).toBe("");
    expect(asked).toEqual([
      ["inf:tasks:crewmate", "t1", undefined],
      ["inf:tasks:crewmate", "t1", "r1"],
    ]);
  });

  it("gives its title as the pane's mirrored title", async () => {
    const dispatch = (async () => ({
      taskId: "t1",
      earlier: 0,
      lines: [],
      revision: "r1",
    })) as unknown as CoreDispatch;
    expect((await paneAgents(dispatch, () => rows).read("INA-4", true))?.title).toBe(
      "Accel · INA-4 · Plan",
    );
  });
});
