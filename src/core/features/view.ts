import {
  type FeatureSpec,
  type FeaturesView,
  type FeatureView,
  featureStateOf,
  SPEC_MAX_BYTES,
  type SpecCardState,
  specPathSchema,
} from "@shared/features";
import type { CardService } from "../orchestrator/cardService";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";
import type { RepoRegistry } from "../workspace/repoRegistry";

export type FeatureSources = {
  tasks: Pick<TaskService, "listFeatures" | "get" | "graph">;
  cards: Pick<CardService, "has" | "past">;
};

/** The sources of the Features reads, from the services the dispatcher holds. */
export function featureSourcesOf(services: {
  tasks: TaskService;
  supervisor: { cards: CardService };
}): FeatureSources {
  return { tasks: services.tasks, cards: services.supervisor.cards };
}

/** The task whose card declared the spec's plan: the first under the feature that did. */
function planTask(children: readonly TaskRecord[]): TaskRecord | undefined {
  return children
    .filter(
      (child) =>
        child.status !== "dropped" &&
        (child.delivery?.requiredActionOffer?.chain?.parts.length ?? 0) > 0,
    )
    .sort((a, b) => a.createdAt - b.createdAt)[0];
}

function specCardState(cards: FeatureSources["cards"], cardId: string): SpecCardState {
  if (cards.has(cardId)) return "open";
  const past = cards.past(cardId);
  const chosen = past?.actions.find((action) => action.id === past.ending.actionId);
  return chosen?.default ? "approved" : "closed";
}

/** One feature as the panel lists it; undefined for an abandoned one. */
function featureOf(sources: FeatureSources, epic: TaskRecord): FeatureView | undefined {
  const path = epic.shape?.spec_path;
  if (!path) return undefined;
  const children = sources.tasks.graph.children(epic.id);
  const plan = planTask(children);
  const offer = plan?.delivery?.requiredActionOffer;
  const reading = featureStateOf({
    epic: epic.status,
    ...(plan && offer
      ? {
          plan: {
            status: plan.status,
            card: specCardState(sources.cards, offer.cardId),
            filed: offer.chain?.filed !== undefined,
          },
        }
      : {}),
    parts: children.filter((child) => child.id !== plan?.id).map((child) => child.status),
  });
  if (!reading) return undefined;
  return {
    id: epic.id,
    key: epic.key,
    title: epic.title,
    projectId: epic.projectId,
    path,
    ...reading,
    tasks: children
      .filter((child) => child.status !== "dropped")
      .sort((a, b) => a.createdAt - b.createdAt)
      .map(({ id, key, title, status }) => ({ id, key, title, status })),
  };
}

/** What `features.list` answers now (docs/runbooks.md, "The Features panel"). */
export function featuresView(sources: FeatureSources): FeaturesView {
  return {
    features: sources.tasks
      .listFeatures()
      .sort((a, b) => b.createdAt - a.createdAt)
      .flatMap((epic) => featureOf(sources, epic) ?? []),
  };
}

/**
 * The text of `path` as committed at `commit`, read from git's object store
 * alone, so an uncommitted edit or another branch never shows; `large` past
 * `SPEC_MAX_BYTES`, undefined when no text file is there.
 */
async function committedText(
  repoDir: string,
  commit: string,
  path: string,
): Promise<{ text: string } | "large" | undefined> {
  const listing = await git(
    repoDir,
    ["--literal-pathspecs", "ls-tree", "-z", "--long", "--full-tree", commit, "--", path],
    { trim: false },
  );
  // `<mode> <type> <object> <size>\t<path>`; mode 120000 is a symbolic link.
  const [mode, type, object, size] = listing.slice(0, listing.indexOf("\t")).trim().split(/\s+/);
  if (type !== "blob" || mode === "120000" || !object) return undefined;
  if (Number(size) > SPEC_MAX_BYTES) return "large";
  const text = await git(repoDir, ["cat-file", "blob", object], { trim: false });
  return { text };
}

/**
 * What `features.spec` answers: the linked path on the default branch, or
 * else the card that holds the spec. A task that is no feature answers
 * undefined, so the read opens nothing but a linked path.
 */
export async function featureSpec(
  sources: FeatureSources & {
    repos: Pick<RepoRegistry, "get">;
    /** A repository folder's default-branch commit, without a fetch. */
    head: (repoDir: string) => Promise<string>;
  },
  taskId: string,
): Promise<FeatureSpec | undefined> {
  const epic = sources.tasks.get(taskId);
  const linked = specPathSchema.safeParse(epic?.shape?.spec_path);
  if (!epic || !linked.success) return undefined;
  const path = linked.data;
  const children = sources.tasks.graph.children(epic.id);
  const plan = planTask(children);
  // A parent filed without a repository has its interview's.
  const repoId = epic.repoId ?? children.find((child) => child.repoId)?.repoId;
  const repo = repoId ? sources.repos.get(repoId) : undefined;
  // A folder that is gone or not fetched yet reads as a spec that is not there.
  const found = repo
    ? await sources
        .head(repo.path)
        .then((commit) => committedText(repo.path, commit, path))
        .catch(() => undefined)
    : undefined;
  if (found === "large") return { source: "large", path };
  if (found) return { source: "file", path, text: found.text };
  const cardId = plan?.delivery?.requiredActionOffer?.cardId;
  return cardId && (sources.cards.has(cardId) || sources.cards.past(cardId))
    ? { source: "card", path, cardId }
    : { source: "none", path };
}
