import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import manifest from "../../resources/runbooks/features/panel/manifest.json" with { type: "json" };
import * as words from "../../resources/runbooks/features/panel/messages.generated";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { panelCommandId } from "../../src/shared/keyboard";
import type { PlanChain } from "../../src/shared/planParts";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { panelBody } from "./frames";
import { seedRepo } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { windowShot, regionShot } from "./pictures";
import { setThemeViaSettings } from "./theme";
import { shownPanelCardBody } from "./panelCards";
import { seedProject } from "./projectSeed";
import { shownCard } from "./stack";
import { pressKey, runFromSearch } from "./windowKeys";

/**
 * The Features panel (docs/runbooks.md, "The Features panel"), the captain's
 * ask to see the big implementations of each project with their design
 * documents, built from the approved plan.
 *
 * - Promised result: while the Features runbook is on, the right rail lists
 *   each feature with its state and marks the ones waiting on the captain; a
 *   feature opens its spec beside its tasks, by keys; a spec not yet on the
 *   default branch opens the accepted card instead; a task change shows
 *   without a reload.
 * - Data: a project whose repository holds one spec on its default branch,
 *   three features' tasks and spec cards written through the app's own
 *   writers before the launch.
 * - Completion signal: the panel's rows, the card's spec heading and task
 *   rows, the accepted spec card on the stack, and the row's state after a
 *   part is dropped.
 * - Platform prerequisites: none beyond the hermetic launcher.
 * - Shared resources: none; its own userData and HOME.
 */

const PANEL = "features-panel";
const REPO = "repo-meterlab";
const PATH = "docs/specs/sign-in-consent.md";

const SPEC = `# Sign-in consent

Status: Accepted

## Problem

A person signing in is tracked by cookies before they are asked.

## Decisions

1. Ask before any tracking cookie is set.
2. Keep the answer for **six months**, then ask again.
3. Signing in works the same whatever the answer.

## Out of scope

- Consent for email, which has its own page.
`;

const CHAIN: PlanChain = {
  parts: [{ id: "spec", title: "Save the spec", goal: "Save the spec card's files.", needs: [] }],
  stepNeeds: {},
};

async function launchFeatures() {
  const userDataDir = scratchDir("infinitary-features-panel-");
  const { repoDir } = seedRepo(userDataDir);
  mkdirSync(join(repoDir, dirname(PATH)), { recursive: true });
  writeFileSync(join(repoDir, PATH), SPEC);
  execFileSync("git", ["-C", repoDir, "add", "-A"]);
  execFileSync("git", ["-C", repoDir, "commit", "-qm", "docs: sign-in consent spec"]);

  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    runsOn: null,
    delivery: "direct-pr",
    rigor: "quick",
  });
  const tasks = new TaskService({ db, strict: true });
  const cards = new CardStore(db);

  const task = (id: string, title: string, more: Partial<Parameters<typeof seedTask>[1]> = {}) =>
    seedTask(tasks, {
      id,
      title,
      repoId: REPO,
      repoDir,
      status: "queued",
      startPolicy: "on-request",
      ...more,
    });
  const feature = (id: string, title: string, path: string) =>
    task(id, title, { shape: { kind: "unclear", kind_source: "none", spec_path: path } });
  const specCard = (cardId: string, taskId: string, title: string) => {
    cards.upsert({
      id: cardId,
      taskId,
      title,
      author: "crewmate",
      meta: "crewmate",
      priority: 30,
      createdAt: Date.now() - 60_000,
      status: "ready",
      body: `<p>The spec: what it does, what it leaves out, and how it is built.</p>`,
      actions: [
        { id: "accept", label: "Accept and merge", default: true },
        { id: "later", label: "Keep for later" },
      ],
    });
  };
  const offer = (taskId: string, cardId: string, filed: boolean) =>
    seedDelivery(tasks, taskId, {
      requiredActionOffer: {
        cardId,
        offerId: `offer-${cardId}`,
        actions: [],
        chain: filed ? { ...CHAIN, filed: { at: 2, parts: {} } as never } : CHAIN,
      },
    });

  // Building: the spec is on main and one of three parts is done.
  feature("f-consent", "Sign-in consent", PATH);
  task("i-consent", "Interview: sign-in consent", { parentId: "f-consent" });
  specCard("card-consent", "i-consent", "Spec: sign-in consent");
  offer("i-consent", "card-consent", true);
  cards.resolve("card-consent", "accept");
  task("p-banner", "Ask before tracking", { parentId: "f-consent" });
  task("p-store", "Keep the answer six months", { parentId: "f-consent" });
  task("p-docs", "Say what is tracked", { parentId: "f-consent" });

  for (const id of ["i-consent", "p-banner"])
    tasks.close(id, { status: "done", reason: "merged", actor: "host" });

  // Spec ready and accepted, its file not on main yet: the panel opens the card.
  feature("f-audit", "Audit log", "docs/specs/audit-log.md");
  task("i-audit", "Interview: audit log", { parentId: "f-audit", status: "idle" });
  specCard("card-audit", "i-audit", "Spec: audit log");
  offer("i-audit", "card-audit", false);
  cards.resolve("card-audit", "accept");

  // Spec ready and waiting on the captain.
  feature("f-export", "CSV export", "docs/specs/csv-export.md");
  task("i-export", "Interview: CSV export", { parentId: "f-export", status: "idle" });
  specCard("card-export", "i-export", "Spec: CSV export");
  offer("i-export", "card-export", false);

  // Built.
  feature("f-theme", "Dark mode", "docs/specs/dark-mode.md");
  tasks.close("f-theme", { status: "done", reason: "merged", actor: "host" });
  db.close();

  const launched = await launchApp({ userDataDir, withMockProvider: true, env: { ...SHORT_TICK } });
  return launched;
}

function featuresPanel(page: Page) {
  return page.locator(`[data-side-panel="${PANEL}"]`);
}

test("the Features panel lists each feature's state and opens its spec beside its tasks by keys", async () => {
  test.setTimeout(3 * 60_000);
  const launched = await launchFeatures();
  const { app, page } = launched;
  try {
    const panel = featuresPanel(page);
    await expect(panel).toBeAttached({ timeout: 30_000 });
    if ((await panel.getAttribute("data-side-panel-collapsed")) !== null)
      await panel.getByRole("button", { name: `Expand ${manifest.title}` }).click();
    const body = panelBody(page, PANEL);
    const row = (name: string) => body.locator("[data-features-stop]", { hasText: name });

    await test.step("each feature carries the state its tasks and cards give it", async () => {
      await expect(row("Sign-in consent")).toContainText(
        words.featuresPanelBuilding({ done: "1", total: "3" }),
      );
      await expect(row("Audit log")).toContainText(words.featuresPanelSpecReady());
      await expect(row("CSV export")).toContainText(words.featuresPanelSpecReady());
      await expect(row("CSV export").getByRole("button")).toHaveAccessibleName(
        new RegExp(words.featuresPanelWaiting()),
      );
      await expect(row("Audit log").getByRole("button")).not.toHaveAccessibleName(
        new RegExp(words.featuresPanelWaiting()),
      );
      await expect(row("Dark mode")).toHaveCount(0);
      await page.waitForTimeout(800);
      await windowShot(page, "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/window-rail.png");
      await regionShot(panel, "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/panel.png");
    });

    const card = shownPanelCardBody(page, PANEL, "details");

    await test.step("Enter on a feature opens its spec from the default branch beside its tasks", async () => {
      await pressKey(row("Sign-in consent").getByRole("button"), "Enter");
      await expect(card.getByRole("heading", { name: "Decisions" })).toBeVisible({
        timeout: 30_000,
      });
      for (const title of [
        "Ask before tracking",
        "Keep the answer six months",
        "Say what is tracked",
      ])
        await expect(card.locator("[data-features-task]", { hasText: title })).toBeVisible();
      await page.waitForTimeout(800);
      await windowShot(page, "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/window-card.png");
      await regionShot(shownCard(page), "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/card-spec.png");
    });

    await test.step("a part dropped shows without a reload", async () => {
      const dropped = await page.evaluate(() =>
        window.infinitary.task.run("p-docs", "drop-task", { parts: [], waiting: [], underway: [] }),
      );
      expect(dropped).toMatchObject({ ok: true });
      await expect(row("Sign-in consent")).toContainText(
        words.featuresPanelBuilding({ done: "1", total: "2" }),
      );
      await expect(
        card.locator("[data-features-task]", { hasText: "Say what is tracked" }),
      ).toHaveCount(0);
    });

    await test.step("before its file is on main, the accepted spec card opens instead", async () => {
      // The header's command names no feature: it opens one still being worked on.
      await shownCard(page).getByRole("button", { name: "Minimize" }).click();
      await runFromSearch(app, page, panelCommandId(PANEL, "open"));
      await expect(card.locator("[data-features-card]")).not.toHaveAttribute(
        "data-features-card",
        "f-theme",
      );
      await shownCard(page).getByRole("button", { name: "Minimize" }).click();
      await row("Audit log").getByRole("button").click();
      await page.waitForTimeout(800);
      await regionShot(shownCard(page), "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/card-before-file.png");
      await card.getByRole("button", { name: words.featuresPanelOpenSpecCard() }).click();
      await expect(shownCard(page)).toContainText("Spec: audit log");
      await page.waitForTimeout(800);
      await windowShot(page, "/home/antonio/.config/accel/crewmates/d16d8a46/evidence/window-past-card.png");
    });
  } finally {
    await launched.close();
  }
});
