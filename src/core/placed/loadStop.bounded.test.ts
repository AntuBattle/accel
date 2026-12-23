import { RESOURCE_MAX_AGE_MS, type ResourceMemory } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { type StopHold, StopRules, stopUnits } from "./loadStop";
import type { ProcessReading } from "./processResources";

// Bounded checks of the stop rules: every case up to the bound each test names.
const GIB = 1024 ** 3;
function row(pid: number, parent: number, group: number, bytes = GIB): ProcessReading {
  return { pid, parent, group, started: `born-${pid}`, bornMs: pid, residentBytes: bytes };
}
/** Every list of `length` values drawn from `choices`. */
function* lists<T>(choices: readonly T[], length: number): Generator<T[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of lists(choices, length - 1))
    for (const choice of choices) yield [...rest, choice];
}

describe("only a crew task's processes are ever signalled", () => {
  // The captain's launching shell (50), Accel (100), an agent session in Accel's
  // group (200), the first mate's shell (300), a task's shell (400), the
  // captain's program (500), a task's page server in a group of its own (600).
  const FIXED = [
    row(50, 1, 50),
    row(100, 50, 50),
    row(200, 100, 50),
    row(300, 100, 300),
    row(400, 100, 400),
    row(500, 1, 500),
    row(600, 100, 600),
    // The captain's program left in a group whose leader ended.
    row(800, 1, 799),
  ];
  const crew = {
    roots: new Map([
      [200, "task-a"],
      [300, "firstmate"],
      [400, "task-a"],
      [600, "task-a"],
    ]),
    protected: new Set([200, 600]),
    self: 100,
  };
  // Never to be signalled whatever is arranged around them.
  const NEVER = [50, 100, 200, 300, 500, 600, 800];

  // Each of 4 more programs has any of 8 parents and either a group of its own
  // or its parent's, with no run, a waiting run or a running run on the first.
  it("over every table of 4 more programs", () => {
    const shapes = [100, 200, 300, 400, 500, 600, 1, "previous"].flatMap((parent) =>
      ["own", "parents"].map((group) => ({ parent, group })),
    );
    let tables = 0;
    let signalled = 0;
    const bad: unknown[] = [];
    for (const list of lists(shapes, 4)) {
      const rows = [...FIXED];
      for (const [index, shape] of list.entries()) {
        const pid = 1000 + index;
        const parent = shape.parent === "previous" ? (index ? pid - 1 : 400) : Number(shape.parent);
        const group =
          shape.group === "own" ? pid : (rows.find((each) => each.pid === parent)?.group ?? 1);
        rows.push(row(pid, parent, group));
      }
      const first = rows.find((each) => each.pid === 1000) as ProcessReading;
      const held: StopHold = {
        id: "run",
        taskId: "task-a",
        memoryBytes: 1,
        group: 1000,
        started: "born-1000",
        running: true,
      };
      // Saved by an earlier app, their numbers since taken by the captain's programs.
      const stale = [500, 799].map((group) => ({ ...held, group, started: "born-before" }));
      const variants =
        first.group === 1000
          ? [[], [held], [{ ...held, running: false }], stale, [held, ...stale]]
          : [stale];
      for (const holds of variants) {
        tables++;
        for (const unit of stopUnits(rows, holds, crew))
          for (const { group } of unit.groups)
            for (const member of rows.filter((each) => each.group === group)) {
              signalled++;
              const waiting = holds.some((hold) => !hold.running && hold.group === group);
              if (NEVER.includes(member.pid) || waiting || !startedByTask(member, rows, holds))
                bad.push({ member, holds, rows });
            }
        if (bad.length) break;
      }
      if (bad.length) break;
    }
    expect(bad.slice(0, 1)).toEqual([]);
    expect(tables).toBeGreaterThan(65_000);
    expect(signalled).toBeGreaterThan(10_000);
  });

  /**
   * The rule's own words: a task's shell or session is above it, or it is in
   * a declared run's group or below one, and the first mate's shell is not nearer.
   */
  function startedByTask(
    member: ProcessReading,
    rows: ProcessReading[],
    holds: StopHold[],
  ): boolean {
    for (
      let at: ProcessReading | undefined = member;
      at && at.pid !== 100;
      at = rows.find((each) => each.pid === at?.parent)
    ) {
      if (holds.some((hold) => hold.started !== "born-before" && hold.group === at?.group))
        return true;
      if (at.pid === 300) return false;
      if (at.pid === 200 || at.pid === 400 || at.pid === 600) return true;
    }
    return false;
  }
});

describe("the limits over successive readings", () => {
  const RUN: StopHold = {
    id: "run",
    taskId: "task-a",
    memoryBytes: GIB,
    group: 401,
    started: "born-401",
    running: true,
  };
  const OTHER: StopHold = { ...RUN, id: "other", group: 402, started: "born-402" };
  const crew = { roots: new Map([[400, "task-a"]]), protected: new Set<number>(), self: 100 };
  type Kind = "calm" | "grown" | "short" | "both" | "missing" | "old";
  const memory = (short: boolean): ResourceMemory => ({
    totalBytes: 32 * GIB,
    freeBytes: 0,
    availableBytes: short ? GIB : 2 * GIB,
  });
  const grownIn = (kind: Kind) => kind === "grown" || kind === "both";
  const shortIn = (kind: Kind) => kind === "short" || kind === "both" || kind === "old";

  /** Feeds one reading every 2 s; an `old` one comes long after, so nothing before it counts. */
  function play(kinds: readonly Kind[]) {
    const rules = new StopRules();
    let at = 0;
    return kinds.map((kind) => {
      at += kind === "old" ? RESOURCE_MAX_AGE_MS + 2000 : 2000;
      if (kind === "missing") {
        rules.forget();
        return { at, kind, decisions: [] };
      }
      const rows = [
        row(100, 1, 100),
        row(400, 100, 400, 1),
        // At the limit exactly when not grown: the ask plus 3 GiB.
        row(401, 400, 401, 4 * GIB + (grownIn(kind) ? 1 : 0)),
        row(402, 400, 402, GIB),
      ];
      const decisions = rules.read({
        at,
        memory: memory(shortIn(kind)),
        rows,
        holds: [RUN, OTHER],
        crew,
        leaving: new Set(),
        stopping: new Set(),
      });
      return { at, kind, decisions };
    });
  }

  it("never stops within the limits or on one reading, over every 6 readings", () => {
    const bad: unknown[] = [];
    let stops = 0;
    for (const kinds of lists<Kind>(["calm", "grown", "short", "both", "missing", "old"], 6)) {
      const played = play(kinds);
      for (const [index, { decisions }] of played.entries())
        for (const { why } of decisions) {
          stops++;
          const limit = why === "over-ask" ? grownIn : shortIn;
          const now = played[index]?.kind as Kind;
          const before = played[index - 1]?.kind;
          // Both readings show it, and nothing missing or old lies between them.
          if (!limit(now) || now === "old" || !before || !limit(before)) bad.push({ kinds, index });
        }
      if (bad.length) break;
    }
    expect(bad.slice(0, 1)).toEqual([]);
    expect(stops).toBeGreaterThan(10_000);
  });

  it("stops at most one run for a short computer in any 10 seconds, over every 9 readings", () => {
    const bad: unknown[] = [];
    let second = 0;
    for (const kinds of lists<Kind>(["calm", "short", "both", "missing"], 9)) {
      const stops = play(kinds).flatMap(({ at, decisions }) =>
        decisions.map(({ why }) => ({ at, why })),
      );
      for (const [index, stop] of stops.entries()) {
        if (stop.why !== "memory-short") continue;
        if (stops.slice(0, index).some((earlier) => stop.at - earlier.at < 10_000))
          bad.push({ kinds, stops });
        if (index > 0) second++;
      }
      if (bad.length) break;
    }
    expect(bad.slice(0, 1)).toEqual([]);
    expect(second).toBeGreaterThan(0);
  });
});
