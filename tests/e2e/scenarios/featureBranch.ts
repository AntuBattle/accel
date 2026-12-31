import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { type Scenario, type ScenarioAnswer, SPAWN_PROMPT_MARKER } from "../mockProvider";
import { contextRepos, sinceLastUser, spawnedTaskOf } from "../providerRequest";
import { MOCK_GITHUB_STORY, preparedRevision, prepareMockStory } from "./changeStory";
import { mergeShellCall, mergeShellTurn } from "./mergeShell";

/**
 * Hermetic replay for a plan that names a feature branch (docs/task-graph.md,
 * "A plan that names a feature branch"), not a claim that a live model
 * obeys: one prompt has the first mate spawn a planner, whose plan card
 * declares three parts, the third needing the other two. The card's approval
 * has the first mate call `update_task` `start_plan` once, naming the branch
 * with pieces that merge together. Each part's crewmate commits one file,
 * prepares its story and puts up its merge card. A later part's shell first
 * requires every earlier part's file, so it commits only in a working copy
 * started from work that holds them.
 */
export const FEATURE_MARKER = "exercise a feature branch";
export const FEATURE_BRANCH = "feature/meter";
export const FEATURE_CARD_ID = "plan-meter-feature";
export const FEATURE_CARD_TITLE = "Plan: build the meter as one feature";
export const FEATURE_APPROVE = "Build this plan";

export const FEATURE_PARTS = ["reading", "history", "page"] as const;
export type FeaturePart = (typeof FEATURE_PARTS)[number];

export const featurePrompt = (project: string) =>
  `${SPAWN_PROMPT_MARKER} ${project} ${FEATURE_MARKER}`;

export const featurePartTask = (part: FeaturePart) => `${FEATURE_MARKER} ${part}`;

/** A part's checked title: its merge card's title and its commit's subject. */
export const featurePartTitle = (part: FeaturePart) => `feat(${part}): add the meter's ${part}`;

/** A hosted project's crewmate also pushes its branch and opens its pull request. */
const scenario =
  (hosted: boolean): Scenario =>
  () => {
    let planner = "";
    return ({ body, isFirstmate, wantsStream, latestUserTail }) => {
      if (!wantsStream) return undefined;
      if (!isFirstmate) return crewMove(body, latestUserTail, hosted);
      const { user, results } = sinceLastUser(body);
      // The approval reaches the first mate as the plan task's answered close, naming the button.
      if (planner && user.includes("answer_task_closed") && user.includes(FEATURE_APPROVE)) {
        if (results.length) return { text: "Filed." };
        return {
          calls: [
            {
              name: "update_task",
              args: {
                task: planner,
                start_plan: { feature_branch: { name: FEATURE_BRANCH, pieces: "together" } },
              },
            },
          ],
        };
      }
      if (!user.includes(`${SPAWN_PROMPT_MARKER} `) || !user.includes(FEATURE_MARKER))
        return undefined;
      if (results.length) {
        planner = spawnedTaskOf(results[0]) ?? planner;
        return { text: "Planning." };
      }
      const asked = user.slice(user.indexOf(SPAWN_PROMPT_MARKER) + SPAWN_PROMPT_MARKER.length);
      const project = asked.trim().split(` ${FEATURE_MARKER}`)[0] ?? "";
      return {
        calls: [
          {
            name: "spawn_crewmate",
            args: {
              title: `${FEATURE_MARKER} plan`,
              goal: "Plan the meter's feature and put the plan up for approval.",
              user_words: `${FEATURE_MARKER} plan`,
              repo_id: contextRepos(body).find(([name]) => name === project)?.[1],
              constraints: [{ kind: "read-only" }],
              shape: { kind: "plan" },
            },
          },
        ],
      };
    };
  };

export const featureBranch = scenario(false);
export const hostedFeatureBranch = scenario(true);

function crewMove(
  body: string,
  latestUserTail: string,
  hosted: boolean,
): ScenarioAnswer | undefined {
  const { user, results, pending } = mergeShellTurn(body, FEATURE_MARKER);
  if (pending) return { text: "" };
  // A part's brief names the plan it was filed from and which part it is.
  const part = FEATURE_PARTS.find((name) => user.includes(`Part ${name} of `));
  if (!part) {
    if (!latestUserTail.includes(`${FEATURE_MARKER} plan`)) return undefined;
    if (latestUserTail.includes(FEATURE_APPROVE)) return { text: "done" };
    return {
      calls: [
        {
          name: "emit_card",
          args: {
            id: FEATURE_CARD_ID,
            title: FEATURE_CARD_TITLE,
            body: "<p>The meter gets a reading and a history, then the page that shows both.</p>",
            actions: [
              { id: "approve", label: FEATURE_APPROVE, default: true },
              { id: "abandon", label: "Abandon", declines: true },
            ],
            parts: FEATURE_PARTS.map((name, index) => ({
              id: name,
              title: featurePartTask(name),
              goal: `Add the meter's ${name}.`,
              kind: "implement",
              needs: name === "page" ? FEATURE_PARTS.slice(0, index).map((on) => ({ on })) : [],
            })),
          },
        },
        { name: "report", args: { text: "The plan card is up." } },
      ],
    };
  }
  const title = featurePartTitle(part);
  const needed = part === "page" ? FEATURE_PARTS.slice(0, 2) : [];
  const command = [
    ...needed.map((name) => `test -f ${name}.txt`),
    `printf '${part}\\n' > ${part}.txt && git add ${part}.txt && git commit -m "${title}"`,
    // The last part's change is the whole feature against the project's branch.
    ...(hosted ? ["git push -q -u origin HEAD"] : []),
    part === "page" ? "git rev-parse main HEAD" : "git rev-parse HEAD~1 HEAD",
  ].join(" && ");
  const steps: ScriptedCall[] = [
    mergeShellCall(body, command),
    prepareMockStory(title, results[0], {
      ...MOCK_GITHUB_STORY,
      why: [`The meter needs its ${part}.`],
      whatChanged: [`The meter has its ${part}.`],
      before: [`The meter had no ${part}.`],
      after: [`The meter has its ${part}.`],
    }),
    ...(hosted
      ? [
          {
            name: "open_change" as const,
            args: { title, presentation: preparedRevision(results.join("\n")) },
          },
        ]
      : []),
    {
      name: "emit_card",
      args: {
        title,
        presentation: preparedRevision(results.join("\n")),
        actions: [
          { id: "merge", label: "Merge", default: true, effect: { kind: "merge", after: "close" } },
        ],
      },
    },
    { name: "report" as const, args: { text: `${featurePartTask(part)}: the change is ready.` } },
  ];
  const next = steps[results.length];
  return next ? { calls: [next] } : { text: "Ready." };
}
