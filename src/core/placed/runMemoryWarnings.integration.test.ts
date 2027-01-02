import type { LoadWarning } from "@shared/load";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { renderWake } from "../orchestrator/wakes";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { attachComputerNotices } from "./computerNotices";
import { STEER_AFTER_MS } from "./runMemoryWarnings";

// INA-120, the captain: "When you get a warning, you should warn the agent that automatically",
// through "an alert to the first mate that talks to the agent". Fixture: INA-91's run of
// Dec 30, which asked for 2 GiB on a 31 GiB computer with 5.6 GiB still free.
const GIB = 1024 ** 3;
const HOLD = "6c885cbb-4212-4df1-9232-9efb813d614d";
const warning = (over: Partial<LoadWarning> = {}): LoadWarning => ({
  totalBytes: 31 * GIB,
  availableBytes: 5.6 * GIB,
  short: false,
  critical: false,
  runs: [
    {
      key: HOLD,
      taskId: "build",
      program: "node",
      declaredBytes: 2 * GIB,
      usedBytes: 6 * GIB,
      grownBytes: GIB,
      grownMs: 10_000,
      over: true,
    },
  ],
  others: [],
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_798_700_000_000);
});
afterEach(() => vi.useRealTimers());

function home(options: { waiting?: boolean } = {}) {
  const db = freshDatabase();
  const tasks = new TaskService({ db, strict: true });
  const inbox = new InboxStore(db);
  seedTask(tasks, { id: "build", title: "Build the installer", status: "running" });
  const notes: string[] = [];
  /** Starts the app's watches on the saved record, as each start does. */
  const start = () => {
    let heard!: (computerId: string | null, found?: LoadWarning) => void;
    attachComputerNotices(
      {
        computerResources: { acknowledgeDisk: () => {} },
        computerResourceFeed: { snapshot: () => ({ computers: [] }) },
        computerLoads: {
          onWarning: (listener) => {
            heard = listener;
          },
        },
        attachPressure: () => {},
      },
      {
        tasks,
        inbox,
        here: { list: async () => ({ stops: [], programs: [], runs: [], kept: [] }) },
        moves: {
          readMoveOptions: async () => ({ ok: false as const, text: "" }),
          eligibility: { moveWouldWaitFor: () => [] },
        },
        work: { ask: async () => undefined, inReach: () => false, takesCurrentWork: () => false },
        notify: (wake) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, "scheduled"),
        steer: () => undefined,
        steerOverAsk: () => undefined,
        memory: {
          steer: (taskId, wake) => inbox.enqueueWake(taskId, wake, "scheduled", taskId),
          moveWaiting: async () => (options.waiting ? true : undefined),
          computerName: (computerId) => (computerId === null ? "the Linux PC" : "Mini"),
        },
        broadcast: (event) => {
          if (event.type === "firstmate_note") notes.push(event.text);
        },
      },
    );
    return async (found: LoadWarning | undefined, computerId: string | null = null) => {
      heard(computerId, found);
      await new Promise((resolve) => setImmediate(resolve));
    };
  };
  const firstmate = () => inbox.pending(FIRSTMATE_RECIPIENT).flatMap(({ facts }) => facts ?? []);
  const crew = () => inbox.pending("build").flatMap(({ facts }) => facts ?? []);
  const lines = () =>
    tasks
      .timeline("build")
      .filter((event) => event.kind === "note")
      .map((event) => event.text);
  return { tasks, inbox, start, firstmate, crew, lines, notes };
}

describe("a run that passed its memory limit", () => {
  it("wakes the first mate with the words for its crewmate, and leaves one line", async () => {
    const f = home();
    const hear = f.start();
    await hear(warning());
    await hear(warning());
    const [wake] = f.firstmate();
    expect(f.firstmate()).toHaveLength(1);
    expect(f.crew()).toEqual([]);
    if (wake?.kind !== "run-memory-warning") throw new Error("Expected a memory warning wake");
    const words = renderWake({ facts: wake });
    expect(words).toContain(
      `run of node uses 6 GB. It asked for 2 GB and grew 1 GB in 10 seconds. 5.6 GB of 31 GB is free.`,
    );
    expect(words).toContain("show no card while an open task owns the run");
    expect(words).toContain(`accel-load-axi cancel ${HOLD}`);
    expect(words).toContain("If free memory will not last until it ends");
    expect(f.lines()).toEqual([
      "Memory warning on the Linux PC: a run uses 6 GB, more than the 2 GB it asked for",
    ]);
  });

  it("tells the crewmate itself after 30 silent seconds, and takes back the unread wake", async () => {
    const f = home();
    const hear = f.start();
    await hear(warning());
    vi.advanceTimersByTime(STEER_AFTER_MS - 1);
    await hear(warning());
    expect(f.crew()).toEqual([]);
    vi.advanceTimersByTime(1);
    await hear(warning());
    await hear(warning());
    expect(f.crew()).toMatchObject([{ kind: "run-memory", hold: HOLD }]);
    expect(f.firstmate()).toEqual([]);
  });

  // "Each run is told at most once per level": 13 times its ask is already past the
  // third doubling, so the reading that measures that doubling a minute later adds nothing.
  it("tells a level once when the limit and the doubling both reach it", async () => {
    const f = home();
    const hear = f.start();
    const grown = warning();
    const [run] = grown.runs;
    if (!run) throw new Error("Expected a run");
    await hear({ ...grown, runs: [{ ...run, declaredBytes: GIB / 4, usedBytes: 4.4 * GIB }] });
    await hear({ ...grown, runs: [{ ...run, declaredBytes: GIB / 4, usedBytes: 4.4 * GIB }] });
    expect(f.firstmate()).toMatchObject([{ once: `run-memory:home:${HOLD}:8` }]);
    expect(f.lines()).toHaveLength(1);
  });

  // "A run still over after 30 s is always told": growth does not restart the wait.
  it("tells the crewmate 30 silent seconds after the first warning though the run doubled", async () => {
    const f = home();
    const hear = f.start();
    await hear(warning());
    const grown = warning();
    const [run] = grown.runs;
    if (!run) throw new Error("Expected a run");
    const doubled = { ...grown, runs: [{ ...run, usedBytes: 9 * GIB }] };
    vi.advanceTimersByTime(20_000);
    await hear(doubled);
    expect(f.crew()).toEqual([]);
    vi.advanceTimersByTime(STEER_AFTER_MS - 20_000);
    await hear(doubled);
    expect(f.crew()).toMatchObject([{ kind: "run-memory", usedBytes: 9 * GIB }]);
  });

  it("leaves it to a first mate who steered the task in time", async () => {
    const f = home();
    const hear = f.start();
    await hear(warning());
    vi.advanceTimersByTime(9_000);
    f.tasks.turns.recordSteer("build", {
      text: "Your run uses too much memory.",
      actor: "firstmate",
      outcome: "delivered",
      via: "tool",
      decision: null,
      cardId: null,
      inboxId: null,
    });
    vi.advanceTimersByTime(STEER_AFTER_MS);
    await hear(warning());
    expect(f.crew()).toEqual([]);
  });

  it("tells nothing twice after a restart, and still owes the crewmate", async () => {
    const f = home();
    await f.start()(warning());
    const hear = f.start();
    await hear(warning());
    expect(f.firstmate()).toHaveLength(1);
    vi.advanceTimersByTime(STEER_AFTER_MS);
    await hear(warning());
    await f.start()(warning());
    expect(f.crew()).toHaveLength(1);
    expect(f.lines()).toHaveLength(1);
  });

  it("tells both at once on a computer short of memory", async () => {
    const f = home();
    await f.start()(warning({ short: true, availableBytes: 0.5 * GIB }), "mini");
    expect(f.firstmate()).toMatchObject([{ kind: "run-memory-warning", label: "Mini" }]);
    expect(f.crew()).toMatchObject([{ kind: "run-memory", short: true }]);
  });

  it("tells a crewmate that waited on a command that the command moved", async () => {
    const f = home({ waiting: true });
    await f.start()(warning({ short: true }));
    expect(f.crew()).toMatchObject([{ moved: true }]);
  });

  it("tells nobody about a closed task's run, and one note when the computer is short", async () => {
    const f = home();
    f.tasks.close("build", { status: "dropped", reason: "cancelled", actor: "captain" });
    const hear = f.start();
    await hear(warning());
    expect(f.firstmate()).toEqual([]);
    const others = [{ program: "video-editor", usedBytes: 20 * GIB, count: 1 }];
    await hear(warning({ short: true, others }));
    await hear(warning({ short: true, others }));
    expect(f.firstmate()).toMatchObject([{ kind: "run-memory-unowned", programs: others }]);
    expect(f.crew()).toEqual([]);
    expect(f.notes).toEqual(["the Linux PC is short of memory, and no open task holds it"]);
  });
});
