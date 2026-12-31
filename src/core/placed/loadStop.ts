import type { LoadStopReason } from "@shared/load";
import { RESOURCE_MAX_AGE_MS, type ResourceMemory } from "@shared/resources";
import { awaitsLinux, memoryUsedBytes } from "./memoryUsed";
import type { ProcessReading } from "./processResources";

/**
 * When a memory limit is crossed, and by what (docs/heavy-runs.md, "A memory
 * warning"). Pure: it reads one process table and answers what the warning
 * names. Nothing is signalled unless the person chooses to stop one of its runs.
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
/** How far back a warning looks to say how fast a run grew. */
export const GROWTH_SPAN_MS = 60_000;
/**
 * A command that never joined the line counts only from this size: a shell or a
 * waiting wrapper asked for nothing either, and stopping it would free nothing.
 */
export const UNDECLARED_MIN_BYTES = 256 * 1024 ** 2;
/** The first mate's processes are not a crew task's. */
const FIRSTMATE = "firstmate";

/** The journal's words for why the person stopped a run. */
export const STOP_JOURNAL_WHY: Record<LoadStopReason, string> = {
  // i18n-exempt: a journal line for reading later, never shown in the window
  "over-ask":
    "the person stopped it: its processes used more than the run limit over what it declared",
  // i18n-exempt: a journal line for reading later, never shown in the window
  "memory-short": "the person stopped it: the computer's memory ran short",
};

/** Who on this computer started what (`processRoots`), and the app's own process. */
export type CrewProcesses = {
  roots: ReadonlyMap<number, string>;
  /** Agent sessions and page servers: never signalled, though what they start may be. */
  protected: ReadonlySet<number>;
  self: number;
};

/** A run the line holds, as the limits read it. */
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

/** A stop the person chose, with the limit the unit was past. */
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

/** Below this much available memory the computer counts as short. */
export function shortFloorBytes(totalBytes: number): number {
  return Math.max(SHORT_BYTES, totalBytes * SHORT_SHARE);
}

export function computerIsShort(memory: ResourceMemory): boolean {
  if (memory.memoryPressure === "critical") return true;
  // Windows' figure alone counts the WSL machine's cache as used, so it reads short when it is not.
  if (awaitsLinux(memory)) return false;
  const available = availableBytes(memory);
  return available !== undefined && available < shortFloorBytes(memory.totalBytes);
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
 * What a stop names a unit by: its run's id, or the identity of one of its
 * programs, which a later program that takes the number does not have.
 */
export function unitKey(unit: StopUnit): string {
  if (unit.hold !== undefined) return unit.hold;
  const [first] = unit.groups;
  const leader = first?.members.find((member) => member.pid === first.group) ?? first?.members[0];
  return `${leader?.pid}:${leader?.started}`;
}

export function unitNamed(units: readonly StopUnit[], key: string): StopUnit | undefined {
  return units.find(
    (unit) =>
      unit.hold === key ||
      unit.groups.some(({ members }) =>
        members.some((member) => `${member.pid}:${member.started}` === key),
      ),
  );
}

export type LimitReading = {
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

/** What is past a limit: the crew's units, those over their declaration first. */
export type MemoryCrossing = {
  short: boolean;
  units: (StopUnit & { over: boolean; grownBytes: number; grownMs: number })[];
};

/**
 * The two limits over successive readings. It keeps only how long each has
 * held and each unit's recent sizes, so a restart, a gap or an old reading
 * starts both again.
 */
export class LimitRules {
  private readonly over = new Map<string, number>();
  private readonly sizes = new Map<string, { at: number; bytes: number }[]>();
  private short: number | undefined;
  private last = -Infinity;

  read(reading: LimitReading): MemoryCrossing | undefined {
    const { at } = reading;
    if (at - this.last > RESOURCE_MAX_AGE_MS) this.forget();
    this.last = Math.max(this.last, at);
    const holds = reading.holds.filter((hold) => runMembers(hold, reading.rows));
    const short = computerIsShort(reading.memory);
    if (!short) this.short = undefined;
    else this.short ??= at;
    if (!short && !holds.some((hold) => hold.running)) {
      this.over.clear();
      this.sizes.clear();
      return undefined;
    }
    const units = stopUnits(reading.rows, holds, reading.crew).filter(
      (unit) =>
        !(unit.hold !== undefined && reading.leaving.has(unit.hold)) &&
        !unit.groups.some(({ group }) => reading.stopping.has(group)),
    );
    const grown = new Map<string, { grownBytes: number; grownMs: number }>();
    for (const unit of units) {
      const key = unitKey(unit);
      const sizes = (this.sizes.get(key) ?? []).filter((size) => at - size.at <= GROWTH_SPAN_MS);
      sizes.push({ at, bytes: unit.usedBytes });
      this.sizes.set(key, sizes);
      const [first] = sizes;
      grown.set(key, {
        grownBytes: unit.usedBytes - (first?.bytes ?? unit.usedBytes),
        grownMs: Math.round(at - (first?.at ?? at)),
      });
    }
    for (const key of this.sizes.keys()) if (!grown.has(key)) this.sizes.delete(key);
    // A run's own processes are its group and what that group started in groups of their own.
    const past = new Set(
      units.flatMap((unit) =>
        unit.hold !== undefined && unit.usedBytes > unit.askedBytes + RUN_LIMIT_BYTES
          ? [unit.hold]
          : [],
      ),
    );
    for (const id of this.over.keys()) if (!past.has(id)) this.over.delete(id);
    for (const id of past) if (!this.over.has(id)) this.over.set(id, at);
    const confirmed = (since: number | undefined) =>
      since !== undefined && at - since >= CONFIRM_SPAN_MS;
    const shortNow = confirmed(this.short);
    const named = units.map((unit) => ({
      ...unit,
      over: unit.hold !== undefined && confirmed(this.over.get(unit.hold)),
      ...(grown.get(unitKey(unit)) ?? { grownBytes: 0, grownMs: 0 }),
    }));
    if (!shortNow && !named.some((unit) => unit.over)) return undefined;
    return {
      short: shortNow,
      units: named.sort((a, b) => Number(b.over) - Number(a.over) || b.usedBytes - a.usedBytes),
    };
  }

  /** A reading that proves nothing, such as one without a process table. */
  forget(): void {
    this.over.clear();
    this.sizes.clear();
    this.short = undefined;
    this.last = -Infinity;
  }
}
