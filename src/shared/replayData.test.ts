import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type ReplayData, ReplayWalk, readReplay, readReplayText } from "./replayData";

// Recorded steps of a run of 800 lifts in waves of 20: the shape a replay file takes.
const LIFT_RUN_TEXT = readFileSync(
  new URL("../../tests/fixtures/replay/lift-run.json", import.meta.url),
  "utf8",
);
const lifts = JSON.parse(LIFT_RUN_TEXT) as ReplayData;

describe("the replay file's shape (the approved plan's replay part: items, states, steps; a clear refusal)", () => {
  it("accepts a real lift run", () => {
    expect(readReplayText(LIFT_RUN_TEXT)).toEqual({ replay: lifts });
  });

  const refused: [string, (copy: Record<string, unknown>) => void, string][] = [
    ["another version", (c) => (c.version = 2), '"version" must be 1'],
    ["an unknown layout", (c) => (c.layout = "ring"), '"layout" must be "grid"'],
    ["no items", (c) => (c.items = []), '"items" must list at least one item'],
    [
      "a repeated item id",
      (c) => (c.items = [{ id: "a" }, { id: "a" }]),
      'items[1] repeats the id "a"',
    ],
    [
      "an unknown tone",
      (c) => (c.states = { queued: { label: "Queued", tone: "blue" } }),
      "states.queued.tone must be one of ok, warn, danger, idle, accent",
    ],
    [
      "an initial state that does not exist",
      (c) => (c.initial = "gone"),
      '"initial" must name one of the states',
    ],
    [
      "a change to an item that does not exist",
      (c) => (c.steps = [{ label: "x", changes: [{ item: "lift-9999", state: "landed" }] }]),
      "steps[0].changes[0].item must be the id of one of the items",
    ],
    [
      "a change to a state that does not exist",
      (c) => (c.steps = [{ label: "x", changes: [{ item: "lift-001", state: "lost" }] }]),
      "steps[0].changes[0].state must name one of the states",
    ],
    ["a step without a label", (c) => (c.steps = [{ changes: [] }]), 'steps[0] needs a "label"'],
  ];
  for (const [name, break_, problem] of refused) {
    it(`refuses ${name}, saying what to fix`, () => {
      const copy = JSON.parse(LIFT_RUN_TEXT) as Record<string, unknown>;
      break_(copy);
      const read = readReplay(copy);
      expect("problem" in read && read.problem).toContain(problem);
    });
  }

  it("keeps a timeline to the rows it can draw and points the author to a grid", () => {
    const read = readReplay({ ...lifts, layout: "timeline" });
    expect("problem" in read && read.problem).toContain("a timeline draws at most 400 items");
  });

  it("refuses text that is not JSON", () => {
    const read = readReplayText("{ nope");
    expect("problem" in read && read.problem).toMatch(/^not JSON/);
  });
});

describe("walking a replay", () => {
  // Counts worked out apart from the walk: the last change to an item wins.
  const standing = (position: number) => {
    const last = new Map(lifts.items.map((item) => [item.id, lifts.initial]));
    for (const step of lifts.steps.slice(0, position)) {
      for (const change of step.changes) last.set(change.item, change.state);
    }
    const counts: Record<string, number> = {};
    for (const state of last.values()) counts[state] = (counts[state] ?? 0) + 1;
    return counts;
  };
  const countsOf = (walk: ReplayWalk) =>
    Object.fromEntries(walk.keys.map((key, at) => [key, walk.counts[at]]).filter(([, n]) => n));

  it("starts with every lift queued and the first wave lifting after one step", () => {
    const walk = new ReplayWalk(lifts);
    walk.goTo(0);
    expect(countsOf(walk)).toEqual({ queued: 800 });
    walk.goTo(1);
    expect(countsOf(walk)).toEqual({ queued: 780, lifting: 20 });
  });

  it("agrees with a plain replay at any position, forward, back and by a jump", () => {
    const walk = new ReplayWalk(lifts);
    for (const position of [1, 2, 3, 57, 12, 81, 0, 80, lifts.steps.length]) {
      walk.goTo(position);
      expect(countsOf(walk), `at ${position}`).toEqual(standing(position));
    }
  });

  it("ends with every lift landed or failed", () => {
    const walk = new ReplayWalk(lifts);
    walk.goTo(10_000);
    expect(walk.position).toBe(lifts.steps.length);
    const end = countsOf(walk);
    expect((end.landed ?? 0) + (end.failed ?? 0)).toBe(800);
  });
});
