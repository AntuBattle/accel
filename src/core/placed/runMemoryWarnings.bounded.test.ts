import type { LoadWarning } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import { describe, expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { RunMemoryWarnings, STEER_AFTER_MS } from "./runMemoryWarnings";

// INA-120's rules, checked on the real owner and inbox over every order of these events up to
// the bound: readings, the first mate's messages, time and app restarts.
// 1. Each run is told at most once per level by each sender.
// 2. The app tells the crewmate only on a short computer, or after its first mate was silent
//    for 30 seconds on a message about that run.
// 3. A run still past a limit after 30 seconds is told to its crewmate by one of them, and
//    growing meanwhile does not restart the wait.
// 4. A stale reading, no warning and a closed task tell nobody, and a warning reaches only the
//    task that owns the run.
const GIB = 1024 ** 3;
const BOUND = 5;
const EVENTS = ["over", "twice", "short", "under", "stale", "steered", "wait", "restart"] as const;
type Event = (typeof EVENTS)[number];

function* orders(length: number): Generator<Event[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of orders(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** One clock for the inbox and its reader, which must agree on how long a wake has waited. */
const clock = { now: 1_000_000 };
const freshInbox = () => new InboxStore(freshDatabase(), { now: () => clock.now });

async function play(inbox: InboxStore, run: string, events: readonly Event[], open: boolean) {
  const taskId = `task-${run}`;
  const steers: number[] = [];
  /** Every message out, with what let it out. */
  const wakes: { level: string; at: number }[] = [];
  const told: { level: string; at: number; short: boolean; task: string }[] = [];
  const level = (once: string) => once.slice(once.lastIndexOf(":") + 1);
  const start = () =>
    new RunMemoryWarnings({
      openTask: (id) => (open && id === taskId ? "INA-91" : undefined),
      computerName: () => "the Linux PC",
      wakeNames: (prefix) => inbox.wokenNames("", prefix),
      wokenAt: (once) => inbox.wokenTimes("", once)[0]?.at,
      steeredSince: (_id, at) => steers.some((when) => when >= at),
      notify: (wake) => {
        if (inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled") === null) return null;
        if (wake.facts.kind === "run-memory-warning")
          wakes.push({ level: level(wake.once ?? ""), at: clock.now });
        return true;
      },
      takeBack: () => {},
      crewTold: (id, once) => inbox.woken(id, once),
      move: async () => undefined,
      steer: (id, wake) => {
        inbox.enqueueWake(id, wake, "scheduled", id);
        const short = wake.facts.kind === "run-memory" && wake.facts.short;
        told.push({ level: level(wake.once), at: clock.now, short, task: id });
      },
      activity: () => {},
      now: () => clock.now,
    });
  const warning = (short: boolean): LoadWarning => ({
    totalBytes: 31 * GIB,
    availableBytes: short ? GIB / 2 : 5.6 * GIB,
    short,
    critical: false,
    runs: [
      {
        key: run,
        taskId,
        program: "node",
        declaredBytes: 2 * GIB,
        usedBytes: 6 * GIB,
        grownBytes: 0,
        grownMs: 0,
        over: true,
      },
    ],
    others: [],
  });
  const view = (status: "fresh" | "stale"): ComputerResourcesView =>
    ({
      computers: [
        {
          computerId: null,
          label: "the Linux PC",
          reading: {
            status: "fresh",
            ageMs: 0,
            observation: { memory: { totalBytes: 31 * GIB, availableBytes: 5.6 * GIB } },
          },
          load: {
            status,
            runs: [
              {
                id: run,
                taskId,
                state: "running",
                demand: { cpu: 1, memoryBytes: 2 * GIB },
                overAsk: { memory: { times: 2, heldBytes: 8 * GIB, overMs: 60_000 } },
              },
            ],
          },
        },
      ],
    }) as unknown as ComputerResourcesView;
  let owner = start();
  const apply = async (event: Event) => {
    clock.now += 2_000;
    if (event === "over") owner.warning(null, warning(false));
    else if (event === "short") owner.warning(null, warning(true));
    else if (event === "under") owner.warning(null, undefined);
    else if (event === "twice") owner.observe(view("fresh"));
    else if (event === "stale") owner.observe(view("stale"));
    else if (event === "steered") steers.push(clock.now);
    else if (event === "wait") clock.now += STEER_AFTER_MS;
    else owner = start();
    await tick();
  };
  /** Readings after which a crewmate was still untold 30 silent seconds after a message. */
  const overdue: Event[] = [];
  for (const event of events) {
    await apply(event);
    // A doubling read on a short computer adds nothing: its warning already told.
    if (event !== "over" && event !== "short") continue;
    const waited = wakes.some(
      (wake) => clock.now - wake.at >= STEER_AFTER_MS && !steers.some((when) => when >= wake.at),
    );
    // A new level's own message goes out first, and the next reading tells the crewmate.
    if (waited && !told.length && wakes.at(-1)?.at !== clock.now) overdue.push(event);
  }
  return { taskId, steers, wakes, told, overdue, apply };
}

describe("who hears of a run past a memory limit", () => {
  it(`keeps its rules over every order of up to ${BOUND} events`, {
    timeout: 240_000,
  }, async () => {
    let inbox = freshInbox();
    const bad: string[] = [];
    let cases = 0;
    for (let length = 1; length <= BOUND; length++)
      for (const events of orders(length)) {
        cases++;
        // A new database now and then keeps each lookup small.
        if (cases % 2_000 === 0) inbox = freshInbox();
        const f = await play(inbox, `run-${cases}`, events, true);
        const fail = (why: string) => bad.push(`${why}: ${events.join(",")}`);
        // Each later message is a higher level, and a short computer's covers every one.
        const rank = (each: { level: string }) =>
          each.level === "short" ? Number.POSITIVE_INFINITY : Number(each.level);
        for (const list of [f.wakes, f.told])
          if (list.some((each, i) => i > 0 && rank(each) <= rank(list[i - 1] as { level: string })))
            fail("a level told twice");
        for (const message of f.told) {
          if (message.task !== f.taskId) fail("the wrong task");
          if (message.short) continue;
          const waited = f.wakes.some(
            (wake) =>
              message.at - wake.at >= STEER_AFTER_MS &&
              !f.steers.some((when) => when >= wake.at && when <= message.at),
          );
          if (!waited) fail("the app spoke too soon");
        }
        if (f.overdue.length) fail("the wait restarted");
        const reading = events.some((each) => ["over", "twice", "short"].includes(each));
        if (!reading && (f.wakes.length || f.told.length)) fail("told without a reading");
        // A run still past its limit: wait out the first mate, then read it again.
        await f.apply("over");
        await f.apply("wait");
        await f.apply("over");
        const latest = f.wakes.at(-1);
        if (!latest) fail("never told the first mate");
        else if (!f.told.length && !f.steers.some((when) => when >= latest.at))
          fail("nobody told the crewmate");
        if (bad.length > 20) break;
      }
    expect(bad).toEqual([]);
    expect(cases).toBe(8 + 8 ** 2 + 8 ** 3 + 8 ** 4 + 8 ** 5);
  });

  it(`tells nobody about a closed task's run over every order of up to 3 events`, async () => {
    const inbox = freshInbox();
    let cases = 0;
    const heard: string[] = [];
    for (const events of orders(3)) {
      const f = await play(inbox, `run-${++cases}`, events, false);
      if (f.told.length || f.wakes.length) heard.push(events.join(","));
    }
    expect(heard).toEqual([]);
  });
});
