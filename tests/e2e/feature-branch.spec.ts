import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { TaskStore } from "../../src/core/storage/taskRecords";
import { scratchDir } from "../helpers/scratchDirs";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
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
  hostedFeatureBranch,
} from "./scenarios/featureBranch";
import { completionAction, showCard, shownEntry } from "./stack";
import { pressKey } from "./windowKeys";

const ORIGIN = "https://github.com/o/meterlab.git";

/**
 * INF key INA-115, "a journey shows two parts merging into one branch and
 * one merge into main": approving a plan's card has the first mate file its
 * parts on a feature branch made from main. The two pieces merge into that
 * branch with no further click, main stays where it was, and the last part
 * starts from the branch. Its merge card waits for the click, which puts the
 * whole feature into main as one commit and deletes the branch.
 *
 * Real: the app, its filing, git, the pieces' merges, the merge card and the
 * click, on a local-only project and on a hosted one whose origin is a bare
 * repository here. Stand-ins: the models (the mock provider) and GitHub (the
 * local stand-in, which squashes into the bare origin), so this proves the
 * host's side, not how a live model words or obeys, or what GitHub does.
 */
for (const hosted of [false, true]) {
  // A merge kept only on this computer closes its task as landed; a pull request's as merged.
  const closed = hosted ? "merged" : "landed";
  const where = hosted ? "on a hosted project" : "on a local-only project";
  test(`two parts merge into one feature branch and the whole feature merges into main once, ${where}`, async () => {
    test.setTimeout(6 * 60_000);
    const userDataDir = scratchDir("infinitary-feature-branch-");
    const { repoDir } = seedRepo(userDataDir);
    const gitIn = (dir: string, ...args: string[]) =>
      execFileSync("git", ["-C", dir, ...args], { stdio: "pipe" })
        .toString()
        .trim();
    // The repository whose branches the project's merges land on.
    let shared = repoDir;
    const git = (...args: string[]) => gitIn(shared, ...args);
    const branchExists = () => git("branch", "--list", FEATURE_BRANCH) !== "";
    const putInto: string[] = [];
    const github = hosted ? await startGitHubStub() : undefined;
    if (github) {
      shared = `${userDataDir}/origin.git`;
      gitIn(repoDir, "clone", "--quiet", "--bare", repoDir, shared);
      git("config", "core.logAllRefUpdates", "true");
      gitIn(repoDir, "remote", "add", "origin", ORIGIN);
      gitIn(repoDir, "config", `url.${shared}.insteadOf`, ORIGIN);
      gitIn(repoDir, "fetch", "--quiet", "origin");
      gitIn(repoDir, "remote", "set-head", "origin", "--auto");
      github.headOf((branch) => git("rev-parse", `refs/heads/${branch}`));
      github.onPutIn((head, base) => {
        putInto.push(base);
        const tip = git("rev-parse", `refs/heads/${base}`);
        const tree = git("merge-tree", "--write-tree", tip, head);
        const commit = git(
          ...["-c", "user.name=GitHub", "-c", "user.email=github@localhost"],
          ...["commit-tree", tree, "-p", tip, "-m", git("log", "-1", "--format=%s", head)],
        );
        git("update-ref", "-m", "squash", `refs/heads/${base}`, commit);
        return commit;
      });
      seedGitHubSignIn(userDataDir);
    }
    const before = git("rev-parse", "main");
    const mainMoves = () =>
      git("reflog", "show", "--format=%H", "main").split("\n").filter(Boolean).length;
    const movesBefore = mainMoves();
    const db = openDatabase(userDataDir);
    seedProject(db, {
      id: "repo-meterlab",
      path: repoDir,
      name: "meterlab",
      setupKind: "clone",
      origin: hosted ? ORIGIN : null,
      runsOn: null,
      delivery: hosted ? "direct-pr" : "local-only",
      rigor: "quick",
    });
    db.close();
    const launched = await launchApp({
      withMockProvider: true,
      scenarios: [hosted ? hostedFeatureBranch : featureBranch],
      userDataDir,
      env: { ...SHORT_TICK, ...github?.env },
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
        closed,
        closed,
      ]);
      expect(putInto).toEqual(hosted ? [FEATURE_BRANCH, FEATURE_BRANCH] : []);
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
        .toBe(closed);
      if (hosted) expect(putInto).toEqual([FEATURE_BRANCH, FEATURE_BRANCH, "main"]);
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
      await github?.close();
    }
  });
}
