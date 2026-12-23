import type { Card } from "@shared/cards";
import type { LoadWarning } from "@shared/load";
import { describe, expect, it } from "vitest";
import { MemoryWarningCards, STOP_SETTLE_MS, WARNING_CLEAR_MS } from "./memoryWarningCards";

// The captain: "just want a warning card with the analysis, everything that is happening and
// why, what is taking up memory and the suggested solutions, not an automatic kill"; a named
// run is stopped only on the captain's click.
const GIB = 1024 ** 3;
const warning = (over: Partial<LoadWarning> = {}): LoadWarning => ({
  totalBytes: 31 * GIB,
  availableBytes: 12 * GIB,
  short: false,
  critical: false,
  runs: [
    {
      key: "run-a",
      taskId: "task-a",
      program: "vitest",
      declaredBytes: 2 * GIB,
      usedBytes: 6 * GIB,
      grownBytes: 3 * GIB,
      grownMs: 20_000,
      over: true,
    },
  ],
  others: [],
  ...over,
});

function setup() {
  const clock = { now: 0 };
  const cards: Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">[] = [];
  const withdrawn: string[] = [];
  const chosen = new Map<string, string>();
  const stopped: [string | null, string, string][] = [];
  const warnings = new MemoryWarningCards({
    raise: (card) => cards.push(card),
    withdraw: (id) => withdrawn.push(id),
    chosen: (id) => chosen.get(id),
    task: () => ({ key: "INA-4", title: "Import the soundings" }),
    computerName: () => "Work Mac",
    stop: (computerId, key, why) => stopped.push([computerId, key, why]),
    now: () => clock.now,
    clock: () => 1_795_636_800_000,
  });
  const last = () => cards.at(-1) as (typeof cards)[number];
  const press = (actionId: string) => {
    const effect = last().actions.find((action) => action.id === actionId)?.effect;
    chosen.set(last().id, actionId);
    warnings.stop(effect?.kind === "host" ? effect.arg : undefined);
  };
  return { clock, cards, withdrawn, chosen, stopped, warnings, last, press };
}

const [first] = warning().runs as [LoadWarning["runs"][number]];
const second = { ...first, key: "run-b", program: "chrome", over: false };

describe("a memory warning card", () => {
  it("names the task, run, program, size, growth, why and ways out, with keeping on as default", () => {
    const f = setup();
    f.warnings.observe(null, warning());
    const { title, body, actions } = f.last();
    expect(title).toBe("Memory warning on Work Mac");
    for (const fact of [
      "INA-4 (vitest) uses 6 GB: more than 3 GB over the 2 GB it asked for.",
      "Nothing was stopped.",
      "INA-4 Import the soundings",
      "vitest",
      "+3 GB in 20 s",
      "Stop one run with its button.",
      "Work Mac has 12 GB of 31 GB memory free.",
    ])
      expect(body).toContain(fact);
    expect(actions.map((action) => [action.label, action.default ?? false])).toEqual([
      ["Stop INA-4: vitest", false],
      ["Keep running", true],
    ]);
    expect(f.stopped).toEqual([]);
  });

  it("says why a short computer is short and what else holds its memory", () => {
    const f = setup();
    f.warnings.observe(
      null,
      warning({
        short: true,
        availableBytes: GIB,
        runs: [],
        others: [{ program: "video-editor", usedBytes: 20 * GIB, count: 3 }],
      }),
    );
    expect(f.last().body).toContain("Work Mac has 1 GB of 31 GB memory free, under the 1.6 GB");
    expect(f.last().body).toContain("video-editor: 20 GB, processes: 3");
    expect(f.last().actions.map((action) => action.id)).toEqual(["keep"]);
  });

  it("stops the run its button names, and only once the button was chosen", () => {
    const f = setup();
    f.warnings.observe("mini", warning());
    const effect = f.last().actions[0]?.effect;
    const arg = effect?.kind === "host" ? effect.arg : undefined;
    f.warnings.stop(arg);
    expect(f.stopped).toEqual([]);
    f.chosen.set(f.last().id, "stop-run-a");
    f.warnings.stop(arg);
    expect(f.stopped).toEqual([["mini", "run-a", "over-ask"]]);
  });

  it("stops the run the button named after two runs swapped places", () => {
    const f = setup();
    const other = { ...second, over: true };
    f.warnings.observe(null, warning({ runs: [first, other] }));
    const [pressed] = f.last().actions;
    f.warnings.observe(null, warning({ runs: [other, first] }));
    expect(f.cards).toHaveLength(2);
    f.press(pressed!.id);
    expect(f.stopped).toEqual([[null, "run-a", "over-ask"]]);
  });

  it("offers a run within its ask only while the computer is short, and says which limit", () => {
    const f = setup();
    const runs = [first, second];
    f.warnings.observe(null, warning({ runs }));
    expect(f.last().actions.map((action) => action.label)).toEqual([
      "Stop INA-4: vitest",
      "Keep running",
    ]);
    f.warnings.observe(null, warning({ runs, short: true, availableBytes: GIB }));
    f.press("stop-run-b");
    expect(f.stopped).toEqual([[null, "run-b", "memory-short"]]);
  });

  it("is one card per computer, redrawn only when what it says changes", () => {
    const f = setup();
    f.warnings.observe(null, warning());
    f.warnings.observe(null, warning({ availableBytes: 11 * GIB }));
    expect(f.cards).toHaveLength(1);
    const [run] = warning().runs;
    f.warnings.observe(null, warning({ runs: [{ ...run!, usedBytes: 8 * GIB }] }));
    expect(f.cards.map((card) => card.id)).toEqual([f.cards[0]?.id, f.cards[0]?.id]);
  });

  it("stays quiet after keep running until something new crosses a limit", () => {
    const f = setup();
    f.warnings.observe(null, warning());
    f.chosen.set(f.last().id, "keep");
    const [run] = warning().runs;
    f.warnings.observe(null, warning({ runs: [{ ...run!, usedBytes: 9 * GIB }] }));
    expect(f.cards).toHaveLength(1);
    f.warnings.observe(null, warning({ short: true }));
    expect(f.cards).toHaveLength(2);
    expect(f.cards[1]?.id).not.toBe(f.cards[0]?.id);
  });

  it("warns again when a chosen stop left the limit crossed", () => {
    const f = setup();
    f.warnings.observe(null, warning());
    f.chosen.set(f.last().id, "stop-run-a");
    f.warnings.observe(null, warning());
    f.clock.now = STOP_SETTLE_MS - 1;
    f.warnings.observe(null, warning());
    expect(f.cards).toHaveLength(1);
    f.clock.now = STOP_SETTLE_MS;
    f.warnings.observe(null, warning());
    expect(f.cards).toHaveLength(2);
  });

  it("comes down once readings have found nothing for a while", () => {
    const f = setup();
    f.warnings.observe(null, warning());
    f.warnings.observe(null, undefined);
    f.clock.now = WARNING_CLEAR_MS - 1;
    f.warnings.observe(null, undefined);
    expect(f.withdrawn).toEqual([]);
    f.clock.now = WARNING_CLEAR_MS;
    f.warnings.observe(null, undefined);
    expect(f.withdrawn).toEqual([f.cards[0]?.id]);
  });
});

// The captain: stopping a named run happens "only on the captain's click".
describe("over every sequence of readings, choices and presses", () => {
  const over = { ...second, over: true };
  const READINGS = {
    ab: warning({ runs: [first, over] }),
    ba: warning({ runs: [over, first] }),
    short: warning({ short: true, runs: [second] }),
  };
  const EVENTS = [
    "ab",
    "ba",
    "short",
    "calm",
    "wait",
    "keep",
    "first",
    "second",
    "press",
    "stale",
  ] as const;

  // Bounded: all 10^5 sequences. `first` and `second` choose the newest card's button
  // in that place, which the reading that raised the card puts its run in. A press
  // sends the newest card's button argument, and `stale` the first card's, as an old
  // window might.
  it("stops only the run whose button was chosen on the card that names it", () => {
    const bad: unknown[] = [];
    let stops = 0;
    for (let index = 0; index < EVENTS.length ** 5 && !bad.length; index++) {
      const sequence = Array.from(
        { length: 5 },
        (_, at) => EVENTS[Math.floor(index / EVENTS.length ** at) % EVENTS.length]!,
      );
      const f = setup();
      const raisedBy: LoadWarning[] = [];
      const meant = new Map<string, string>();
      for (const event of sequence) {
        const at = event === "stale" ? 0 : f.cards.length - 1;
        const card = f.cards[at];
        if (event === "ab" || event === "ba" || event === "short") {
          f.warnings.observe(null, READINGS[event]);
          if (f.cards.length > raisedBy.length) raisedBy.push(READINGS[event]);
        } else if (event === "calm") f.warnings.observe(null, undefined);
        else if (event === "wait") f.clock.now += WARNING_CLEAR_MS;
        else if (event === "keep") {
          if (!card) continue;
          f.chosen.set(card.id, "keep");
          meant.delete(card.id);
        } else if (event === "first" || event === "second") {
          const place = event === "first" ? 0 : 1;
          const run = raisedBy[at]?.runs[place];
          if (!card || !run) continue;
          f.chosen.set(card.id, card.actions[place]!.id);
          meant.set(card.id, run.key);
        } else {
          const effect = card?.actions.find((action) => action.effect)?.effect;
          if (effect?.kind !== "host") continue;
          const before = f.stopped.length;
          f.warnings.stop(effect.arg);
          const added = f.stopped.slice(before);
          const run = raisedBy[at]!.runs.find((each) => each.key === meant.get(card!.id));
          const expected = run ? [[null, run.key, run.over ? "over-ask" : "memory-short"]] : [];
          stops += added.length;
          if (JSON.stringify(added) !== JSON.stringify(expected)) bad.push({ sequence, added });
        }
      }
      // Nothing but a press asks for a stop.
      if (!sequence.includes("press") && !sequence.includes("stale") && f.stopped.length)
        bad.push({ sequence, stopped: f.stopped });
    }
    expect(bad.slice(0, 3)).toEqual([]);
    expect(stops).toBeGreaterThan(0);
  });
});
