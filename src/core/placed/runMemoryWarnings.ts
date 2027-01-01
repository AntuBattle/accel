import type { Card } from "@shared/cards";
import { MEMORY_ALERT_CARD } from "@shared/hostOps";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { type SaidLine, said, saidLine } from "@shared/i18n/said";
import type { LoadWarning } from "@shared/load";
import type { ComputerResourcesView } from "@shared/resources";
import type { TypedWake } from "../orchestrator/wakes";
import { availableBytes } from "./loadStop";
import { OVER_ASK_TIMES, overMemoryBytes } from "./overAsk";
import { MEMORY_WARNING_CLEAR_MS } from "./resourcePressure";

/**
 * Who hears that a run passed a memory limit (docs/heavy-runs.md, "A memory
 * warning"): the first mate, who tells the task's crewmate, and the crewmate
 * itself only when the first mate has not after `STEER_AFTER_MS`, or at once
 * on a computer short of memory. Nothing here stops a run or asks the person.
 *
 * What was told lives in the inbox's once-names alone, so a restart tells
 * nothing twice and still owes what it had not told.
 */

/** How long the first mate has to steer the crewmate before the app does. */
export const STEER_AFTER_MS = 30_000;
const WAKE_PREFIX = "run-memory:";
const STEER_PREFIX = "run-memory-steer:";
const UNOWNED_PREFIX = "run-memory-unowned:";

/** One run past a limit, as its first mate and crewmate hear it. */
export type RunMemoryFacts = {
  computerId: string | null;
  label: string;
  taskId: string;
  /** Not `task`, which in a wake's facts is a task object. */
  taskKey: string;
  /** The first mate wake's once-name, which takes back a wake nobody has read. */
  once: string;
  /** The run's id in the line, which `cancel` names; absent for a program outside it. */
  hold?: string;
  /** Its largest program's name; empty when it was not read. */
  program: string;
  usedBytes: number;
  declaredBytes?: number;
  grownBytes?: number;
  grownMs?: number;
  availableBytes?: number;
  totalBytes: number;
  /** The computer itself is short of memory. */
  short: boolean;
  /** The app moved the command its crewmate waited on to the background to deliver this. */
  moved?: true;
};

/** A computer short of memory that no open task's program holds. */
export type UnownedMemoryFacts = {
  computerId: string | null;
  label: string;
  availableBytes?: number;
  totalBytes: number;
  programs: LoadWarning["others"];
};

/** Twice the ask (1), each doubling of it (2, 4, 8), or a computer short of memory. */
type Level = number | "short";

type Crossing = Omit<RunMemoryFacts, "taskKey" | "once" | "moved"> & {
  /** What the line calls the run: its hold's id, or a program's identity outside it. */
  run: string;
};

export type RunMemoryOptions = {
  /** The task's key, while it is open or active so that a crewmate can hear it. */
  openTask: (taskId: string) => string | undefined;
  computerName: (computerId: string | null) => string;
  /** The once-names of the first mate's wakes that start with `prefix`. */
  wakeNames: (prefix: string) => string[];
  /** When the first mate's wake named `once` was queued. */
  wokenAt: (once: string) => number | undefined;
  /** Whether the first mate has steered the task since `at`. */
  steeredSince: (taskId: string, at: number) => boolean;
  /** Queues a first mate wake; answers null when nothing new was queued. */
  notify: (wake: TypedWake) => unknown;
  /** Takes back the first mate's wake named `once`, if no turn has read it. */
  takeBack: (once: string) => void;
  /** Whether the task's lane already took this once-name. */
  crewTold: (taskId: string, once: string) => boolean;
  /** Moves a command the crewmate waits on to the background; true once one moved. */
  move: (taskId: string) => Promise<true | undefined>;
  steer: (taskId: string, wake: TypedWake & { once: string }) => unknown;
  /** One Activity line and Timeline fact on the task, or one Activity line with no task. */
  activity: (line: SaidLine, taskId?: string) => void;
  now?: () => number;
};

export class RunMemoryWarnings {
  /** The latest warning of each computer, which names a run's program and growth. */
  private readonly latest = new Map<string | null, LoadWarning>();
  /** Runs whose message is on its way, so a reading meanwhile sends no second one. */
  private readonly sending = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly options: RunMemoryOptions) {
    this.now = options.now ?? Date.now;
  }

  /** What a computer's line found past a limit on its latest readings, nothing when it found none. */
  warning(computerId: string | null, warning: LoadWarning | undefined): void {
    if (!warning) {
      this.latest.delete(computerId);
      return;
    }
    this.latest.set(computerId, warning);
    const label = this.options.computerName(computerId);
    const owned = this.shortTargets(warning);
    for (const run of owned) {
      this.tell(
        {
          computerId,
          label,
          run: run.key,
          taskId: run.taskId,
          ...(run.declaredBytes === undefined
            ? {}
            : { hold: run.key, declaredBytes: run.declaredBytes }),
          program: run.program,
          usedBytes: run.usedBytes,
          grownBytes: run.grownBytes,
          grownMs: run.grownMs,
          ...(warning.availableBytes === undefined
            ? {}
            : { availableBytes: warning.availableBytes }),
          totalBytes: warning.totalBytes,
          short: warning.short,
        },
        warning.short ? "short" : heldLevel(run),
      );
    }
    if (warning.short && !owned.length) this.unowned(computerId, label, warning);
  }

  /** The runs each line measured at twice their ask or more for a minute (`overAsk`). */
  observe(view: ComputerResourcesView): void {
    for (const { computerId, label, load, reading } of view.computers) {
      if (load?.status !== "fresh" || reading.status !== "fresh") continue;
      const { memory } = reading.observation;
      const free = availableBytes(memory);
      const warning = this.latest.get(computerId);
      // A short computer's targets are told by its warning, which says to stop at once.
      const told = new Set(warning?.short ? this.shortTargets(warning).map((run) => run.key) : []);
      for (const run of load.runs) {
        const over = run.state === "running" ? run.overAsk?.memory : undefined;
        if (!over || told.has(run.id)) continue;
        const named = warning?.runs.find((each) => each.key === run.id);
        this.tell(
          {
            computerId,
            label,
            run: run.id,
            taskId: run.taskId,
            hold: run.id,
            program: named?.program ?? "",
            usedBytes: over.heldBytes,
            declaredBytes: run.demand.memoryBytes,
            ...(named ? { grownBytes: named.grownBytes, grownMs: named.grownMs } : {}),
            ...(free === undefined ? {} : { availableBytes: Math.max(0, free) }),
            totalBytes: memory.totalBytes,
            short: false,
          },
          over.times,
        );
      }
    }
  }

  /**
   * The open tasks' runs a warning speaks to: those past their limit, and on a
   * short computer with none, the one holding the most.
   */
  private shortTargets(warning: LoadWarning): LoadWarning["runs"] {
    const open = warning.runs.filter((run) => this.options.openTask(run.taskId) !== undefined);
    const over = open.filter((run) => run.over);
    return over.length || !warning.short ? over : open.slice(0, 1);
  }

  private tell(crossing: Crossing, level: Level): void {
    const task = this.options.openTask(crossing.taskId);
    if (task === undefined) return;
    const { run, ...facts } = crossing;
    const base = `${crossing.computerId ?? "home"}:${run}:`;
    if (this.sending.has(base)) return;
    const covering = this.covering(`${WAKE_PREFIX}${base}`, level);
    const once = `${WAKE_PREFIX}${base}${covering ?? level}`;
    const steerOnce = `${STEER_PREFIX}${base}${covering ?? level}`;
    const first = covering === undefined;
    const owesSteer =
      !this.options.crewTold(crossing.taskId, steerOnce) &&
      (crossing.short || (!first && this.leftSilent(crossing.taskId, base)));
    if (!first && !owesSteer) return;
    this.sending.add(base);
    void this.send(
      { ...facts, taskKey: task, once },
      { first, steerOnce: owesSteer ? steerOnce : undefined },
    )
      .catch((error: unknown) => console.warn("[load] a memory warning was not sent:", error))
      .finally(() => this.sending.delete(base));
  }

  /**
   * Whether the first mate has been silent for `STEER_AFTER_MS` on a warning of
   * this run. Any level's counts, so a run that keeps growing restarts no wait.
   */
  private leftSilent(taskId: string, base: string): boolean {
    const prefix = `${WAKE_PREFIX}${base}`;
    return this.options.wakeNames(prefix).some((name) => {
      if (this.options.crewTold(taskId, `${STEER_PREFIX}${base}${name.slice(prefix.length)}`))
        return false;
      const at = this.options.wokenAt(name);
      return (
        at !== undefined &&
        this.now() - at >= STEER_AFTER_MS &&
        !this.options.steeredSince(taskId, at)
      );
    });
  }

  private async send(
    facts: RunMemoryFacts,
    { first, steerOnce }: { first: boolean; steerOnce: string | undefined },
  ): Promise<void> {
    const moved = await this.options.move(facts.taskId);
    const carried = moved ? { ...facts, moved } : facts;
    if (first) this.wakeFirstmate(carried);
    if (steerOnce === undefined) return;
    // Told by the app after silence, the crewmate must not hear it again from an unread wake.
    if (!first && !facts.short) this.options.takeBack(facts.once);
    await this.options.steer(facts.taskId, {
      once: steerOnce,
      facts: { kind: "run-memory", ...carried },
    });
  }

  private wakeFirstmate(facts: RunMemoryFacts): void {
    const queued = this.options.notify({
      once: facts.once,
      facts: { kind: "run-memory-warning", ...facts },
    });
    if (queued === null) return;
    const line =
      facts.declaredBytes === undefined || facts.short
        ? said("feedRunMemoryShort", { computer: facts.label, used: size(facts.usedBytes) })
        : said("feedRunMemoryOver", {
            computer: facts.label,
            used: size(facts.usedBytes),
            asked: size(facts.declaredBytes),
          });
    this.options.activity(saidLine(line), facts.taskId);
  }

  /**
   * The level already told that covers this one: a short computer's, or the
   * highest at or above it, whose message is the one the crewmate is still owed.
   */
  private covering(prefix: string, level: Level): Level | undefined {
    const told = this.options.wakeNames(prefix).map((name) => name.slice(prefix.length));
    if (told.includes("short")) return "short";
    if (level === "short") return undefined;
    const higher = told.map(Number).filter((each) => each >= level);
    return higher.length ? Math.max(...higher) : undefined;
  }

  private unowned(computerId: string | null, label: string, warning: LoadWarning): void {
    const prefix = `${UNOWNED_PREFIX}${computerId ?? "home"}:`;
    const now = this.now();
    const recent = this.options
      .wakeNames(prefix)
      .some((name) => now - Number(name.slice(prefix.length)) < MEMORY_WARNING_CLEAR_MS);
    if (recent) return;
    const queued = this.options.notify({
      once: `${prefix}${now}`,
      facts: {
        kind: "run-memory-unowned",
        computerId,
        label,
        ...(warning.availableBytes === undefined ? {} : { availableBytes: warning.availableBytes }),
        totalBytes: warning.totalBytes,
        programs: warning.others,
      },
    });
    if (queued !== null)
      this.options.activity(saidLine(said("feedRunMemoryUnowned", { computer: label })));
  }
}

/**
 * The level a run past a limit already holds, so that the doubling a later
 * reading measures is not told again.
 */
function heldLevel({ usedBytes, declaredBytes }: LoadWarning["runs"][number]): number {
  if (declaredBytes === undefined) return 1;
  const demand = { cpu: 0, memoryBytes: declaredBytes };
  const held = OVER_ASK_TIMES.filter((times) => usedBytes >= overMemoryBytes(demand, times));
  return held.at(-1) ?? 1;
}

/** Takes down the warning cards an earlier version raised, whose buttons name nothing now. */
export function withdrawEarlierCards(cards: Iterable<Card>, withdraw: (id: string) => void): void {
  for (const card of cards)
    if (card.author === "host" && card.id.startsWith(MEMORY_ALERT_CARD)) withdraw(card.id);
}

function size(bytes: number): string {
  const options = { maximumFractionDigits: 1 };
  return bytes >= 1024 ** 3
    ? m.fseventsdSizeGB({ size: formatNumber(bytes / 1024 ** 3, options) })
    : m.fseventsdSizeMB({ size: formatNumber(bytes / 1024 ** 2, options) });
}
