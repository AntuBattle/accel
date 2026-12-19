import { expect, test } from "@playwright/test";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { expandDock, pressRow, recordCard } from "./rails";
import { focusOn, pressKey } from "./windowKeys";

/**
 * INA-29, the captain: "a proper hierarchical task view". A parent's record
 * draws its whole tree under it, grouped Now, Later and Done, with the
 * captain's choices below; the keys of docs/keyboard.md, "A new feature",
 * walk it: Right opens a part's parts, Left goes to its parent, Enter opens
 * the part's record.
 */
test("a parent's record shows its whole tree and the keys walk it", async () => {
  const userDataDir = scratchDir("infinitary-record-tree-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const later = { status: "queued", startPolicy: "on-request" } as const;
  const top = seedTask(tasks, { id: "tree-top", title: "Ship the export", ...later });
  const plan = seedTask(tasks, {
    id: "tree-plan",
    title: "Plan the export",
    parentId: top.id,
    ...later,
  });
  const build = seedTask(tasks, {
    id: "tree-build",
    title: "Build the export",
    parentId: plan.id,
    ...later,
  });
  seedTask(tasks, {
    id: "tree-page",
    title: "Write its page",
    parentId: top.id,
    ...later,
  });
  const old = seedTask(tasks, {
    id: "tree-old",
    title: "Try the old way",
    parentId: top.id,
    ...later,
  });
  tasks.close(old.id, { status: "dropped", reason: "superseded", actor: "host" });
  const store = new CardStore(db);
  store.upsert({
    id: "tree-card",
    taskId: build.id,
    title: "Which format?",
    author: "crewmate",
    priority: 50,
    meta: "",
    body: "<p>Which format?</p>",
    status: "ready",
    createdAt: Date.now() - 60_000,
    actions: [
      { id: "csv", label: "Use CSV", default: true },
      { id: "json", label: "Use JSON" },
    ],
  });
  store.resolve("tree-card", "json");
  tasks.capture.recordCardResolved(build.id, {
    cardId: "tree-card",
    title: "Which format?",
    action: "json",
  });
  db.close();

  const launched = await launchApp({ userDataDir });
  try {
    const { page } = launched;
    await expandDock(page, "now");
    await pressRow(page, top.key);
    const pane = recordCard(page);
    await expect(pane).toHaveAttribute("data-task-record", top.id);

    const tree = pane.locator("[data-record-tree]");
    await expect(tree).toHaveAttribute("role", "tree");
    // Backlog parts wait for Start, so they sit in Later; the dropped one is folded in Stopped.
    await expect(tree.locator('[data-record-tree-section="later"] [role=treeitem]')).toHaveCount(2);
    await expect(tree.locator("[data-record-tree-stopped]")).toBeVisible();
    await expect(pane.locator("[data-record-tree-choice]")).toContainText("Use JSON");

    const planRow = tree.locator(`[data-record-part="${plan.key}"]`);
    await expect(planRow).toHaveAttribute("aria-expanded", "false");
    await focusOn(planRow);
    await pressKey(planRow, "ArrowRight");
    await expect(planRow).toHaveAttribute("aria-expanded", "true");
    await pressKey(planRow, "ArrowRight");
    const buildRow = tree.locator(`[data-record-part="${build.key}"]`);
    await expect(buildRow).toBeFocused();
    await pressKey(buildRow, "ArrowLeft");
    await expect(planRow).toBeFocused();
    await pressKey(planRow, "ArrowDown");
    await expect(buildRow).toBeFocused();
    await pressKey(buildRow, "Enter");
    await expect(recordCard(page)).toHaveAttribute("data-task-record", build.id);
    await page.screenshot({ path: test.info().outputPath("record-parts-tree.png") });
  } finally {
    await launched.close();
  }
});
