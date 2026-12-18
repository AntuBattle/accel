import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { z } from "zod";
import type { CoreServices } from "../coreServices";
import type { CoreDispatch } from "../dispatcher";
import type { CoreEventBus } from "../events";
import { loopbackCaller } from "../placed/loopbackCaller";
import { type AgentRow, agentsOf, paneAgents } from "./agents";
import { HerdrCli, type HerdrRun } from "./cli";
import { PaneDoor } from "./door";
import { HerdrMirror } from "./mirror";
import type { HerdrOwnedStore } from "./port";

/** What the app gives the core to show its agents in Herdr: set only on a computer where Herdr runs. */
export type HerdrStart = {
  /** Where `herdr` is. */
  program: string;
  /** The pane command (`resources/axi-bin/accel-herdr-pane`). */
  launcher: string;
  /** A Herdr session by name; absent, the person's default one. */
  session?: string;
  /** The environment `herdr` runs in (`hostEnv()`). */
  env: NodeJS.ProcessEnv;
};

/** The changes the agents' list follows: a task's start, state or close, a card, the first mate's turn. */
const FOLLOWED = new Set(["inf:tasks", "inf:tasks:delta", "inf:cards", "inf:event"]);
const SETTLE_MS = 300;
/** Herdr restarted behind the mirror's back is found within this many milliseconds. */
const HEARTBEAT_MS = 15_000;

/** The pane's command line: the launcher, the address and the key file are typed into the person's shell, so neither may hold a quote or a control character. */
export function viewCommandFor(launcher: string, address: string, keyFile: string): string | null {
  const plain = (word: string) =>
    [...word].every((char) => {
      const code = char.charCodeAt(0);
      return code > 0x1f && code !== 0x7f && char !== "'" && char !== '"' && char !== "\\";
    });
  if (![launcher, address, keyFile].every(plain)) return null;
  // i18n-exempt: a shell command typed into a pane, read by no person
  return `env ACCEL_HERDR_ADDRESS=${address} ACCEL_HERDR_KEY='${keyFile}' '${launcher}'`;
}

const ownedSchema = z.object({
  workspaceId: z.string().nullable(),
  tabs: z.array(z.object({ id: z.string(), label: z.string() })),
});

/** What the mirror made in Herdr, kept in the app's data folder; unreadable means it made nothing. */
export function ownedStoreAt(file: string): HerdrOwnedStore {
  return {
    load: () => {
      try {
        return ownedSchema.parse(JSON.parse(readFileSync(file, "utf8")));
      } catch {
        return { workspaceId: null, tabs: [] };
      }
    },
    save: (owned) => {
      try {
        mkdirSync(join(file, ".."), { recursive: true });
        writeFileSync(`${file}.next`, JSON.stringify(owned));
        renameSync(`${file}.next`, file);
      } catch (error) {
        // i18n-exempt: a line of the app's own log, never shown
        console.info(`herdr: what was made is not kept (${error})`);
      }
    },
  };
}

function runner(start: HerdrStart): HerdrRun {
  return (args) =>
    new Promise((resolve) => {
      execFile(
        start.program,
        args,
        { env: start.env, timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
        (error, out, err) => {
          const code =
            error === null
              ? 0
              : typeof error.code === "number"
                ? error.code
                : error.killed
                  ? 124
                  : 1;
          resolve({ code, out: String(out), err: String(err) });
        },
      );
    });
}

/**
 * Shows every Accel agent on this computer in Herdr while the core runs
 * (docs/herdr.md). `stop` releases and closes every pane.
 */
export async function startHerdr(input: {
  start: HerdrStart;
  services: CoreServices;
  dispatch: CoreDispatch;
  events: CoreEventBus;
}): Promise<{ stop: () => Promise<void> }> {
  const { start, services, dispatch, events } = input;
  let agents: readonly AgentRow[] = [];
  const door = new PaneDoor(
    join(services.paths.userData, "herdr-panes"),
    paneAgents(dispatch, () => agents),
    async (ends) => {
      const groups = services.shellGroups;
      const reading = await loopbackCaller(ends, {
        appPid: process.pid,
        ...(groups ? { shells: (group: number) => groups.of(group) } : {}),
      });
      if (reading.status === "checked") return reading.crew ? m.herdrPaneCrewRefused() : undefined;
      return reading.status === "unreadable" ? m.herdrPaneCallerUnread() : undefined;
    },
  );
  await door.open();
  const mirror = new HerdrMirror({
    port: new HerdrCli(runner(start), start.session),
    store: ownedStoreAt(join(services.paths.userData, "herdr-mirror.json")),
    viewCommand: (name) => {
      const grant = door.grant(name);
      return viewCommandFor(start.launcher, grant.address, grant.keyFile);
    },
    forget: (name) => door.revoke(name),
    log: (line) => console.info(line),
  });
  const refresh = () => {
    agents = agentsOf(services);
    return mirror.update(agents);
  };
  let settle: ReturnType<typeof setTimeout> | undefined;
  const stopFollowing = events.subscribe((channel, payload) => {
    if (!FOLLOWED.has(channel)) return;
    // The first mate's turn is the one thing the busy flag changes on.
    if (channel === "inf:event" && (payload as { type?: string }).type !== "firstmate_state")
      return;
    settle ??= setTimeout(() => {
      settle = undefined;
      void refresh();
    }, SETTLE_MS);
  });
  const beat = setInterval(() => void mirror.resync(), HEARTBEAT_MS);
  beat.unref();
  void refresh();
  return {
    stop: async () => {
      stopFollowing();
      clearInterval(beat);
      if (settle) clearTimeout(settle);
      await mirror.quit();
      door.close();
    },
  };
}
