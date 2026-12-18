import { FIRSTMATE_SESSION_ID } from "@shared/observe";
import { describe, expect, it } from "vitest";
import { inCrewShell } from "./loopbackCaller";
import type { ProcessReading } from "./processResources";
import { shellGroupsOf } from "./shellGroups";

/**
 * Formal-verification rule of INA-5's first-mate shell, as one sentence:
 * every program the first mate's shell started, or left running after that
 * shell ended, reads as the crew's at the `accel-axi` door for as long as
 * Accel runs, whatever tasks open or close meanwhile; only a program that
 * took the group's number after the shell ended, and leads a group of its
 * own, reads as someone else's (docs/axi-commands.md, "Never the crew's").
 *
 * Bounded check: every combination of how the system names the group
 * (three kinds), how far the shell has got (running or ended), what holds
 * the leader's number now (the shell, nothing, a zombie or another program),
 * and what the home heard of tasks (none, or every task and the first mate
 * itself closing or being removed), 2 x 4 x 3 x 2 cases up to the one
 * program in the group and one other program in another group.
 * The expected answer is typed from the case, never from `inCrewShell`.
 */

const SHELL = 41_000;
const LEFT_RUNNING = 41_005;
const ELSEWHERE = 52_000;

type Naming = "posix-no-stamp" | "posix-stamp" | "windows-job";
type Leader = "shell" | "gone" | "zombie" | "another-program";

const NAMINGS: Naming[] = ["posix-no-stamp", "posix-stamp", "windows-job"];
const LEADERS: Leader[] = ["shell", "gone", "zombie", "another-program"];

function row(pid: number, over: Partial<ProcessReading>): ProcessReading {
  return { pid, parent: 1, group: pid, started: "t0", residentBytes: 1, ...over };
}

function tableFor(naming: Naming, leader: Leader): Map<number, ProcessReading> {
  const born = leader === "another-program" ? "t2" : "t1";
  const rows: ProcessReading[] = [
    row(1, {}),
    // What the shell left running: adopted by the system once the shell ended.
    row(LEFT_RUNNING, {
      parent: leader === "shell" ? SHELL : 1,
      group: SHELL,
      started: "t1",
      ...(naming === "windows-job" ? { groupStarted: born } : {}),
    }),
    row(ELSEWHERE, { started: "t3" }),
  ];
  if (leader === "shell" || leader === "zombie" || leader === "another-program")
    rows.push(
      row(SHELL, {
        started: born,
        ...(leader === "zombie" ? { exited: true } : {}),
      }),
    );
  return new Map(rows.map((entry) => [entry.pid, entry]));
}

describe("the first mate's shell groups at the door", () => {
  for (const naming of NAMINGS)
    for (const leader of LEADERS)
      for (const shellEnded of [false, true])
        for (const tasksChanged of [false, true]) {
          // A shell still running leads its own group; the other leaders exist only once it ended.
          if ((leader === "shell") !== !shellEnded) continue;
          const name = `${naming}, leader ${leader}, ${shellEnded ? "ended" : "running"}, ${tasksChanged ? "tasks closed" : "tasks open"}`;
          it(name, () => {
            let changed: (event: { taskIds: string[]; removed: string[] }) => void = () => {};
            const groups = shellGroupsOf({
              get: () => undefined,
              onChange: (listener) => {
                changed = listener as typeof changed;
                return () => {};
              },
            });
            const ended = groups.add(
              SHELL,
              FIRSTMATE_SESSION_ID,
              naming === "posix-no-stamp" ? undefined : "t1",
            );
            if (shellEnded) ended();
            if (tasksChanged)
              changed({ taskIds: [FIRSTMATE_SESSION_ID, "t-1"], removed: [FIRSTMATE_SESSION_ID] });
            const byPid = tableFor(naming, leader);
            const program = byPid.get(LEFT_RUNNING) as ProcessReading;
            const ours = leader !== "another-program";
            expect(inCrewShell(program, byPid, (group) => groups.of(group))).toBe(ours);
            // A program in a group nobody here started is never the crew's.
            expect(
              inCrewShell(byPid.get(ELSEWHERE) as ProcessReading, byPid, (group) =>
                groups.of(group),
              ),
            ).toBe(false);
          });
        }
});
