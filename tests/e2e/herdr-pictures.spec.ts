import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { windowShot } from "./pictures";
import { pressWindowKey } from "./windowKeys";

const run = promisify(execFile);
const herdrEnv = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local", "share"),
});
const OUT = process.env.HERDR_PICTURES ?? "";
const SIZE = { width: 1280, height: 800 };

function herdrPath() {
  for (const dir of (process.env.PATH ?? "").split(":"))
    if (dir && existsSync(`${dir}/herdr`)) return `${dir}/herdr`;
  return undefined;
}

test("pictures", async () => {
  test.setTimeout(300_000);
  const program = herdrPath();
  if (!program || !OUT) return;
  const before = await launchApp({ env: { INFINITARY_HERDR: "none" } });
  try {
    await resizeWindow(before.app, before.page, SIZE);
    await expect(before.page.locator("[data-topbar-actions]")).toBeVisible();
    await windowShot(before.page, `${OUT}/topbar-before.png`);
  } finally {
    await before.close();
  }
  const started = await launchApp({
    homeDir: scratchDir("h-"),
    env: { INFINITARY_HERDR: program, INFINITARY_HERDR_SESSION: "accel-test" },
  });
  const home = started.homeDir;
  const herdr = (...args: string[]) =>
    run(program, ["--session", "accel-test", ...args], { env: herdrEnv(home) });
  try {
    spawn(program, ["--session", "accel-test", "server"], {
      env: herdrEnv(home),
      detached: true,
      stdio: "ignore",
    }).unref();
    const { app, page } = started;
    await expect
      .poll(() =>
        herdr("workspace", "list").then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    await resizeWindow(app, page, SIZE);
    await expect(page.locator("[data-topbar-actions]")).toBeVisible();
    await windowShot(page, `${OUT}/topbar-after.png`);
    await pressWindowKey(app, "`", ["control"]);
    const card = page.locator("[data-herdr-terminal]");
    await expect(card).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(12000);
    await windowShot(page, `${OUT}/card-open.png`);
    await page.locator("[data-herdr-full-screen]").click();
    await page.waitForTimeout(1500);
    await windowShot(page, `${OUT}/card-full-screen.png`);
  } finally {
    await started.close();
    await herdr("server", "stop").catch(() => {});
  }
});
