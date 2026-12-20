import { hostname } from "node:os";
import { symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { HOST_CARD_PRIORITY } from "../../src/core/orchestrator/hostCards";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { RUN_MARKER } from "../../src/main/runCommand";
import { runLabelOf } from "../../src/shared/codeNames";
import { scratchDir } from "../helpers/scratchDirs";
import { seedMockModelCatalog } from "./accountFixtures";
import { DICTATION_KEY, dictationWords } from "./dictation";
import { type LaunchedApp, launchApp } from "./launch";
import { mockModelsJson } from "./mockModels";
import { startMockProvider } from "./mockProvider";
import { promptInput } from "./prompt";
import {
  afterStandIn,
  type ServiceManagerStandIn,
  serviceManagerStandIn,
} from "./serviceManagerStandIn";
import { showCard, shownCard } from "./stack";

/**
 * The first window after a computer starts (docs/run.md, "The window starts it"), opened before
 * the command it started is up: the service manager holds the run starting for a while, as at a
 * cold boot. The captain's report: the window said there was no backend while it was starting,
 * and dictation never worked in it until the window was opened again.
 */

const LABEL = runLabelOf("dev");
const CARD_TITLE = "A card the first mate in its own program shows";
/** Past the window's wait for a command (20 s) to say it stopped, as a slow boot is. */
const LATE_MS = 30_000;

let standIn: ServiceManagerStandIn | null = null;
test.afterEach(() => {
  const testInfo = test.info();
  const kept = standIn;
  standIn = null;
  afterStandIn(kept, testInfo.status !== testInfo.expectedStatus, () =>
    testInfo.outputPath("service-manager"),
  );
});

function seededDataDir(port: number): string {
  const userDataDir = scratchDir("infinitary-first-start-");
  seedMockModelCatalog(userDataDir, mockModelsJson(port));
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: "run-card",
      author: "host",
      priority: HOST_CARD_PRIORITY,
      title: CARD_TITLE,
      meta: "Accel",
      body: "<p>Shown by the first mate the window started in a program of its own.</p>",
      actions: [],
      status: "ready",
      createdAt: Date.now(),
    });
  } finally {
    db.close();
  }
  return userDataDir;
}

/** Whether holding the dictation key starts a recording, by its Abandon button. */
async function holdStartsRecording(page: Page): Promise<boolean> {
  const abandon = page.getByRole("button", { name: "Abandon" });
  await page.keyboard.down(DICTATION_KEY);
  let started = false;
  try {
    await expect(abandon).toBeVisible({ timeout: 3_000 });
    started = true;
  } catch {
    started = false;
  }
  await page.waitForTimeout(400);
  await page.keyboard.up(DICTATION_KEY);
  await expect(abandon).toHaveCount(0, { timeout: 10_000 });
  return started;
}

test("a window opened before its command is up says it is starting, then takes dictation from it", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  let opened: LaunchedApp | null = null;
  try {
    const userDataDir = seededDataDir(provider.port);
    const homeDir = scratchDir("infinitary-first-start-home-");
    standIn = serviceManagerStandIn(homeDir);
    standIn.delayFirstStart(LABEL, LATE_MS);
    opened = await launchApp({
      userDataDir,
      homeDir,
      env: { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" },
    });
    const { page } = opened;
    const stopped = page.locator('[data-command-stopped="stopped"]');
    const starting = page.locator('[data-command-stopped="waiting"]');
    // Past the window's wait the service manager still holds the run starting: no stopped notice.
    await expect(starting).toBeVisible({ timeout: 60_000 });
    await expect(starting).toContainText("Accel is starting");
    expect(standIn.runs(LABEL)).toEqual([]);
    await page.screenshot({ path: test.info().outputPath("starting-notice.png") });
    await expect(stopped).toHaveCount(0);
    await expect(
      shownCard(page, CARD_TITLE).or(page.getByRole("button", { name: "Next card" })).first(),
    ).toBeVisible({ timeout: 90_000 });
    await showCard(page, CARD_TITLE);
    await expect(page.locator("[data-command-stopped]")).toHaveCount(0);
    // Once the command welcomed the window, the page reads dictation again with no reopening.
    await expect(promptInput(page)).toHaveAttribute("placeholder", new RegExp(dictationWords()), {
      timeout: 30_000,
    });
    await page.screenshot({ path: test.info().outputPath("dictation-hint.png") });
    expect(await holdStartsRecording(page), "holding the dictation key starts a recording").toBe(
      true,
    );
  } finally {
    await opened?.close();
    await provider.close();
  }
});

test("a note and lock a crash left, naming a number another program holds, leave the window with a first mate", async () => {
  test.setTimeout(240_000);
  const provider = await startMockProvider();
  const { spawn } = await import("node:child_process");
  const other = spawn("sleep", ["600"], { detached: true, stdio: "ignore" });
  let opened: LaunchedApp | null = null;
  try {
    const pid = other.pid as number;
    const userDataDir = seededDataDir(provider.port);
    // A note from a run of an earlier boot: its number is `sleep`'s now, and its birth is not.
    writeFileSync(
      join(userDataDir, RUN_MARKER),
      JSON.stringify({
        pid,
        startedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
        birth: "linux:00000000-0000-4000-8000-000000000000:1",
      }),
    );
    symlinkSync(`${hostname()}-${pid}`, join(userDataDir, "SingletonLock"));
    const homeDir = scratchDir("infinitary-first-start-home-");
    standIn = serviceManagerStandIn(homeDir);
    opened = await launchApp({
      userDataDir,
      homeDir,
      env: { ...standIn.env, INFINITARY_WINDOW_STARTS_RUN: "1" },
    });
    await expect(
      shownCard(opened.page, CARD_TITLE).or(opened.page.getByRole("button", { name: "Next card" })).first(),
    ).toBeVisible({ timeout: 90_000 });
    await expect(opened.page.locator("[data-command-stopped]")).toHaveCount(0);
  } finally {
    await opened?.close();
    other.kill("SIGKILL");
    await provider.close();
  }
});
