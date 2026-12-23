import type { LoadStopReason, LoadWarning } from "@shared/load";
import type { ResourceMemory } from "@shared/resources";
import {
  availableBytes,
  type LimitReading,
  LimitRules,
  type MemoryCrossing,
  type StopUnit,
  unitKey,
} from "./loadStop";
import type { ProcessReading } from "./processResources";

/** How many runs, other programs, and names of other processes a memory warning reads. */
const WARNED_RUNS = 5;
const WARNED_PROGRAMS = 3;
const NAMED_OTHERS = 40;

/** A line's memory warning: what its readings find past a limit, with its programs named. */
export class LineWarnings {
  private readonly rules = new LimitRules();
  /** What the latest reading found past a limit, once its programs' names are read. */
  private warned: LoadWarning | undefined;
  /** The latest reading, so a slower read of names never replaces a newer one. */
  private latest = 0;
  /** Program names already read, by each program's number and start. */
  private names = new Map<string, string>();
  /** The runs past their declaration on the latest reading, by the key a stop names. */
  private past = new Set<string>();

  constructor(
    private readonly options: {
      names: (pids: readonly number[]) => Promise<Map<number, string>>;
      disposed: () => boolean;
      /** A warning whose programs could not be named, for the line's journal. */
      unread: (taskId: string, why: string) => void;
      changed: () => void;
    },
  ) {}

  current(): LoadWarning | undefined {
    return this.warned;
  }

  /** The limit a unit the person chose to stop was past. */
  why(unit: StopUnit): LoadStopReason {
    return this.past.has(unitKey(unit)) ? "over-ask" : "memory-short";
  }

  /** A pass that proves nothing, such as one without a process table. */
  forget(): void {
    this.latest++;
    this.rules.forget();
    this.warned = undefined;
  }

  read(reading: LimitReading): void {
    const read = ++this.latest;
    const crossing = this.rules.read(reading);
    if (!crossing) {
      this.warned = undefined;
      this.past = new Set();
      return;
    }
    this.past = new Set(crossing.units.filter((unit) => unit.over).map(unitKey));
    void this.describe(read, reading.memory, crossing, reading.rows).catch((error: unknown) =>
      this.options.unread(crossing.units[0]?.taskId ?? "", (error as Error).message),
    );
  }

  private async describe(
    read: number,
    memory: ResourceMemory,
    crossing: MemoryCrossing,
    rows: readonly ProcessReading[],
  ): Promise<void> {
    const byPid = new Map(rows.map((row) => [row.pid, row]));
    const counted = new Set<number>();
    const shown = crossing.units.slice(0, WARNED_RUNS).map((unit) => {
      const [largest] = unit.groups
        .flatMap(({ members }) => members.flatMap((member) => byPid.get(member.pid) ?? []))
        .sort((a, b) => b.residentBytes - a.residentBytes);
      return { unit, largest };
    });
    for (const unit of crossing.units)
      for (const { members } of unit.groups) for (const { pid } of members) counted.add(pid);
    const others = crossing.short
      ? rows
          .filter((row) => !row.exited && !counted.has(row.pid))
          .sort((a, b) => b.residentBytes - a.residentBytes)
          .slice(0, NAMED_OTHERS)
      : [];
    const wanted = [...shown.flatMap(({ largest }) => (largest ? [largest] : [])), ...others];
    const key = (row: ProcessReading) => `${row.pid}:${row.started}`;
    const unread = wanted.filter((row) => !this.names.has(key(row)));
    const found = await this.options.names(unread.map((row) => row.pid));
    if (this.options.disposed() || read !== this.latest) return;
    for (const row of unread) this.names.set(key(row), found.get(row.pid) ?? "");
    const name = (row: ProcessReading | undefined) => (row && this.names.get(key(row))) ?? "";
    this.names = new Map(wanted.map((row) => [key(row), name(row)]));
    const programs = new Map<string, { usedBytes: number; count: number }>();
    for (const row of others) {
      const program = name(row);
      if (!program) continue;
      const sum = programs.get(program) ?? { usedBytes: 0, count: 0 };
      programs.set(program, {
        usedBytes: sum.usedBytes + row.residentBytes,
        count: sum.count + 1,
      });
    }
    const available = availableBytes(memory);
    this.warned = {
      totalBytes: memory.totalBytes,
      ...(available === undefined ? {} : { availableBytes: Math.max(0, available) }),
      short: crossing.short,
      critical: memory.memoryPressure === "critical",
      runs: shown.map(({ unit, largest }) => ({
        key: unitKey(unit),
        taskId: unit.taskId,
        program: name(largest),
        ...(unit.hold === undefined ? {} : { declaredBytes: unit.askedBytes }),
        usedBytes: unit.usedBytes,
        grownBytes: unit.grownBytes,
        grownMs: unit.grownMs,
        over: unit.over,
      })),
      others: [...programs]
        .map(([program, sum]) => ({ program, ...sum }))
        .sort((a, b) => b.usedBytes - a.usedBytes)
        .slice(0, WARNED_PROGRAMS),
    };
    this.options.changed();
  }
}
