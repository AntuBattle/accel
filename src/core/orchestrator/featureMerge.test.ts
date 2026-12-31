/**
 * The feature branch goal's words, "no part of a feature reaches main before the last part's
 * merge", on the two merge routes a card takes beside the task's own merge: a card that names its
 * pull request, and a merge past the branch rules.
 */
import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it, vi } from "vitest";
import { insertDirectPrTask, setup } from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { git } from "../workspace/git";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const BRANCH = "feature/alerts";

async function piece(base: string) {
  const harness = setup();
  const { tasks, repos, forge } = harness;
  await insertDirectPrTask(tasks, repos, {
    shape: {
      kind: "implement",
      into: BRANCH,
      feature: { plan: "plan1", branch: BRANCH, part: "piece" },
    },
  });
  const task = tasks.get("ab12cd34");
  if (!task?.repoId) throw new Error("the piece has no project");
  repos.configure(task.repoId, { origin: "https://github.com/x/y.git" });
  const headSha = await git(task.repoDir, ["rev-parse", "HEAD"]);
  forge.change = { ...forge.change!, headSha };
  const pull = async () => ({
    number: 23,
    state: "open" as const,
    merged: false,
    headSha,
    base,
    branch: task.branch,
    headRepo: "x/y",
    title: "feat(report): add a total row",
    readiness: "clean" as const,
  });
  Object.assign(forge, { pull });
  return { ...harness, task, headSha };
}

const sent = (calls: string[]) => calls.filter((call) => call.startsWith("putIn"));

describe("a piece of a feature on the other merge routes", () => {
  it.each([
    ["main", false],
    [BRANCH, true],
  ] as const)("merges through a card naming its pull request into %s: %s", async (base, ok) => {
    const { service, forge, task, headSha, tasks } = await piece(base);
    const review: MergeReview = {
      id: "mrpiece",
      kind: "github",
      host: "github.com",
      owner: "x",
      name: "y",
      number: 23,
      headSha,
      base,
      branch: task.branch,
      method: "squash",
      title: "feat(report): add a total row",
      at: Date.now(),
    };
    seedDelivery(tasks, task.id, { mergeReviews: [review] });
    await service.checkTool.checkForCrew(task.id);
    const outcome = await service.reviews.mergeReview(task.id, review.id);
    expect(outcome.ok, outcome.text).toBe(ok);
    if (!ok) expect(outcome.text).toContain(`it merges only into ${BRANCH}`);
    expect(sent(forge.calls)).toHaveLength(ok ? 1 : 0);
  });

  it("never merges into main past the branch rules", async () => {
    const { service, forge, task, headSha, tasks } = await piece("main");
    forge.names = ["unit-tests"];
    forge.states = ["failure"];
    const send = vi.fn(async () => ({ status: "merged" as const, sha: headSha }));
    Object.assign(forge, {
      branchRules: async () => [
        { id: 1, name: "main checks", bypass: "always", rules: ["required_status_checks"] },
      ],
      putInSkippingRules: send,
    });
    await service.checkTool.checkForCrew(task.id);
    expect(
      await service.checkTool.checkForCrew(task.id, {
        pull: 23,
        skipRules: { headSha, method: "squash" },
      }),
    ).toContain(`merges into main, not ${BRANCH}`);
    // A review that reached the record some other way is refused at the click all the same.
    const review: MergeReview = {
      id: "mrskips",
      kind: "github",
      host: "github.com",
      owner: "x",
      name: "y",
      number: 23,
      headSha,
      base: "main",
      branch: task.branch,
      method: "squash",
      title: "feat(report): add a total row",
      skips: { rules: [], failedChecks: ["unit-tests"] },
      at: Date.now(),
    };
    seedDelivery(tasks, task.id, { mergeReviews: [review] });
    const outcome = await service.reviews.mergeReview(task.id, review.id);
    expect(outcome.ok, outcome.text).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
