import { symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { RUN_MARKER } from "../../src/main/runCommand";

/**
 * The records a crashed run leaves in a data folder: its note and Chromium's lock link.
 * @journey-area src/main/runCommand.ts
 * @journey-area src/core/placed/linuxBirth.ts
 */

/** A note and lock of a run that ended without taking them away, naming `pid` as the run's process. */
export function plantRunNote(
  userDataDir: string,
  note: { pid: number; startedAt: string; birth: string },
): void {
  writeFileSync(join(userDataDir, RUN_MARKER), JSON.stringify(note));
  symlinkSync(`${hostname()}-${note.pid}`, join(userDataDir, "SingletonLock"));
}
