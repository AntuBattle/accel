import { BATCH_BRANCH_PREFIX } from "@shared/batches";
import { isAnswerPart, type PlanPart, type PlanTagWait } from "@shared/planParts";
import type { TaskFeature } from "@shared/routingPolicy";
import { isWorkingBranchName } from "@shared/workingBranch";

/**
 * A feature branch named on start_plan (docs/task-graph.md, "A plan that
 * names a feature branch"): every change part but the last goes into the
 * branch, and the last starts from it and goes into the project's own.
 */

export type FeatureAsk = { name: string; pieces: "together" | "together-ask" };

/** Which part ends the feature, and the parts that go into its branch. */
export type FeatureShape = { last: string; pieces: ReadonlySet<string> };

/**
 * Why a feature branch cannot carry these parts, or which part ends it: the
 * one change part that needs every other, directly or through other parts.
 */
export function featureShape(
  parts: readonly PlanPart[],
  repoOf: (part: PlanPart) => string | undefined,
  steps: readonly (PlanTagWait & { id: string; prerequisites: readonly string[] })[] = [],
): FeatureShape | { refused: string } {
  const changes = parts.filter((part) => !isAnswerPart(part));
  if (changes.length < 2)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused:
        "a feature branch needs at least two change parts; start this plan without feature_branch.",
    };
  const repos = new Set(changes.map(repoOf));
  if (repos.size > 1 || repos.has(undefined))
    // i18n-exempt: served only to the model that files the chain
    return { refused: "a feature branch lives in one project; every change part must be in it." };
  const later = changes.find((part) => part.later);
  if (later)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused: `part ${later.id} is later, so it cannot be part of this feature's branch; drop it or make it a plan part.`,
    };
  const byId = new Map(parts.map((part) => [part.id, part]));
  const needed = (id: string, seen: Set<string>): Set<string> => {
    for (const need of byId.get(id)?.needs ?? [])
      if (byId.has(need.on) && !seen.has(need.on)) needed(need.on, seen.add(need.on));
    return seen;
  };
  const last = changes.find((part) => {
    const all = needed(part.id, new Set());
    return changes.every((other) => other === part || all.has(other.id));
  });
  if (!last)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused:
        "no change part needs every other change part. The part that ends the feature takes a need on each of the others, through changes.",
    };
  const pieces = new Set(changes.filter((part) => part !== last).map((part) => part.id));
  // A tag must hold the merge commit of the work it waits on, and the last part's squash merge
  // leaves a piece's commit out of the project's branch.
  const waiting = [
    ...parts.map((part) => ({ ...part, on: part.needs.map((need) => need.on) })),
    ...steps.map((step) => ({ ...step, on: step.prerequisites })),
  ].find(
    (one) => one.moment === "tag" && (one.id === last.id || one.on.some((id) => pieces.has(id))),
  );
  // A change to the approval cannot take a part's moment off, so the last part's way through is a new card.
  if (waiting?.id === last.id)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused: `${last.id} ends this feature and waits for a tag, which would have to hold every piece's own merge, and no tag ever does. Put the plan up again without moment tag on ${last.id}, or start it without feature_branch.`,
    };
  if (waiting)
    // i18n-exempt: served only to the model that files the chain
    return {
      refused: `${waiting.id} waits for a tag that would have to hold a piece of this feature, and no tag ever holds a piece's own merge. Have it wait on part ${last.id}, whose merge brings the whole feature in.`,
    };
  return { last: last.id, pieces };
}

/** Why the name cannot be a feature branch, judged before anything is read where the project lives. */
export function featureNameRefusal(
  name: string,
  main: string,
  inUse: ReadonlySet<string>,
): string | undefined {
  // i18n-exempt: served only to the model that files the chain
  if (!isWorkingBranchName(name)) return `"${name}" is not a branch name git takes.`;
  if (name.startsWith(BATCH_BRANCH_PREFIX))
    // i18n-exempt: served only to the model that files the chain
    return `"${name}" starts with ${BATCH_BRANCH_PREFIX}, which the app keeps for its batches.`;
  if (name === main)
    // i18n-exempt: served only to the model that files the chain
    return `${name} is the project's own branch; name a new one for the feature.`;
  // i18n-exempt: served only to the model that files the chain
  if (inUse.has(name)) return `an open task already works on ${name}; name a new branch.`;
  return undefined;
}

/**
 * The record of a filed change part. Who merges it rides as `autonomy_ask`,
 * which a retry and a Start again inherit: a piece merges alone only when the
 * pieces ride together on the captain's click, and the last part never does.
 */
export function featurePartShape(input: {
  plan: string;
  branch: string;
  last: boolean;
  together: boolean;
  made: boolean;
}): { feature: TaskFeature; into?: string; autonomy_ask: boolean } {
  const { plan, branch, last, together } = input;
  return last
    ? {
        feature: { plan, branch, part: "last", ...(input.made ? { remove: true } : {}) },
        autonomy_ask: false,
      }
    : {
        feature: { plan, branch, part: "piece", ...(together ? { together: true } : {}) },
        into: branch,
        autonomy_ask: together,
      };
}

/** Why a change cannot be merged into `base`, or undefined: a piece only ever goes into its feature branch. */
export function featureMergeRefusal(
  feature: TaskFeature | undefined,
  base: string | undefined,
): string | undefined {
  if (feature?.part !== "piece" || base === feature.branch) return undefined;
  // i18n-exempt: served to the model whose merge is refused
  return `Cannot merge: this is one piece of a feature, so it merges only into ${feature.branch}, and this pull request goes into ${base ?? "another branch"}. Change its base to ${feature.branch}.`;
}
