import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ResourceObservation } from "@shared/resources";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { peakLine } from "../axi/loadCommands";
import { JOURNAL_FILE, type LoadJournalEntry, LoadLine } from "./loadLine";
import type { ProcessReading } from "./processResources";

// The captain: a gate that "looks for resources and kills whatever is ov[er]",
// and for a lone run "Wait until its memory fits". The line's own part: it
// signals what the limits pick and records how the run ended.
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const sample = (totalGib: number, availableGib: number): ResourceObservation => ({
  epoch: "4f0c2a8e-6b1d-4c3e-9a57-2d8f1e0b7c64",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 16, idleFraction: 1 },
  memory: {
    totalBytes: totalGib * GIB,
    freeBytes: availableGib * GIB,
    availableBytes: availableGib * GIB,
  },
});
function row(pid: number, parent: number, group: number, bytes = MIB): ProcessReading {
  return { pid, parent, group, started: `born-${pid}`, bornMs: pid, residentBytes: bytes };
}
const lines: LoadLine[] = [];
afterEach(() => {
  for (const line of lines.splice(0)) line.dispose();
});

/** Accel (100), a task's shell (400) and the captain's own program (500). */
function setup() {
  const world = { rows: [row(100, 1, 100), row(400, 100, 400), row(500, 1, 500, 20 * GIB)] };
  const clock = { now: 0 };
  const signals: [number, string][] = [];
  const folder = scratchDir("stop-line-");
  const line = new LoadLine({
    stateFile: join(folder, "holds.json"),
    now: () => clock.now,
    wallClock: () => 1_000 + clock.now,
    processes: async () => world.rows,
    groupExists: (group) => world.rows.some((each) => each.group === group),
    stopGroup: (group, signal) => {
      signals.push([group, signal]);
      world.rows = world.rows.filter((each) => each.group !== group);
    },
    crew: () => ({ roots: new Map([[400, "task-a"]]), protected: new Set(), self: 100 }),
  });
  lines.push(line);
  const read = (totalGib: number, availableGib: number, rows = world.rows, idle = 1) => {
    clock.now += 2000;
    const observation = sample(totalGib, availableGib);
    if (observation.status === "sampled") observation.cpu.idleFraction = idle;
    line.observe(observation, rows, clock.now);
  };
  const journal = (): LoadJournalEntry[] =>
    readFileSync(join(folder, JOURNAL_FILE), "utf8")
      .trim()
      .split("\n")
      .map((text) => JSON.parse(text));
  return { line, world, signals, read, journal };
}

describe("a stopped run", () => {
  it("is signalled once it grows past its ask plus 3 GiB, and ends as stopped", async () => {
    const f = setup();
    f.world.rows.push(row(401, 400, 401), row(402, 401, 401));
    f.read(31, 20);
    const run = await f.line
      .forTask("task-a")
      .claim({ pid: 401, demand: { cpu: 1, memoryBytes: 200 * MIB }, caller: 400 });
    expect(run.state).toBe("running");
    f.world.rows[f.world.rows.length - 1] = row(402, 401, 401, 4 * GIB);
    f.read(31, 16);
    expect(f.signals).toEqual([]);
    f.read(31, 16);
    await vi.waitFor(() => expect(f.line.snapshot().runs).toEqual([]));
    expect(f.signals).toEqual([[401, "SIGTERM"]]);
    const used = 4 * GIB + MIB;
    expect(f.line.endedRuns()).toMatchObject([
      { how: "stopped", stopped: { why: "over-ask", usedBytes: used }, peakBytes: used },
    ]);
    const peak = await f.line.forTask("task-a").peak(400);
    expect(peak).toMatchObject({ ended: true, stopped: { why: "over-ask", usedBytes: used } });
    expect(peakLine(peak)).toContain(
      "Accel stopped this run because its processes used 4097 MiB, more than 3072 MiB over the 200 MiB declared.",
    );
    expect(f.journal().filter((entry) => entry.event === "stop")).toHaveLength(1);
  });

  it("records a command that never joined the line, which has no run to end", async () => {
    const f = setup();
    f.world.rows.push(row(403, 400, 403, 5 * GIB));
    f.read(31, 1);
    f.read(31, 1);
    await vi.waitFor(() => expect(f.world.rows.map((each) => each.pid)).toEqual([100, 500]));
    expect(f.line.endedRuns()).toMatchObject([
      { taskId: "task-a", how: "stopped", stopped: { why: "memory-short" }, readings: 0 },
    ]);
    expect(f.line.endedRuns()[0]).not.toHaveProperty("demand");
    // The captain's own program, far the largest, is never touched.
    expect(f.signals.map(([group]) => group)).not.toContain(500);
  });
});

// The captain, on what counts toward the limit: "Everything the run starts, and
// show crewmates that same total".
describe("the peak of a run that starts programs in groups of their own", () => {
  it("counts them, as the run limit does", async () => {
    const f = setup();
    f.world.rows.push(row(401, 400, 401));
    f.read(31, 20);
    await f.line
      .forTask("task-a")
      .claim({ pid: 401, demand: { cpu: 1, memoryBytes: 2 * GIB }, caller: 400 });
    // A test runner in the run's group, and the browser it starts in another.
    f.world.rows.push(row(402, 401, 401, GIB), row(404, 402, 404, 3 * GIB));
    f.read(31, 16);
    // The run's own group ends, so the peak is answered at once.
    f.world.rows = f.world.rows.filter((each) => each.group !== 401);
    expect(await f.line.forTask("task-a").peak(400)).toMatchObject({
      peakBytes: 4 * GIB + MIB,
    });
  });
});

// The approved plan leaves the line's order as it was.
describe("the order of waiting runs", () => {
  it("counts each running run's group alone, not what it started in other groups", async () => {
    const f = setup();
    f.world.rows.push(row(401, 400, 401), row(403, 400, 403));
    f.world.rows.push(row(601, 400, 601), row(603, 400, 603));
    f.read(31, 20);
    const claim = (task: string, pid: number, gib: number) =>
      f.line.forTask(task).claim({ pid, demand: { cpu: 1, memoryBytes: gib * GIB } });
    expect((await claim("task-a", 401, 1)).state).toBe("running");
    expect((await claim("task-b", 601, 1)).state).toBe("running");
    f.world.rows.push(row(402, 401, 402, 3 * GIB));
    f.read(31, 16);
    expect((await claim("task-a", 403, 20)).state).toBe("waiting");
    // Both tasks hold 1 GiB by this order, so the run that joined first stays first.
    expect(await claim("task-b", 603, 20)).toMatchObject({ state: "waiting", ahead: 1 });
  });
});

// The plan: the identity is checked again before a signal.
describe("a process number reborn between the pick and the signal", () => {
  it("is not signalled", async () => {
    const f = setup();
    const picked = [...f.world.rows, row(403, 400, 403, 5 * GIB)];
    // By the re-read the number is a new program's.
    f.world.rows.push({ ...row(403, 400, 403, 5 * GIB), started: "born-later" });
    f.read(31, 1, picked);
    f.read(31, 1, picked);
    await vi.waitFor(() => expect(f.line.endedRuns()).toHaveLength(1));
    // The command's own group is as it was; the reborn number's group is left alone.
    expect(f.signals).toEqual([[400, "SIGTERM"]]);
    expect(f.world.rows.map((each) => each.pid)).toEqual([100, 500, 403]);
  });
});

// The plan leaves the passing rules as they were: only a run that would be alone skips processors.
describe("a smaller run behind a front that waits for memory", () => {
  it("still waits for a processor, though nothing runs", async () => {
    const f = setup();
    f.world.rows.push(row(401, 400, 401), row(402, 400, 402));
    f.read(16, 4, f.world.rows, 0);
    const claim = (pid: number, gib: number) =>
      f.line.forTask("task-a").claim({ pid, demand: { cpu: 1, memoryBytes: gib * GIB } });
    expect((await claim(401, 6)).state).toBe("waiting");
    expect((await claim(402, 1)).state).toBe("waiting");
  });
});

// A work computer reads only when its home asks, so the line asks for itself.
describe("a running run with no reading", () => {
  it("has the line ask for one, and not before a run runs", async () => {
    vi.useFakeTimers();
    try {
      let asked = 0;
      const clock = { now: 0 };
      const line = new LoadLine({
        stateFile: join(scratchDir("sample-line-"), "holds.json"),
        now: () => clock.now,
        processes: async () => [row(401, 1, 401)],
        groupExists: () => true,
        sample: async () => {
          asked++;
        },
      });
      lines.push(line);
      await line.forTask("task-a").claim({ pid: 401, demand: { cpu: 1, memoryBytes: GIB } });
      await vi.advanceTimersByTimeAsync(4000);
      expect(asked).toBe(0);
      line.observe(sample(16, 16), null, 0);
      clock.now = 4000;
      await vi.advanceTimersByTimeAsync(2000);
      expect(asked).toBeGreaterThan(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a run starts only when its memory fits", () => {
  // Bounded: every installed size, free figure in 1 GiB steps and ask below,
  // alone and beside a run already going.
  it("over every computer of 8, 16 and 32 GiB", async () => {
    const bad: unknown[] = [];
    let started = 0;
    for (const total of [8, 16, 32])
      for (let free = 0; free <= total; free++)
        for (const ask of [1, 2, 4, 6])
          for (const beside of [false, true]) {
            const f = setup();
            f.world.rows.push(row(401, 400, 401), row(402, 400, 402));
            const claim = (pid: number, gib: number) =>
              f.line.forTask("task-a").claim({ pid, demand: { cpu: 1, memoryBytes: gib * GIB } });
            f.read(total, free);
            // A run going beside it, which this reading has not yet measured.
            if (beside && (await claim(401, 1)).state !== "running") continue;
            const run = await claim(402, ask);
            // Free memory less a tenth of installed, less what a run going still holds back.
            const room = free - total / 10 - (beside ? 1 : 0);
            const expected = ask <= room ? "running" : "waiting";
            if (run.state === "running") started++;
            if (run.state !== expected) bad.push({ total, free, ask, beside, state: run.state });
            f.line.dispose();
          }
    expect(bad.slice(0, 3)).toEqual([]);
    expect(started).toBeGreaterThan(50);
  });
});
