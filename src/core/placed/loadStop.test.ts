import { RESOURCE_MAX_AGE_MS, type ResourceMemory } from "@shared/resources";
import { describe, expect, it } from "vitest";
import {
  type CrewProcesses,
  computerIsShort,
  type StopHold,
  type StopReading,
  StopRules,
  stopUnits,
} from "./loadStop";
import type { ProcessReading } from "./processResources";

// The captain: a gate that "looks for resources and kills whatever is ov[er]".
// INF-79's approved plan, part 1, sets the two limits and what is never stopped.
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
// The computer the crash was on: 31 GiB installed, so 1.55 GiB is the floor.
const memory = (availableGib: number): ResourceMemory => ({
  totalBytes: 31 * GIB,
  freeBytes: availableGib * GIB,
  availableBytes: availableGib * GIB,
});
function row(pid: number, parent: number, group: number, bytes = MIB): ProcessReading {
  return { pid, parent, group, started: `born-${pid}`, bornMs: pid, residentBytes: bytes };
}
// Accel (100) started by the captain's shell (50), a task's shell (400), and the captain's own program (500).
const APP = [row(50, 1, 50), row(100, 50, 50), row(400, 100, 400)];
const crew: CrewProcesses = {
  roots: new Map([[400, "task-a"]]),
  protected: new Set(),
  self: 100,
};
const hold: StopHold = {
  id: "run",
  taskId: "task-a",
  memoryBytes: 200 * MIB,
  group: 401,
  started: "born-401",
  running: true,
  admitted: 401,
};
const reading = (
  at: number,
  rows: ProcessReading[],
  holds: StopHold[] = [hold],
  available = 20,
): StopReading => ({
  at,
  memory: memory(available),
  rows,
  holds,
  crew,
  leaving: new Set(),
  stopping: new Set(),
});

describe("a run over what it asked for", () => {
  const over = 200 * MIB + 3 * GIB;

  it("is stopped on the second reading past its ask plus 3 GiB, not the first", () => {
    const rules = new StopRules();
    const at = (bytes: number) => [...APP, row(401, 400, 401, bytes)];
    expect(rules.read(reading(0, at(over)))).toEqual([]);
    expect(rules.read(reading(2000, at(over)))).toEqual([]);
    expect(rules.read(reading(4000, at(over + 1)))).toEqual([]);
    expect(rules.read(reading(6000, at(over + 1)))).toMatchObject([
      { why: "over-ask", unit: { hold: "run", usedBytes: over + 1 } },
    ]);
  });

  it("counts what the run started in groups of its own, as a browser test does", () => {
    const rules = new StopRules();
    const rows = [...APP, row(401, 400, 401, GIB), row(402, 401, 402, 3 * GIB)];
    rules.read(reading(0, rows));
    expect(rules.read(reading(2000, rows))).toMatchObject([
      { why: "over-ask", unit: { hold: "run", usedBytes: 4 * GIB } },
    ]);
  });

  it("is left alone when a reading between is missing or old", () => {
    const rows = [...APP, row(401, 400, 401, 8 * GIB)];
    const missing = new StopRules();
    missing.read(reading(0, rows));
    missing.forget();
    expect(missing.read(reading(2000, rows))).toEqual([]);
    const old = new StopRules();
    old.read(reading(0, rows));
    expect(old.read(reading(RESOURCE_MAX_AGE_MS + 1, rows))).toEqual([]);
    expect(old.read(reading(1, rows))).toEqual([]);
  });
});

describe("a computer short of memory", () => {
  it("reads short under 5 percent of installed memory, and at a Mac's critical pressure", () => {
    expect(computerIsShort(memory(1.6))).toBe(false);
    expect(computerIsShort(memory(1.5))).toBe(true);
    expect(computerIsShort({ ...memory(20), memoryPressure: "critical" })).toBe(true);
    // Below 20 GiB installed the floor is 1 GiB.
    const small = { totalBytes: 8 * GIB, freeBytes: GIB, availableBytes: GIB };
    expect(computerIsShort(small)).toBe(false);
    expect(computerIsShort({ ...small, availableBytes: GIB - 1 })).toBe(true);
    expect(computerIsShort({ totalBytes: 8 * GIB, freeBytes: 0 })).toBe(false);
  });

  // With 1 GiB available, exactly one crew run stops, and never a program outside every crew task.
  it("stops one crew run, then waits 10 seconds before another", () => {
    const rows = [
      ...APP,
      row(401, 400, 401, 2 * GIB),
      row(402, 400, 402, 3 * GIB),
      // The captain's own program, far the largest.
      row(500, 1, 500, 20 * GIB),
    ];
    const holds = [
      { ...hold, memoryBytes: GIB },
      { ...hold, id: "second", group: 402, started: "born-402", memoryBytes: GIB, admitted: 402 },
    ];
    const rules = new StopRules();
    const stopped = [];
    for (let at = 0; at <= 14_000; at += 2000)
      for (const { unit } of rules.read(reading(at, rows, holds, 1))) stopped.push([at, unit.hold]);
    expect(stopped).toEqual([
      [2000, "second"],
      [12_000, "second"],
    ]);
  });

  it("takes from the task furthest over its asks, else the newest run", () => {
    const rows = [
      ...APP,
      row(600, 100, 600),
      row(401, 400, 401, 4 * GIB),
      row(601, 600, 601, 3 * GIB),
    ];
    const both = {
      ...crew,
      roots: new Map([
        [400, "task-a"],
        [600, "task-b"],
      ]),
    };
    const holds = [
      { ...hold, memoryBytes: GIB },
      {
        ...hold,
        id: "b",
        taskId: "task-b",
        group: 601,
        started: "born-601",
        memoryBytes: 2 * GIB,
        admitted: 601,
      },
    ];
    const picked = (held: StopHold[]) => {
      const rules = new StopRules();
      rules.read({ ...reading(0, rows, held, 1), crew: both });
      return rules.read({ ...reading(2000, rows, held, 1), crew: both })[0]?.unit.hold;
    };
    // Task a is 3 GiB over and task b 1 GiB, though b's run is the newer.
    expect(picked(holds)).toBe("run");
    // Neither task over: the newest run goes.
    expect(picked(holds.map((run) => ({ ...run, memoryBytes: 8 * GIB })))).toBe("b");
  });

  it("counts a command that never joined the line as asking for nothing", () => {
    const rows = [...APP, row(401, 400, 401, 2 * GIB), row(403, 400, 403, 5 * GIB)];
    const rules = new StopRules();
    const holds = [{ ...hold, memoryBytes: 2 * GIB }];
    rules.read(reading(0, rows, holds, 1));
    const [decision] = rules.read(reading(2000, rows, holds, 1));
    expect(decision).toMatchObject({ why: "memory-short", unit: { askedBytes: 0 } });
    expect(decision?.unit.hold).toBeUndefined();
    // The command, with the task's shell that started it.
    expect(decision?.unit.groups.map((group) => group.group)).toEqual([400, 403]);
  });
});

// The plan: a program's identity is checked by its start time.
describe("a saved run whose group number another program may hold", () => {
  const huge = 8 * GIB;
  const stops = (rules: StopRules, at: number, rows: ProcessReading[], held: StopHold) =>
    rules.read(reading(at, rows, [held], 1));

  it("is not stopped when neither its leader nor a followed process is in the group", () => {
    // After a restart: a leaderless group of the captain's, and another whose leader took the number.
    for (const rows of [
      [...APP, row(450, 1, 401, huge)],
      [...APP, { ...row(401, 1, 401, huge), started: "born-later" }],
    ]) {
      const rules = new StopRules();
      expect(stops(rules, 0, rows, hold)).toEqual([]);
      expect(stops(rules, 2000, rows, hold)).toEqual([]);
    }
  });

  it("is stopped once its leader ended while a process followed from it stays", () => {
    const rules = new StopRules();
    const rows = [...APP, row(450, 1, 401, huge)];
    const held = { ...hold, followed: new Set(["450:born-450"]) };
    stops(rules, 0, rows, held);
    expect(stops(rules, 2000, rows, held)).toMatchObject([{ unit: { hold: "run" } }]);
  });
});

describe("what a signal may reach", () => {
  it("leaves the app, agent sessions, the first mate's and unowned programs out", () => {
    const rows = [
      ...APP,
      // A task's agent session, leading a group of its own, and the first mate's shell.
      row(200, 100, 200, 4 * GIB),
      row(300, 100, 300, 4 * GIB),
      // A detached program whose parents are gone, and the captain's.
      row(700, 1, 700, 4 * GIB),
      row(500, 1, 500, 4 * GIB),
    ];
    const units = stopUnits(rows, [], {
      roots: new Map([
        [200, "task-a"],
        [300, "firstmate"],
        [400, "task-a"],
      ]),
      protected: new Set([200]),
      self: 100,
    });
    expect(units).toEqual([]);
  });
});
