import { z } from "zod";

/** A spec larger than this is not read into the panel. */
export const SPEC_MAX_BYTES = 256 * 1024;

/** Why `spec_path` is refused, served to the first mate that sets it. */
export const SPEC_PATH_REFUSAL =
  // i18n-exempt: served to the first mate's tool, never shown to a person
  "spec_path is a Markdown file's path from the repository's root, with forward slashes, such as docs/specs/login.md.";

/**
 * A feature's spec file (docs/runbooks.md, "The Features panel"), as the
 * only path the panel reads: repository-relative, so it can name nothing
 * outside the tree it is looked up in.
 */
export const specPathSchema = z
  .string()
  .min(1)
  .max(300)
  .refine(
    (path) =>
      path.endsWith(".md") &&
      // A leading colon is git's pathspec magic.
      !path.startsWith(":") &&
      // biome-ignore lint/suspicious/noControlCharactersInRegex: a path with control characters is no file name
      !/[\\\u0000-\u001f]/.test(path) &&
      path.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    { message: SPEC_PATH_REFUSAL },
  );

export const FEATURE_STATES = ["interview", "spec_ready", "building", "built", "kept"] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];

export type TaskStatusName = "open" | "active" | "done" | "dropped";

/**
 * The spec card as the task record holds it: still up, closed by its default
 * choice (its approval), or closed any other way.
 */
export type SpecCardState = "open" | "approved" | "closed";

/** Everything a feature's state follows from: its own task, its plan task and card, and its parts. */
export type FeatureFacts = {
  epic: TaskStatusName;
  /** The task whose card declared the spec's plan; absent until that card goes up. */
  plan?: { status: TaskStatusName; card: SpecCardState; filed: boolean };
  /** The statuses of the tasks under the feature, the plan task aside. */
  parts: readonly TaskStatusName[];
};

export type FeatureReading =
  | { state: "interview" | "spec_ready" | "built" | "kept" }
  | { state: "building"; done: number; total: number };

/**
 * A feature's one state, or undefined for an abandoned one, which is no
 * feature any more. Read from the tasks and cards at each call and never
 * stored.
 */
export function featureStateOf(facts: FeatureFacts): FeatureReading | undefined {
  if (facts.epic === "dropped") return undefined;
  if (facts.epic === "done") return { state: "built" };
  const plan = facts.plan;
  if (plan?.filed) {
    const parts = facts.parts.filter((status) => status !== "dropped");
    return {
      state: "building",
      done: parts.filter((status) => status === "done").length,
      total: parts.length,
    };
  }
  if (plan?.card === "open" || plan?.card === "approved") return { state: "spec_ready" };
  // The card closed some other way and the interview is over: the spec was put off.
  if (plan?.card === "closed" && plan.status === "done") return { state: "kept" };
  return { state: "interview" };
}

const taskStatusSchema = z.enum(["open", "active", "done", "dropped"]);

export const featureTaskSchema = z.object({
  id: z.string(),
  key: z.string(),
  title: z.string(),
  status: taskStatusSchema,
});
export type FeatureTask = z.infer<typeof featureTaskSchema>;

export const featureViewSchema = z.object({
  /** The parent task's id. */
  id: z.string(),
  key: z.string(),
  title: z.string(),
  projectId: z.string(),
  path: z.string(),
  state: z.enum(FEATURE_STATES),
  /** Parts done and filed, while `state` is building. */
  done: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
  /** Every task under the feature that was not dropped, oldest first. */
  tasks: z.array(featureTaskSchema),
});
export type FeatureView = z.infer<typeof featureViewSchema>;

export const featuresViewSchema = z.object({ features: z.array(featureViewSchema) });
export type FeaturesView = z.infer<typeof featuresViewSchema>;

/**
 * A feature's spec: the file on the default branch, or, before it is there,
 * the card that holds it. `large` is a file past `SPEC_MAX_BYTES`.
 */
export const featureSpecSchema = z.discriminatedUnion("source", [
  z.object({ source: z.literal("file"), path: z.string(), text: z.string() }),
  z.object({ source: z.literal("card"), path: z.string(), cardId: z.string() }),
  z.object({ source: z.literal("large"), path: z.string() }),
  z.object({ source: z.literal("none"), path: z.string() }),
]);
export type FeatureSpec = z.infer<typeof featureSpecSchema>;
