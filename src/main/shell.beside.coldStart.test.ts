import { describe, expect, it } from "vitest";
import { besideShell, commandRun, JOINED } from "../../tests/helpers/besideShell";
import { stopEachTest } from "../../tests/helpers/shellStandIns";

/**
 * A window that started its command at the first start after a reboot, while the service manager
 * is still bringing the command up (a slow boot, docs/run.md, "The window starts it"): it says the
 * first mate is starting, never that it stopped, for as long as the service manager holds the run
 * starting. The captain's report: "it hasn't started yet, but it says there is no backend started."
 */

stopEachTest();

/** The notice over the window, if any: only the first mate's own computer's window carries one. */
function noticeOf(shell: { thisMac(): object }) {
  return (shell.thisMac() as { command?: unknown }).command;
}

// What a crash or power loss leaves: the last run noted itself and never wrote its stop.
const CRASHED = {
  running: false as const,
  run: null,
  lastStop: {
    pid: 2921,
    startedAt: "2026-12-20T13:16:20.000Z",
    stoppedAt: null,
    reason: "unrecorded" as const,
    exitCode: null,
    lines: [],
  },
};

// The window's wait for a start entry, shortened: the entry's own wait is 0 here, so it is the
// time the window allows the command to welcome it.
const WAIT_MS = 300;

describe("a window whose command is slow to come up", () => {
  it("says the first mate is starting while the service manager holds the run starting", async () => {
    const command = commandRun();
    let held = true;
    const at = besideShell(command.doorDir, {
      records: CRASHED,
      entry: "linux-unit",
      startedAt: Date.now(),
      starts: true,
      readyMs: WAIT_MS,
      unitStarting: async () => held,
    });
    await at.shell.start();
    await expect
      .poll(() => noticeOf(at.shell), { timeout: 5_000 })
      .toEqual({ state: "waiting", ending: "starting", byWindow: true });
    // Well past the wait, still holding: it never turns into the stopped notice.
    await new Promise((r) => setTimeout(r, WAIT_MS * 3));
    expect(noticeOf(at.shell)).toEqual({
      state: "waiting",
      ending: "starting",
      byWindow: true,
    });
    // The command notes itself and opens its door: the notice goes.
    at.command.records = { running: true, run: JOINED, lastStop: CRASHED.lastStop };
    command.open();
    await expect.poll(() => noticeOf(at.shell), { timeout: 5_000 }).toBeUndefined();
    held = false;
  });

  it("says it stopped once the service manager no longer holds the run starting", async () => {
    const command = commandRun();
    const at = besideShell(command.doorDir, {
      records: CRASHED,
      entry: "linux-unit",
      startedAt: Date.now(),
      starts: true,
      readyMs: WAIT_MS,
      unitStarting: async () => false,
    });
    await at.shell.start();
    await expect
      .poll(() => noticeOf(at.shell), { timeout: 5_000 })
      .toEqual({ state: "stopped", ending: "crashed", byWindow: true, background: "other" });
  });

  it("keeps saying stopped for a starter that cannot say", async () => {
    const command = commandRun();
    const at = besideShell(command.doorDir, {
      records: CRASHED,
      entry: "linux-unit",
      startedAt: Date.now(),
      starts: true,
      readyMs: WAIT_MS,
    });
    await at.shell.start();
    await expect
      .poll(() => noticeOf(at.shell), { timeout: 5_000 })
      .toEqual({ state: "stopped", ending: "crashed", byWindow: true, background: "other" });
  });
});
