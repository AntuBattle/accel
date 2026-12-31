import { git, REMOTE_TIMEOUT_MS } from "./git";

/**
 * A feature branch where the project lives (docs/forge.md, "A feature
 * branch"): origin, or the folder itself for a project kept only on this
 * computer. Every write carries a lease on what was read, so a branch that
 * moved meanwhile is refused, never overwritten.
 */

const network = { timeoutMs: REMOTE_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: "0" } };

async function hasOrigin(path: string): Promise<boolean> {
  const remotes = await git(path, ["remote"]);
  return remotes.split("\n").some((remote) => remote.trim() === "origin");
}

/** The commit `branch` is at where the project lives, or undefined when it is not there. */
export async function featureBranchTip(path: string, branch: string): Promise<string | undefined> {
  const ref = `refs/heads/${branch}`;
  if (await hasOrigin(path)) {
    const listed = await git(path, ["ls-remote", "--heads", "--", "origin", ref], network);
    // ls-remote matches by path suffix, so only the exact name counts.
    return listed
      .split("\n")
      .map((line) => line.split("\t"))
      .find(([, name]) => name === ref)?.[0];
  }
  return git(path, ["rev-parse", "--verify", "--quiet", ref]).catch(() => undefined);
}

/** Whether `ancestor` is on `of`, fetching `branch` when this folder lacks the commit. */
async function isOn(path: string, ancestor: string, of: string, branch: string): Promise<boolean> {
  const has = () =>
    git(path, ["cat-file", "-e", `${ancestor}^{commit}`]).then(
      () => true,
      () => false,
    );
  if (!(await has())) await git(path, ["fetch", "--no-tags", "origin", branch], network);
  return git(path, ["merge-base", "--is-ancestor", ancestor, of]).then(
    () => true,
    () => false,
  );
}

/**
 * Makes `branch` point at the newest `main`, so asking again after a failure
 * ends where one call would have. A branch already there is taken only when
 * it holds nothing of its own: at `main`'s tip, or, for one an earlier call
 * of this plan made (`ours`), still on `main`. `claim` records that this call
 * makes it, before the push, so a push whose answer was lost is still ours.
 * `made` is true when this plan made the branch, which lets its end delete it.
 */
export async function makeFeatureBranch(input: {
  path: string;
  branch: string;
  main: string;
  ours: boolean;
  claim(): void;
}): Promise<{ made: boolean } | { refused: string }> {
  const { path, branch, main } = input;
  const remote = await hasOrigin(path);
  const mainTip = await featureBranchTip(path, main);
  if (!mainTip)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused: `${main}, the branch the feature starts from, is not where the project lives.`,
    };
  if (remote) await git(path, ["fetch", "--no-tags", "origin", main], network);
  const current = await featureBranchTip(path, branch);
  if (current === mainTip) return { made: input.ours };
  if (current && !(input.ours && (await isOn(path, current, mainTip, branch))))
    return {
      // i18n-exempt: served only to the model that files the chain
      refused: `${branch} is already a branch where the project lives, with work that is not ${main}'s. Name a branch that is not there yet.`,
    };
  if (!current) input.claim();
  const ref = `refs/heads/${branch}`;
  if (remote)
    await git(
      path,
      [
        "push",
        "--quiet",
        `--force-with-lease=${ref}:${current ?? ""}`,
        "origin",
        `${mainTip}:${ref}`,
      ],
      network,
    );
  else await git(path, ["update-ref", ref, mainTip, current ?? ""]);
  return { made: true };
}

/**
 * Deletes `branch` only while it is still at `expected`. True when it is gone
 * afterwards; false when it holds something else, which is kept.
 */
export async function deleteFeatureBranch(
  path: string,
  branch: string,
  expected: string,
): Promise<boolean> {
  const current = await featureBranchTip(path, branch);
  if (!current) return true;
  if (current !== expected) return false;
  const ref = `refs/heads/${branch}`;
  if (await hasOrigin(path))
    await git(
      path,
      ["push", "--quiet", `--force-with-lease=${ref}:${expected}`, "origin", `:${ref}`],
      network,
    );
  else await git(path, ["update-ref", "-d", ref, expected]);
  return true;
}
