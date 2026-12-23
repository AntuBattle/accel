import { RESOURCE_MAX_AGE_MS, type ResourceMemory } from "@shared/resources";
import { describe, expect, it } from "vitest";
import {
  type CrewProcesses,
  computerIsShort,
  LimitRules,
  type LimitReading,
  type StopHold,
  stopUnits,
  unitKey,
  unitNamed,
} from "./loadStop";
import type { ProcessReading } from "./processResources";

// The captain: "a warning and not an automatic kill ... what is taking up memory".
// INF-79's approved plan, part 1, sets the two limits and what a stop may reach.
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
): LimitReading => ({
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

  it("is warned about on the second reading past its ask plus 3 GiB, not the first", () => {
    const rules = new LimitRules();
    const at = (bytes: number) => [...APP, row(401, 400, 401, bytes)];
    expect(rules.read(reading(0, at(over)))).toBeUndefined();
    expect(rules.read(reading(2000, at(over)))).toBeUndefined();
    expect(rules.read(reading(4000, at(over + 1)))).toBeUndefined();
    expect(rules.read(reading(6000, at(over + 1)))).toMatchObject({
      short: false,
      units: [{ hold: "run", over: true, usedBytes: over + 1, grownBytes: 1, grownMs: 6000 }],
    });
  });

  it("counts what the run started in groups of its own, as a browser test does", () => {
    const rules = new LimitRules();
    const rows = [...APP, row(401, 400, 401, GIB), row(402, 401, 402, 3 * GIB)];
    rules.read(reading(0, rows));
    expect(rules.read(reading(2000, rows))).toMatchObject({
      units: [{ hold: "run", over: true, usedBytes: 4 * GIB }],
    });
  });

  it("is not warned about when a reading between is missing or old", () => {
    const rows = [...APP, row(401, 400, 401, 8 * GIB)];
    const missing = new LimitRules();
    missing.read(reading(0, rows));
    missing.forget();
    expect(missing.read(reading(2000, rows))).toBeUndefined();
    const old = new LimitRules();
    old.read(reading(0, rows));
    expect(old.read(reading(RESOURCE_MAX_AGE_MS + 1, rows))).toBeUndefined();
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

  it("names the crew's runs, one over its ask first and then the largest, never an outside program", () => {
    const rows = [
      ...APP,
      row(401, 400, 401, 5 * GIB),
      row(402, 400, 402, 6 * GIB),
      // The captain's own program, far the largest.
      row(500, 1, 500, 20 * GIB),
    ];
    const holds = [
      { ...hold, memoryBytes: GIB },
      { ...hold, id: "second", group: 402, started: "born-402", memoryBytes: 8 * GIB },
    ];
    const rules = new LimitRules();
    expect(rules.read(reading(0, rows, holds, 1))).toBeUndefined();
    const crossing = rules.read(reading(2000, rows, holds, 1));
    expect(crossing?.short).toBe(true);
    expect(crossing?.units.map((unit) => [unit.hold, unit.over])).toEqual([
      ["run", true],
      ["second", false],
    ]);
  });

  it("names a command that never joined the line so that only that program answers to it", () => {
    const rows = [...APP, row(403, 400, 403, 5 * GIB)];
    const rules = new LimitRules();
    rules.read(reading(0, rows, [], 1));
    const [unit] = rules.read(reading(2000, rows, [], 1))?.units ?? [];
    expect(unit).toMatchObject({ askedBytes: 0, over: false });
    const key = unitKey(unit as NonNullable<typeof unit>);
    expect(unitNamed(stopUnits(rows, [], crew), key)).toBeDefined();
    // The shell and the command ended and their numbers were taken again.
    const reborn = rows.map((each) =>
      each.pid >= 400 ? { ...each, started: "born-later" } : each,
    );
    expect(unitNamed(stopUnits(reborn, [], crew), key)).toBeUndefined();
  });
});

// The plan: a program's identity is checked by its start time.
describe("a saved run whose group number another program may hold", () => {
  const huge = 8 * GIB;
  const warns = (rules: LimitRules, at: number, rows: ProcessReading[], held: StopHold) =>
    rules.read(reading(at, rows, [held]));

  it("is not warned about when neither its leader nor a followed process is in the group", () => {
    // After a restart: a leaderless group of the captain's, and another whose leader took the number.
    for (const rows of [
      [...APP, row(450, 1, 401, huge)],
      [...APP, { ...row(401, 1, 401, huge), started: "born-later" }],
    ]) {
      const rules = new LimitRules();
      expect(warns(rules, 0, rows, hold)).toBeUndefined();
      expect(warns(rules, 2000, rows, hold)).toBeUndefined();
    }
  });

  it("is still the run once its leader ended while a process followed from it stays", () => {
    const rules = new LimitRules();
    const rows = [...APP, row(450, 1, 401, huge)];
    const held = { ...hold, followed: new Set(["450:born-450"]) };
    warns(rules, 0, rows, held);
    expect(warns(rules, 2000, rows, held)).toMatchObject({ units: [{ hold: "run", over: true }] });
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
