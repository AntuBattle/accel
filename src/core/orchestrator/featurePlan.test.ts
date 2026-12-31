/**
 * The goal's words: start_plan naming a feature branch has the host make it
 * where the project lives and record it on every change part it files, in the
 * same write, so every filed change part goes to the branch or none is filed,
 * and asking again after a failure ends in the same state.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { autonomyForRecord } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { host, run, write } from "../../../tests/helpers/combineHost";
import { fakeCrewTimersEachTest, tick } from "../../../tests/helpers/crewHarness";
import { plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { appPathsFor } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { TaskGraphRefusal } from "../tasks/taskGraph";
import { seedProject } from "../workspace/seedProject";
import { WorkspaceService } from "../workspace/workspaceService";

fakeCrewTimersEachTest();

const BRANCH = "feature/alerts";
const part = (id: string, needs: string[]) => ({
  id,
  title: `Build the alert ${id}`,
  goal: `Add the alert ${id} to the meter.`,
  repo: "meter",
  kind: "implement" as const,
  needs: needs.map((on) => ({ on })),
});
const PARTS = [part("rules", []), part("page", []), part("switch-on", ["rules", "page"])];

async function planned(autonomy = false, inProject = false, steps: object[] = []) {
  const git = host();
  const card = { parts: PARTS, required_actions: steps };
  const project = (home: Parameters<NonNullable<Parameters<typeof plannerWithPlanCard>[1]>>[0]) => {
    const repo = seedProject(home.db, {
      id: "meter",
      name: "meter",
      path: git.home,
      setupKind: "init",
    });
    home.repos.configure(repo.id, {
      origin: "https://github.com/o/meter.git",
      delivery: "direct-pr",
      autonomy,
    });
    return undefined;
  };
  const h = await plannerWithPlanCard(card, project, {}, inProject ? "meter" : undefined);
  const approve = async () => {
    h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
    await tick();
  };
  const start = (pieces: "together" | "together-ask" = "together", name = BRANCH) =>
    h.supervisor.startFeaturePlan(h.taskId, { featureBranch: { name, pieces } });
  const tip = (ref: string) => {
    try {
      return execFileSync("git", ["-C", git.bare, "rev-parse", "--verify", "--quiet", ref], {
        encoding: "utf8",
      }).trim();
    } catch {
      return undefined;
    }
  };
  const filed = () => h.tasks.list().filter((task) => task.shape?.basis === h.taskId);
  return { ...h, git, approve, start, tip, filed };
}

/** The filed tasks by the part each one is, read off its title. */
const byPart = (tasks: { title: string }[]) =>
  new Map(tasks.map((task) => [task.title.replace("Build the alert ", ""), task]));

vi.setConfig({ testTimeout: 30_000 });

describe("start_plan naming a feature branch", () => {
  it("makes the branch from main and files the pieces into it, the last part behind their merge", async () => {
    const h = await planned(true);
    await h.approve();
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    expect(h.tip(`refs/heads/${BRANCH}`)).toBe(h.tip("refs/heads/main"));
    const tasks = byPart(h.filed()) as Map<string, ReturnType<typeof h.filed>[number]>;
    const repo = h.repos.get("meter");
    for (const id of ["rules", "page"]) {
      const task = tasks.get(id);
      expect(task?.shape?.into).toBe(BRANCH);
      expect(task && autonomyForRecord(task, repo?.autonomy)).toBe(true);
    }
    const last = tasks.get("switch-on");
    expect(last?.shape?.into).toBeUndefined();
    expect(last?.shape?.feature).toMatchObject({ part: "last", branch: BRANCH, remove: true });
    // The project merges green work alone; the feature's merge into main still asks.
    expect(last && autonomyForRecord(last, repo?.autonomy)).toBe(false);
    expect([...(last?.shape?.needs_merge ?? [])].sort()).toEqual(
      [tasks.get("rules")?.key, tasks.get("page")?.key].sort(),
    );
    const again = await h.start();
    expect("refused" in again ? again.refused : again.again).toBe(true);
    expect(h.filed()).toHaveLength(3);
  });

  it("asks for every piece with together-ask, or when no click of the captain's approved the plan", async () => {
    for (const run of ["ask", "unclicked"] as const) {
      const h = await planned(true);
      if (run === "ask") await h.approve();
      const started = await h.start(run === "ask" ? "together-ask" : "together");
      if ("refused" in started) throw new Error(started.refused);
      const repo = h.repos.get("meter");
      expect(h.filed().map((task) => autonomyForRecord(task, repo?.autonomy))).toEqual([
        false,
        false,
        false,
      ]);
    }
  });

  // docs/task-graph.md: a tag wait on something that needs a piece is refused, a captain's step
  // too, whose needs on parts the card's declaration keeps apart from its needs on tasks.
  it("files nothing for a step that waits for a tag holding a piece", async () => {
    const h = await planned(false, false, [
      {
        id: "announce",
        target: "the meter's page",
        title: "Announce the alerts",
        consequence: "People hear that alerts shipped.",
        instructions: ["Post the announcement."],
        whyOnlyYou: "It is sent under your name.",
        criterion: "The announcement is up.",
        prerequisites: ["rules"],
        completion: { kind: "manual", label: "Posted" },
        moment: "tag",
      },
    ]);
    await h.approve();
    const started = await h.start();
    expect("refused" in started ? started.refused : "filed").toContain("wait on part switch-on");
    expect(h.filed()).toHaveLength(0);
    expect(h.tip(`refs/heads/${BRANCH}`)).toBeUndefined();
  });

  it("files nothing and says why on a bad name, the project's own branch or a branch with other work", async () => {
    const h = await planned();
    await h.approve();
    execFileSync("git", ["-C", h.git.work, "checkout", "--quiet", "-B", "other"]);
    writeFileSync(join(h.git.work, "note.txt"), "other work\n");
    execFileSync("git", ["-C", h.git.work, "add", "-A"]);
    execFileSync("git", ["-C", h.git.work, "commit", "--quiet", "-m", "feat: other work"]);
    execFileSync("git", ["-C", h.git.work, "push", "--quiet", "origin", "other"]);
    const before = h.tip("refs/heads/other");
    for (const [name, why] of [
      ["two words", "not a branch name"],
      ["main", "the project's own branch"],
      ["other", "with work that is not main's"],
    ] as const) {
      const started = await h.start("together", name);
      expect("refused" in started ? started.refused : "filed").toContain(why);
    }
    expect(h.filed()).toEqual([]);
    expect(h.tip("refs/heads/other")).toBe(before);
  });

  it("files nothing when the push is refused, and the next call ends as one call would", async () => {
    const h = await planned();
    await h.approve();
    const hook = join(h.git.bare, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\necho 'branch creation is closed' >&2\nexit 1\n");
    chmodSync(hook, 0o755);
    const failed = await h.start();
    expect("refused" in failed ? failed.refused : "filed").toContain("could not be made");
    expect(h.filed()).toEqual([]);
    expect(h.tip(`refs/heads/${BRANCH}`)).toBeUndefined();
    rmSync(hook);
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    expect(h.filed()).toHaveLength(3);
    expect(
      started.filed.find((entry) => entry.id === "switch-on")?.task.shape?.feature,
    ).toMatchObject({ remove: true });
  });

  // The rule itself, at each point the one write can fail: every change part or none.
  it("files no part when any one filing is refused, whichever it is", async () => {
    for (let failAt = 1; failAt <= PARTS.length; failAt++) {
      const h = await planned();
      await h.approve();
      const intake = h.supervisor.intake;
      const plan = intake.plan.bind(intake);
      let calls = 0;
      intake.plan = (...args) => {
        if (++calls === failAt) throw new TaskGraphRefusal(`refused filing ${failAt}`);
        return plan(...args);
      };
      const failed = await h.start();
      expect("refused" in failed ? failed.refused : "filed").toBe(`refused filing ${failAt}`);
      expect(h.filed()).toEqual([]);
      intake.plan = plan;
      // The branch made before the write is taken again, so the retry files them all.
      const started = await h.start();
      if ("refused" in started) throw new Error(started.refused);
      expect(h.filed()).toHaveLength(3);
    }
  });

  // The plan card's one click reaches only the pieces that merge together (the captain's words:
  // "No answer ever lets a merge into main go without a click").
  it("lets the plan card's click turn autonomy on for a together piece and no other part", async () => {
    for (const pieces of ["together", "together-ask"] as const) {
      const h = await planned();
      await h.approve();
      const started = await h.start(pieces);
      if ("refused" in started) throw new Error(started.refused);
      const reaches = started.filed.map((entry) => [
        entry.id,
        h.supervisor.overrides.citedCaptainWords(entry.task.id, h.plan.id, {
          partOf: true,
          filedBy: true,
        }).ok,
      ]);
      const together = pieces === "together";
      expect(Object.fromEntries(reaches)).toEqual({
        rules: together,
        page: together,
        "switch-on": false,
      });
    }
  });

  // The rule that keeps a part off main holds after filing too: its target cannot be edited away,
  // and work that replaces it takes its place.
  it("keeps a filed piece on the branch through an edit and a replacement", async () => {
    const h = await planned();
    await h.approve();
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    const piece = started.filed.find((entry) => entry.id === "rules")?.task;
    if (!piece) throw new Error("the piece was not filed");
    expect(() => h.tasks.updateFields(piece.id, { into: "main" }, "firstmate")).toThrow(
      `part of the feature on ${BRANCH}`,
    );
    const replacement = seedTask(h.tasks, {
      id: "replacement",
      title: "Build the alert rules again",
      repoId: "meter",
      status: "queued",
    });
    h.tasks.graph.link(piece.id, replacement.id, "replaced-by", "firstmate");
    expect(h.tasks.get(replacement.id)?.shape).toMatchObject({
      into: BRANCH,
      feature: { part: "piece", branch: BRANCH },
    });
  });

  // Pieces that merge alone turn green together, and each one's merge is its work done.
  it("lands two pieces that merge into the branch at the same moment", async () => {
    const { home } = host();
    run(home, "config", "user.name", "Ada Crew");
    run(home, "config", "user.email", "ada@example.com");
    run(home, "branch", BRANCH);
    for (const piece of ["rules", "page"]) {
      run(home, "checkout", "--quiet", "-b", `inf/${piece}`, "main");
      write(home, `${piece}.txt`, `${piece}\n`);
      run(home, "add", "-A");
      run(home, "commit", "--quiet", "-m", `feat: add ${piece}`);
    }
    run(home, "checkout", "--quiet", "main");
    const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-land-")), {
      workingBranch: () => BRANCH,
    });
    await Promise.all(
      ["rules", "page"].map((piece) =>
        workspace.landTaskWork({ taskId: piece, cwd: home, branch: `inf/${piece}`, repoDir: home }),
      ),
    );
    const files = execFileSync("git", ["-C", home, "ls-tree", "--name-only", BRANCH], {
      encoding: "utf8",
    });
    expect(files).toContain("rules.txt");
    expect(files).toContain("page.txt");
  });

  // The goal's words: "No answer ever lets a merge into main go without a click". The parts sit
  // under a plan in their own project, where the captain's words on the plan reach them.
  it("never lets the last part merge alone, through the plan card or any other words", async () => {
    for (const pieces of ["together", "together-ask"] as const) {
      const h = await planned(false, true);
      await h.approve();
      const started = await h.start(pieces);
      if ("refused" in started) throw new Error(started.refused);
      const task = (id: string) => {
        const entry = started.filed.find((one) => one.id === id);
        if (!entry) throw new Error(`no part ${id}`);
        return entry.task;
      };
      expect(task("rules").parentId).toBe(h.taskId);
      const reach = (id: string) =>
        h.supervisor.overrides.citedCaptainWords(task(id).id, h.plan.id, {
          partOf: true,
          filedBy: true,
        }).ok;
      expect([reach("rules"), reach("switch-on")]).toEqual([pieces === "together", false]);
      expect(() =>
        h.tasks.updateFields(task("switch-on").id, { policies: { autonomy: true } }, "firstmate"),
      ).toThrow("merges only at the captain's click");
    }
  });

  // The plan card's click turns autonomy on only for parts that plan filed (the approved plan).
  it("asks before merging the work that replaces a part", async () => {
    const h = await planned(true);
    await h.approve();
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    const repo = h.repos.get("meter");
    for (const id of ["rules", "switch-on"]) {
      const part = started.filed.find((entry) => entry.id === id)?.task;
      if (!part) throw new Error(`no part ${id}`);
      const replacement = seedTask(h.tasks, {
        id: `again-${id}`,
        title: `Build the alert ${id} again`,
        repoId: "meter",
        status: "queued",
        startPolicy: "on-request",
        shape: {
          kind: "implement",
          ...(id === "switch-on" ? { policies: { autonomy: true, revision: 1 } } : {}),
        },
      });
      h.tasks.graph.link(part.id, replacement.id, "replaced-by", "firstmate");
      const after = h.tasks.get(replacement.id);
      expect(after?.shape?.feature?.branch).toBe(BRANCH);
      expect(after?.shape?.feature?.together).toBeUndefined();
      expect(after && autonomyForRecord(after, repo?.autonomy)).toBe(false);
    }
  });

  // A replacement or a retry takes over the part's place, so what a part reads about that place
  // comes from its record at dispatch, never from the words it was filed with.
  it("briefs a piece from its record, once", async () => {
    const h = await planned();
    await h.approve();
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    await tick();
    const brief = h.crewmate.promptCalls.find((prompt) => prompt.includes("Part rules of "));
    expect(brief).toBeDefined();
    expect(brief?.split(`one piece of a feature on the branch ${BRANCH}`)).toHaveLength(2);
    expect(brief?.split("once its checks and any")).toHaveLength(2);
    const piece = started.filed.find((entry) => entry.id === "rules")?.task;
    expect(JSON.stringify(piece?.intent)).not.toContain("piece of a feature");
  });

  // The branch is deleted after its merge into main, also when the last part's session fails
  // after that merge and the record closes as the merge. docs/task-graph.md: one that holds
  // newer work where the project lives is kept, and the task's record says why.
  it.each([
    ["deletes the branch", false],
    ["keeps a branch that holds newer work", true],
  ])("%s when the merged last part's session fails", async (_, newer) => {
    const h = await planned();
    await h.approve();
    const started = await h.start();
    if ("refused" in started) throw new Error(started.refused);
    const last = started.filed.find((entry) => entry.id === "switch-on")?.task;
    if (!last) throw new Error("no last part");
    const tip = h.tip(`refs/heads/${BRANCH}`);
    if (!tip) throw new Error("no feature branch");
    h.tasks.placement.setFeatureStart(last.id, tip);
    // The pieces are done by then: a branch an open task still goes into is kept.
    for (const piece of started.filed)
      if (piece.id !== "switch-on")
        h.supervisor.settling.closing.closeRecord(piece.task.id, "cancelled", undefined, "host");
    if (newer) {
      execFileSync("git", ["-C", h.git.work, "checkout", "--quiet", "-B", "late", tip]);
      writeFileSync(join(h.git.work, "late.txt"), "late work\n");
      execFileSync("git", ["-C", h.git.work, "add", "-A"]);
      execFileSync("git", ["-C", h.git.work, "commit", "--quiet", "-m", "feat: late work"]);
      execFileSync("git", ["-C", h.git.work, "push", "--quiet", "origin", `late:${BRANCH}`]);
    }
    const moved = h.tip(`refs/heads/${BRANCH}`);
    seedDelivery(h.tasks, last.id, { ci: "merged" });
    h.supervisor.settling.closing.closeRecord(last.id, "failed", "The session ended.", "host");
    const notes = () => JSON.stringify(h.tasks.timeline(last.id));
    if (newer) {
      await vi.waitFor(() => expect(notes()).toContain(`Kept the feature branch ${BRANCH}`));
      expect(notes()).toContain("holds work newer");
      expect(h.tip(`refs/heads/${BRANCH}`)).toBe(moved);
    } else await vi.waitFor(() => expect(h.tip(`refs/heads/${BRANCH}`)).toBeUndefined());
  });
});
