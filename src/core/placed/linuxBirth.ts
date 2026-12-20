import { readFileSync } from "node:fs";

/** The prefix that tells a Linux birth from a Windows one (`windowsBirth`) in a run's note. */
const LINUX_BIRTH = "linux:";

/**
 * The start time of the process `pid`, in clock ticks since this computer
 * booted, as proc(5) keeps it in field 22 of its stat file: the field after
 * the program's name, which may hold spaces and parentheses, so it is read
 * from the last closing parenthesis. Null where the process is not readable.
 */
function startTicks(pid: number, proc: string): { ticks: string } | "gone" | null {
  let stat: string;
  try {
    stat = readFileSync(`${proc}/${pid}/stat`, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ESRCH" ? "gone" : null;
  }
  // Fields 3 onward follow the name, so field 22 is the 20th of them.
  const ticks = stat
    .slice(stat.lastIndexOf(")") + 1)
    .trim()
    .split(" ")[19];
  return ticks && /^\d+$/.test(ticks) ? { ticks } : null;
}

function bootId(proc: string): string | null {
  try {
    return readFileSync(`${proc}/sys/kernel/random/boot_id`, "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * The birth of the process `pid` on Linux: this boot's own id and the
 * process's start time since that boot, which together no later program
 * under the same number shares, even one started after a reboot at the
 * same tick. Null where either cannot be read.
 */
export function linuxBirth(pid: number, proc = "/proc"): string | null {
  const started = startTicks(pid, proc);
  const boot = bootId(proc);
  return started && started !== "gone" && boot ? `${LINUX_BIRTH}${boot}:${started.ticks}` : null;
}

/** Whether `birth` is one this module wrote. */
export function isLinuxBirth(birth: string): boolean {
  return birth.startsWith(LINUX_BIRTH);
}

/**
 * Whether the program under `pid` is still the one born at `birth`: false
 * once no program holds the number or another does, null where its start
 * cannot be read.
 */
export function linuxRunHolds(pid: number, birth: string, proc = "/proc"): boolean | null {
  const started = startTicks(pid, proc);
  if (started === "gone") return false;
  const boot = bootId(proc);
  if (!started || !boot) return null;
  return `${LINUX_BIRTH}${boot}:${started.ticks}` === birth;
}
