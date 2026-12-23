import type { LoadStopReason } from "@shared/load";
import { RESOURCE_MAX_AGE_MS, type ResourceMemory } from "@shared/resources";
import { awaitsLinux, memoryUsedBytes } from "./memoryUsed";
import type { ProcessReading } from "./processResources";

/**
 * When the line stops a running program, and which (docs/heavy-runs.md,
 * "Stopping a run"). Pure: it reads one process table and answers who to stop;
 * the line signals.
 */

const GIB = 1024 ** 3;
/** How far past its declared memory a run's own processes may grow. */
export const RUN_LIMIT_BYTES = 3 * GIB;
/** The computer is short below this share of installed memory, or `SHORT_BYTES` if larger. */
const SHORT_SHARE = 0.05;
const SHORT_BYTES = GIB;
/**
 * Two readings in a row must agree, and this far apart: the feed reads every
 * two seconds, and a second reading moments after the first says nothing new.
 */
export const CONFIRM_SPAN_MS = 1_500;
/** Between stops for a short computer, so the memory the last one freed shows first. */
export const STOP_GAP_MS = 10_000;
/**
 * A command that never joined the line counts only from this size: a shell or a
 * waiting wrapper asked for nothing either, and stopping it would free nothing.
 */
export const UNDECLARED_MIN_BYTES = 256 * 1024 ** 2;
/** The first mate's processes are not a crew task's. */
const FIRSTMATE = "firstmate";

/** Who on this computer started what (`processRoots`), and the app's own process. */
export type CrewProcesses = {
  roots: ReadonlyMap<number, string>;
  /** Agent sessions and page servers: never signalled, though what they start may be. */
  protected: ReadonlySet<number>;
  self: number;
};

/** A run the line holds, as the stop rules read it. */
export type StopHold = {
  id: string;
  taskId: string;
  memoryBytes: number;
  /** Its group, which is its leader's process number. */
  group: number;
  /** Its leader's start. A saved hold outlives its app, and a later program may take the number. */
  started: string;
  /** Its group's processes on the last table that proved the group was still the run's. */
  followed?: ReadonlySet<string>;
  running: boolean;
  /** When the line admitted it, on the wall clock that process births are read on. */
  admitted?: number;
};

/** A process group to signal, with the identities that prove it is the one that was read. */
export type StopGroup = { group: number; members: { pid: number; started: string }[] };

/** One thing that may be stopped: a declared run, or a crew command that never joined the line. */
export type StopUnit = {
  taskId: string;
  hold?: string;
  /** The declared memory; 0 for a command that never joined. */
  askedBytes: number;
  usedBytes: number;
  born: number;
  groups: StopGroup[];
};

export type StopDecision = { why: LoadStopReason; unit: StopUnit };

/**
 * Installed memory less what is used, undefined without a figure. A Mac at
 * warning pressure counts nothing as free (`memoryUsedBytes`), so its figure
 * then says nothing about room.
 */
export function availableBytes(memory: ResourceMemory): number | undefined {
  if (memory.availableBytes === undefined && memory.memoryPressure === "warning") return undefined;
  const used = memoryUsedBytes(memory);
  return used === undefined ? undefined : memory.totalBytes - used;
}

export function computerIsShort(memory: ResourceMemory): boolean {
  if (memory.memoryPressure === "critical") return true;
  // Windows' figure alone counts the WSL machine's cache as used, so it reads short when it is not.
  if (awaitsLinux(memory)) return false;
  const available = availableBytes(memory);
  return (
    available !== undefined && available < Math.max(SHORT_BYTES, memory.totalBytes * SHORT_SHARE)
  );
}

/**
 * The processes now in a run's group, when the group is still the run's: its
 * leader with the saved start is in it, or a process followed from an earlier
 * such table. A number another program has taken holds neither.
 */
export function runMembers(
  hold: StopHold,
  rows: readonly ProcessReading[],
): Set<string> | undefined {
  const members = rows.filter((row) => !row.exited && row.group === hold.group);
  const keys = members.map((row) => `${row.pid}:${row.started}`);
  const proven =
    members.some((row) => row.pid === hold.group && row.started === hold.started) ||
    keys.some((key) => hold.followed?.has(key));
  return proven ? new Set(keys) : undefined;
}

/** The groups no signal may reach: any holding the app, a parent of it, or a protected root. */
function forbiddenGroups(
  rows: readonly ProcessReading[],
  byPid: ReadonlyMap<number, ProcessReading>,
  crew: CrewProcesses,
): Set<number> {
  const forbidden = new Set<number>([0, 1]);
  const pids = new Set<number>([1, ...crew.protected]);
  for (let at = crew.self; at > 0 && !pids.has(at); at = byPid.get(at)?.parent ?? 0) pids.add(at);
  pids.add(crew.self);
  for (const row of rows) if (pids.has(row.pid)) forbidden.add(row.group);
  return forbidden;
}

/**
 * The crew task that started a program: the nearest parent the app registered
 * as a task's root, or the nearest one inside a declared run's group. A program
 * whose line of parents is broken is nobody's: working in a task's folder is
 * not enough, since the captain's own programs can do that.
 */
function ownerOf(
  row: ProcessReading,
  byPid: ReadonlyMap<number, ProcessReading>,
  heldGroups: ReadonlyMap<number, StopHold>,
  crew: CrewProcesses,
): string | undefined {
  const seen = new Set<number>();
  for (
    let at: ProcessReading | undefined = row;
    at && !seen.has(at.pid) && at.pid !== crew.self;
    at = byPid.get(at.parent)
  ) {
    seen.add(at.pid);
    const owner = heldGroups.get(at.group)?.taskId ?? crew.roots.get(at.pid);
    if (owner) return owner === FIRSTMATE ? undefined : owner;
  }
  return undefined;
}

/**
 * Every running run and every crew command on this table. A group a command
 * starts inside its own tree counts with it; a declared run is always its own.
 */
export function stopUnits(
  rows: readonly ProcessReading[],
  holds: readonly StopHold[],
  crew: CrewProcesses,
): StopUnit[] {
  const living = rows.filter((row) => !row.exited);
  const byPid = new Map(living.map((row) => [row.pid, row]));
  const forbidden = forbiddenGroups(rows, byPid, crew);
  const heldGroups = new Map(
    holds.filter((hold) => runMembers(hold, rows)).map((hold) => [hold.group, hold]),
  );
  const members = new Map<number, ProcessReading[]>();
  for (const row of living) {
    const group = members.get(row.group);
    if (group) group.push(row);
    else members.set(row.group, [row]);
  }
  // Each group that may be signalled, with the one task every member belongs to.
  const owners = new Map<number, string>();
  for (const [group, all] of members) {
    if (forbidden.has(group)) continue;
    const held = heldGroups.get(group);
    if (held) {
      if (held.running) owners.set(group, held.taskId);
      continue;
    }
    const [first, ...others] = all.map((row) => ownerOf(row, byPid, heldGroups, crew));
    if (first && others.every((owner) => owner === first)) owners.set(group, first);
  }
  const unitOf = (group: number): number => {
    const seen = new Set<number>();
    let at = group;
    while (!heldGroups.has(at) && !seen.has(at)) {
      seen.add(at);
      const leader = byPid.get(at);
      const parent = leader && byPid.get(leader.parent)?.group;
      if (parent === undefined || parent === at || owners.get(parent) !== owners.get(at)) break;
      at = parent;
    }
    return at;
  };
  const grouped = new Map<number, number[]>();
  for (const group of owners.keys()) {
    const unit = unitOf(group);
    grouped.set(unit, [...(grouped.get(unit) ?? []), group]);
  }
  return [...grouped].flatMap(([unit, groups]) => {
    const taskId = owners.get(unit);
    if (!taskId) return [];
    const held = heldGroups.get(unit);
    const all = groups.flatMap((group) => members.get(group) ?? []);
    const usedBytes = all.reduce((sum, row) => sum + row.residentBytes, 0);
    if (!held && usedBytes < UNDECLARED_MIN_BYTES) return [];
    return [
      {
        taskId,
        ...(held ? { hold: held.id } : {}),
        askedBytes: held?.memoryBytes ?? 0,
        usedBytes,
        born:
          held?.admitted ??
          byPid.get(unit)?.bornMs ??
          Math.max(0, ...all.map((row) => row.bornMs ?? 0)),
        groups: [unit, ...groups.filter((group) => group !== unit)].flatMap((group) => {
          const rows = members.get(group);
          return rows
            ? [{ group, members: rows.map(({ pid, started }) => ({ pid, started })) }]
            : [];
        }),
      },
    ];
  });
}

/**
 * Which unit a short computer stops: the task furthest over what it asked for
 * loses its largest; with no task over, the newest goes.
 */
export function pickForShortage(
  units: readonly StopUnit[],
  holds: readonly StopHold[],
): StopUnit | undefined {
  const excess = new Map<string, number>();
  for (const unit of units)
    excess.set(unit.taskId, (excess.get(unit.taskId) ?? 0) + unit.usedBytes);
  for (const hold of holds) {
    const used = excess.get(hold.taskId);
    if (hold.running && used !== undefined) excess.set(hold.taskId, used - hold.memoryBytes);
  }
  const [over] = [...excess].filter(([, bytes]) => bytes > 0).sort((a, b) => b[1] - a[1]);
  return over
    ? units.filter((unit) => unit.taskId === over[0]).sort((a, b) => b.usedBytes - a.usedBytes)[0]
    : [...units].sort((a, b) => b.born - a.born)[0];
}

export type StopReading = {
  /** When its table was read, on the line's monotonic clock. */
  at: number;
  memory: ResourceMemory;
  rows: readonly ProcessReading[];
  holds: readonly StopHold[];
  crew: CrewProcesses;
  /** Holds already being stopped or cancelled. */
  leaving: ReadonlySet<string>;
  /** Groups already being stopped. */
  stopping: ReadonlySet<number>;
};

/**
 * The two limits over successive readings. It keeps only how long each has
 * held, so a restart, a gap or an old reading starts the count again.
 */
export class StopRules {
  private readonly over = new Map<string, number>();
  private short: number | undefined;
  private stopped = -Infinity;
  private last = -Infinity;

  read(reading: StopReading): StopDecision[] {
    const { at } = reading;
    const holds = reading.holds.filter((hold) => runMembers(hold, reading.rows));
    if (at <= this.last) return [];
    if (at - this.last > RESOURCE_MAX_AGE_MS) this.forget();
    this.last = at;
    const decisions: StopDecision[] = [];
    const short = computerIsShort(reading.memory);
    if (!short) this.short = undefined;
    else this.short ??= at;
    if (!short && !holds.some((hold) => hold.running)) {
      this.over.clear();
      return decisions;
    }
    const units = stopUnits(reading.rows, holds, reading.crew).filter(
      (unit) =>
        !(unit.hold !== undefined && reading.leaving.has(unit.hold)) &&
        !unit.groups.some(({ group }) => reading.stopping.has(group)),
    );
    // A run's own processes are its group and what that group started in groups of their own.
    const grown = units.filter(
      (unit) => unit.hold !== undefined && unit.usedBytes > unit.askedBytes + RUN_LIMIT_BYTES,
    );
    for (const id of this.over.keys())
      if (!grown.some((unit) => unit.hold === id)) this.over.delete(id);
    for (const unit of grown) {
      const id = unit.hold as string;
      const since = this.over.get(id);
      if (since === undefined) this.over.set(id, at);
      else if (at - since >= CONFIRM_SPAN_MS) {
        decisions.push({ why: "over-ask", unit });
        this.over.delete(id);
      }
    }
    if (decisions.length) this.stopped = at;
    else if (
      this.short !== undefined &&
      at - this.short >= CONFIRM_SPAN_MS &&
      at - this.stopped >= STOP_GAP_MS
    ) {
      const unit = pickForShortage(units, holds);
      if (unit) {
        decisions.push({ why: "memory-short", unit });
        this.stopped = at;
      }
    }
    return decisions;
  }

  /** A reading that proves nothing, such as one without a process table. */
  forget(): void {
    this.over.clear();
    this.short = undefined;
  }
}
