import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { launchApp } from "./launch";
import { pressWindowKey } from "./windowKeys";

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
 * whose workspace list shows Accel's; the first mate has one pane in the
 * Accel workspace, reporting `accel`; Full screen fills the window; Close
 * ends only the client, so Herdr still answers and still holds the pane.
 * Data: a throwaway home, in which Herdr runs its own session (`accel-test`)
 * and its own server, which the journey stops; the person's Herdr is never
 * reached. Completion: Herdr's own answers and the card's own marks.
 * Platform: Linux and macOS with `herdr` on the path; elsewhere it skips.
 * Shared resources: none.
 */

const run = promisify(execFile);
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
    run(program, ["--session", SESSION, ...args], { env: { ...process.env, HOME: home } });
  try {
    // The journey's own Herdr server, under the journey's own home.
    const started = await launchApp({
      env: { INFINITARY_HERDR: program, INFINITARY_HERDR_SESSION: SESSION },
      prepareHome: (dir) => {
        home = dir;
        spawn(program, ["--session", SESSION, "server"], {
          env: { ...process.env, HOME: dir },
          detached: true,
          stdio: "ignore",
        }).unref();
      },
    });
    launched = started;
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
    const tabs = JSON.parse((await herdr("tab", "list")).stdout).result.tabs as { label: string }[];
    expect(tabs.map((tab) => tab.label)).toEqual(["first mate"]);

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
    await expect(page.getByText(m.refuseHerdrNotInstalled())).toBeVisible();
  } finally {
    await launched.close();
  }
});
