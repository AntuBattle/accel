import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { isLinuxBirth, linuxBirth, linuxRunHolds } from "./linuxBirth";

/**
 * Who holds a process number on Linux, from /proc (docs/run.md): a note a crash or reboot left must
 * not read as a command because another program took its number. The captain's report: the window
 * said nothing started after a reboot.
 */

/** A /proc as proc(5) writes it: a program whose name holds spaces and a parenthesis, and a boot. */
function proc(entries: { pid: number; ticks: number }[], boot = "9f1c6a52-0000-4000-8000-000000000001") {
  const root = scratchDir("infinitary-proc-");
  mkdirSync(join(root, "sys/kernel/random"), { recursive: true });
  writeFileSync(join(root, "sys/kernel/random/boot_id"), `${boot}\n`);
  for (const { pid, ticks } of entries) {
    mkdirSync(join(root, String(pid)));
    // Fields 3..21 are state and 18 more; start time (field 22) follows them.
    const quiet = Array.from({ length: 18 }, () => "0").join(" ");
    writeFileSync(join(root, String(pid), "stat"), `${pid} (a b) c) S ${quiet} ${ticks} 123 456\n`);
  }
  return root;
}

describe("a Linux run's birth", () => {
  it("is the boot and start time of its process, read past a name with spaces and parentheses", () => {
    const root = proc([{ pid: 2921, ticks: 8123 }]);
    expect(linuxBirth(2921, root)).toBe("linux:9f1c6a52-0000-4000-8000-000000000001:8123");
    expect(isLinuxBirth("linux:x:1")).toBe(true);
    expect(isLinuxBirth("2026-12-20T13:16:20.000Z")).toBe(false);
  });

  it("holds for the program born then and not for another that took its number", () => {
    const before = proc([{ pid: 2921, ticks: 8123 }]);
    const birth = linuxBirth(2921, before) as string;
    // Same boot, the number given to a program started later.
    expect(linuxRunHolds(2921, birth, proc([{ pid: 2921, ticks: 91_000 }]))).toBe(false);
    // The next boot, even at the very same tick.
    expect(
      linuxRunHolds(2921, birth, proc([{ pid: 2921, ticks: 8123 }], "0b7e0a00-0000-4000-8000-000000000002")),
    ).toBe(false);
    expect(linuxRunHolds(2921, birth, before)).toBe(true);
  });

  it("says no once no program holds the number, and nothing where the start cannot be read", () => {
    const root = proc([{ pid: 2921, ticks: 8123 }]);
    const birth = linuxBirth(2921, root) as string;
    expect(linuxRunHolds(4000, birth, root)).toBe(false);
    writeFileSync(join(root, "2921/stat"), "garbled");
    expect(linuxRunHolds(2921, birth, root)).toBeNull();
  });

  it("reads a real process of this computer's /proc", async () => {
    const child = spawn("sleep", ["30"], { stdio: "ignore" });
    try {
      const birth = linuxBirth(child.pid as number);
      expect(birth).toMatch(/^linux:[0-9a-f-]+:\d+$/);
      expect(linuxRunHolds(child.pid as number, birth as string)).toBe(true);
    } finally {
      child.kill("SIGKILL");
    }
  });
});
