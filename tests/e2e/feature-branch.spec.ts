import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { scratchDir } from "../helpers/scratchDirs";
import { seedRepo } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { seedProject } from "./projectSeed";
import { promptInput } from "./prompt";
import { readSavedData } from "./savedData";
import {
  FEATURE_APPROVE,
  FEATURE_BRANCH,
  FEATURE_CARD_TITLE,
  FEATURE_PARTS,
  featureBranch,
  featurePartTask,
  featurePartTitle,
  featurePrompt,
} from "./scenarios/featureBranch";
import { completionAction, showCard, shownEntry } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * INF key INA-115, "a journey shows two parts merging into one branch and
 * one merge into main": approving a plan's card has the first mate file its
 * parts on a feature branch made from main. The two pieces merge into that
 * branch with no further click, main stays where it was, and the last part
 * starts from the branch. Its merge card waits for the click, which puts the
 * whole feature into main as one commit and deletes the branch.
 *
 * Real: the app, its filing, git, the pieces' merges, the merge card and the
 * click, on a local-only project. Stand-ins: the models (the mock provider),
 * so this proves the host's side, not how a live model words or obeys.
 */
test("two parts merge into one feature branch and the whole feature merges into main once", async () => {
  test.setTimeout(6 * 60_000);
  const userDataDir = scratchDir("infinitary-feature-branch-");
  const { repoDir } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" })
      .toString()
      .trim();
  const branchExists = () => git("branch", "--list", FEATURE_BRANCH) !== "";
  const before = git("rev-parse", "main");
  const mainMoves = () => git("reflog", "show", "--format=%H", "main").split("\n").length;
  const movesBefore = mainMoves();
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: "repo-meterlab",
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: null,
    runsOn: null,
    delivery: "local-only",
    rigor: "quick",
  });
  db.close();
  const launched = await launchApp({
    withMockProvider: true,
    scenarios: [featureBranch],
    userDataDir,
    env: { ...SHORT_TICK },
  });
  try {
    const { page } = launched;
    const cardTitles = async () =>
      (await page.evaluate(() => window.infinitary.cards.list())).map((card) => card.title);
    const idOf = async (title: string) =>
      (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
        (task) => task.title === title,
      )?.id ?? "";
    const saved = (id: string) =>
      readSavedData(userDataDir, (savedDb) => new TaskStore(savedDb).get(id));

    const input = promptInput(page);
    await input.fill(featurePrompt("meterlab"));
    await input.press("Enter");
    await expect.poll(cardTitles, { timeout: 90_000 }).toContain(FEATURE_CARD_TITLE);
    expect(branchExists()).toBe(false);
    await showCard(page, FEATURE_CARD_TITLE);
    await shownEntry(page).getByRole("button", { name: FEATURE_APPROVE }).click();

    // The last part's merge card is up only once both pieces reached the branch it starts from.
    await expect.poll(cardTitles, { timeout: 180_000 }).toContain(featurePartTitle("page"));
    const [reading, history, last] = await Promise.all(
      FEATURE_PARTS.map((part) => idOf(featurePartTask(part))),
    );
    expect([reading, history, last].every(Boolean)).toBe(true);
    expect([saved(reading ?? "")?.closedReason, saved(history ?? "")?.closedReason]).toEqual([
      "landed",
      "landed",
    ]);
    expect(git("rev-parse", "main")).toBe(before);
    expect(git("show", `${FEATURE_BRANCH}:reading.txt`)).toBe("reading");
    expect(git("show", `${FEATURE_BRANCH}:history.txt`)).toBe("history");
    expect(saved(last ?? "")?.shape?.feature).toMatchObject({
      part: "last",
      branch: FEATURE_BRANCH,
      from: git("rev-parse", FEATURE_BRANCH),
    });

    await showCard(page, featurePartTitle("page"));
    await pressKey(await completionAction(page, featurePartTitle("page")), "Enter");
    await expect
      .poll(() => saved(last ?? "")?.closedReason ?? null, { timeout: 60_000 })
      .toBe("landed");
    // Main moved once, by the last part's merge, and holds what the pieces built with it.
    expect(mainMoves()).toBe(movesBefore + 1);
    expect(git("diff", "--name-only", before, "main").split("\n").sort()).toEqual([
      "history.txt",
      "page.txt",
      "reading.txt",
    ]);
    await expect.poll(branchExists, { timeout: 30_000 }).toBe(false);
  } finally {
    await launched.close();
  }
});
