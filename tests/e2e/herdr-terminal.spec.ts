import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { commandSearch, pressWindowKey, typeInto } from "./windowKeys";

/**
 * The Herdr terminal card and the mirror of Accel's agents in Herdr
 * (docs/herdr.md). The captain's words: "a terminal pops up in the middle of
 * the screen much like a card ... a normal terminal with Herder already
 * started and showing all the agents that are running currently", "all the
 * agents in Axl to be visible inside Herder clearly showing that they are
 * from Axl", "a full screen option and a close option just closes it since
 * Herder is always running in the background".
 *
 * The promised result: the toggle key opens a card running the real Herdr,
 * whose workspace list shows Accel's, on a server the card itself started; the
 * first mate has one pane in the Accel workspace, reporting `accel`, that
 * prints its prompt and so passes the door; Full screen fills the window; Close
 * ends only the client, so Herdr still answers and still holds the pane.
 * Data: a throwaway home, in which Herdr runs its own session (`accel-test`)
 * and a server the card starts, which the journey stops; the person's Herdr is never
 * reached. Completion: Herdr's own answers and the card's own marks.
 * Platform: Linux and macOS with `herdr` on the path; elsewhere it skips.
 * Shared resources: none.
 */

const run = promisify(execFile);

/** Herdr's socket lives under the config folder, so the journey's Herdr takes the app's own throwaway ones. */
const herdrEnv = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local", "share"),
});
const SESSION = "accel-test";

async function herdrPath(): Promise<string | undefined> {
  for (const dir of (process.env.PATH ?? "").split(":")) {
    const candidate = `${dir}/herdr`;
    if (dir && existsSync(candidate)) return candidate;
  }
  return undefined;
}

test("opens Herdr in a card, mirrors the first mate into it, and closes only the client", async () => {
  test.setTimeout(240_000);
  const program = await herdrPath();
  test.skip(!program || process.platform === "win32", "needs Herdr on a Linux or Mac path");
  if (!program) return;

  let launched: Awaited<ReturnType<typeof launchApp>> | undefined;
  let home = "";
  const herdr = (...args: string[]) =>
    run(program, ["--session", SESSION, ...args], { env: herdrEnv(home) });
  try {
    // No server runs yet: the card starts Herdr's server, apart from Accel, which the door's refusal of Accel's own programs needs.
    const started = await launchApp({
      // A short home: Herdr's client socket path must fit a Unix socket's 108 bytes.
      homeDir: scratchDir("h-"),
      withMockProvider: true,
      env: { INFINITARY_HERDR: program, INFINITARY_HERDR_SESSION: SESSION },
    });
    launched = started;
    home = started.homeDir;
    const { app, page } = started;
    await pressWindowKey(app, "`", ["control"]);
    const card = page.locator("[data-herdr-terminal]");
    await expect(card).toBeVisible({ timeout: 30_000 });

    // The first mate has one Accel pane that reports `accel`.
    await expect
      .poll(
        async () => {
          try {
            const { stdout } = await herdr("pane", "list");
            const panes = JSON.parse(stdout).result.panes as { agent?: string }[];
            return panes.filter((pane) => pane.agent === "accel").length;
          } catch {
            return -1;
          }
        },
        { timeout: 60_000 },
      )
      .toBe(1);
    // Herdr's own client opens a workspace of its own beside Accel's, which the mirror leaves alone.
    const workspaces = JSON.parse((await herdr("workspace", "list")).stdout).result.workspaces as {
      label: string;
      workspace_id: string;
    }[];
    const accel = workspaces.filter((workspace) => workspace.label === "Accel");
    expect(accel).toHaveLength(1);
    const tabs = JSON.parse(
      (await herdr("tab", "list", "--workspace", accel[0]?.workspace_id ?? "")).stdout,
    ).result.tabs as { label: string }[];
    expect(tabs.map((tab) => tab.label)).toEqual([m.crewmateFirstmate()]);
    // The pane's own command passed the door: it shows the prompt, not a refusal or an ended agent.
    const accelPane = (
      JSON.parse((await herdr("pane", "list")).stdout).result.panes as {
        agent?: string;
        pane_id: string;
      }[]
    ).find((pane) => pane.agent === "accel");
    await expect
      .poll(async () => (await herdr("pane", "read", accelPane?.pane_id ?? "")).stdout, {
        timeout: 30_000,
      })
      .toContain(m.herdrPanePrompt());
    const shown = (await herdr("pane", "read", accelPane?.pane_id ?? "")).stdout;
    expect(shown).not.toContain(m.herdrPaneClosed());
    expect(shown).not.toContain(m.herdrPaneCrewRefused());
    // A line typed in the pane reaches the first mate, and the stand-in's answer, whichever words it picks, comes back through the held stream.
    const asked = "where are the crew right now";
    await herdr("pane", "run", accelPane?.pane_id ?? "", asked);
    await expect
      .poll(() => started.mockProvider?.requestBodies().some((body) => body.includes(asked)), {
        timeout: 60_000,
      })
      .toBe(true);
    await expect
      .poll(async () => (await herdr("pane", "read", accelPane?.pane_id ?? "")).stdout, {
        timeout: 60_000,
      })
      .toMatch(new RegExp(`> ${asked}\\n● \\S`));
    const others = workspaces.filter((workspace) => workspace.label !== "Accel");
    expect(others.length).toBeGreaterThan(0);

    // The terminal draws Herdr itself: its sidebar names the Accel workspace.
    await expect(card).toContainText("Accel", { timeout: 30_000 });

    const fullScreen = page.locator("[data-herdr-full-screen]");
    await expect(fullScreen).toHaveAttribute("data-herdr-full-screen", "maximize");
    await fullScreen.click();
    await expect(fullScreen).toHaveAttribute("data-herdr-full-screen", "restore");

    await page.locator("[data-herdr-close]").click();
    await expect(card).toBeHidden();
    // Herdr and the agent's pane run on after the client ends.
    const after = JSON.parse((await herdr("pane", "list")).stdout).result.panes as {
      agent?: string;
    }[];
    expect(after.filter((pane) => pane.agent === "accel")).toHaveLength(1);
    const kept = JSON.parse((await herdr("workspace", "list")).stdout).result.workspaces as {
      workspace_id: string;
    }[];
    for (const other of others)
      expect(kept.map((workspace) => workspace.workspace_id)).toContain(other.workspace_id);

    // The toggle opens it again, and a second press puts it away.
    await pressWindowKey(app, "`", ["control"]);
    await expect(card).toBeVisible();
    await pressWindowKey(app, "`", ["control"]);
    await expect(card).toBeHidden();
  } finally {
    await launched?.close();
    if (home) await herdr("server", "stop").catch(() => {});
  }
});

test("hides the terminal button and refuses the command when Herdr is not installed", async () => {
  const launched = await launchApp({ env: { INFINITARY_HERDR: "none" } });
  try {
    const { app, page } = launched;
    await expect(page.locator("[data-topbar-actions]")).toBeVisible();
    await expect(page.getByRole("button", { name: m.herdrTerminalOpen() })).toHaveCount(0);
    await pressWindowKey(app, "`", ["control"]);
    await expect(page.locator("[data-herdr-terminal]")).toHaveCount(0);
    const search = commandSearch(page);
    await pressWindowKey(app, "k", ["meta"]);
    await typeInto(search.field, m.commandTerminalHerdr());
    const row = search.row("terminal.herdr");
    await expect(row).toHaveAttribute("aria-disabled", "true");
    await expect(row).toContainText(m.refuseHerdrNotInstalled());
  } finally {
    await launched.close();
  }
});
