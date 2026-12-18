import { join } from "node:path";
import type { HerdrStart } from "@core/herdr";
import { hostEnv } from "@core/hostEnv";
import { hostPlatform } from "@core/platform";
import { findOnPath } from "@core/userBin";
import { HERDR_PROGRAM, HERDR_SESSION_ENV, herdrSystemSupported } from "@shared/herdr";
import { app } from "electron";
import { type HerdrTerminalProgram, withoutHerdrVariables } from "./herdrTerminal";

/** A run that must never reach the person's own Herdr names `none` here (tests/e2e/launch.ts). */
export const HERDR_PROGRAM_ENV = "INFINITARY_HERDR";

/**
 * The Herdr program on this computer, or null: where the program is not
 * supported (docs/herdr.md), when the run names none, or when no `herdr` is on
 * the person's search path. The run's own setting names another program and
 * session, which a journey uses to join its own session, never the person's;
 * a packaged app ignores both.
 */
export function herdrProgram(): HerdrTerminalProgram | null {
  if (!herdrSystemSupported(hostPlatform())) return null;
  const env = withoutHerdrVariables(hostEnv());
  // A packaged app ignores both: only a development or test run may stand in.
  const named = app.isPackaged ? undefined : process.env[HERDR_PROGRAM_ENV]?.trim();
  if (named === "none") return null;
  const program = named || findOnPath(HERDR_PROGRAM, env);
  if (!program) return null;
  const session = app.isPackaged ? undefined : process.env[HERDR_SESSION_ENV]?.trim();
  return { program, ...(session ? { session } : {}), env };
}

/** What the core mirrors this computer's agents through, or undefined with no Herdr to mirror into. */
export function herdrStart(): HerdrStart | undefined {
  const found = herdrProgram();
  if (!found) return undefined;
  const folder = app.isPackaged
    ? join(process.resourcesPath, "axi-bin")
    : join(app.getAppPath(), "resources", "axi-bin");
  return {
    program: found.program,
    launcher: join(folder, "accel-herdr-pane"),
    ...(found.session ? { session: found.session } : {}),
    env: found.env,
  };
}

/** The core option that shows Accel's agents in Herdr: set only where Herdr is installed. */
export function herdrOption(): { herdr?: HerdrStart } {
  const start = herdrStart();
  return start ? { herdr: start } : {};
}
