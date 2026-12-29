/**
 * INA-89, the captain's choice "Add the rule in this change: one click"
 * (spec_merge_how): their click on a plan card also names the merge of a part
 * that plan filed, for turning autonomy on, and reaches nothing else
 * (docs/delivery-rigor.md, "The autonomy hold").
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, type setup, tick } from "../../../tests/helpers/crewHarness";
import { firstmateSeat } from "../../../tests/helpers/firstmateTools";
import { plannerWithPlanCard } from "../../../tests/helpers/planCards";
import { DecisionStore } from "../storage/decisionStore";
import { seedTask } from "../tasks/seedTask";
import { seedProject } from "../workspace/seedProject";

fakeCrewTimersEachTest();

const PART = {
  id: "spec",
  title: "Save the login spec",
  goal: "Save the spec card's articles as their files.",
  repo: "meter",
  kind: "implement",
  needs: [],
};

const FIRST = {
  parts: [PART],
  required_actions: [],
  actions: [
    { id: "abandon", label: "Abandon", declines: true },
    { id: "defer", label: "Save and defer" },
    { id: "build", label: "Approve and build", default: true },
  ],
};

function meter(h: ReturnType<typeof setup>) {
  const folder = join(h.paths.fleetDir, "meter");
  mkdirSync(join(folder, ".git"), { recursive: true });
  seedProject(h.db, { id: "meter", name: "meter", path: folder, setupKind: "init" });
  return undefined;
}

async function planned(options: Parameters<typeof plannerWithPlanCard>[2] = {}) {
  return plannerWithPlanCard(FIRST, meter, options);
}

type Plan = Awaited<ReturnType<typeof planned>>;

function filedPart(h: Plan): string {
  const started = h.supervisor.startPlan(h.taskId);
  if ("refused" in started) throw new Error(started.refused);
  const id = started.filed[0]?.task.id;
  if (!id) throw new Error("the plan filed no part");
  return id;
}

/**
 * What the captain did on the card, in order; a closed card takes no reply, so
 * none follows a click. "approve" and "defer" decline nothing.
 */
const HISTORIES = {
  untouched: [],
  approve: ["build"],
  defer: ["defer"],
  decline: ["abandon"],
  reply: ["reply"],
  "reply then approve": ["reply", "build"],
} as const;

// Typed from the rule, never read from the code under test.
const COUNTS: (keyof typeof HISTORIES)[] = ["approve", "defer", "reply then approve"];

async function play(h: Plan, card: string, history: readonly string[]) {
  for (const step of history) {
    if (step === "reply") h.supervisor.cardActions.replyToCard(card, "Wait, let me look first.");
    else h.supervisor.cardActions.act(card, step);
    await tick();
  }
}

describe("a captain's click on a plan card names the merge of what that plan filed", () => {
  // Every history, on the plan's card and on another card of the plan task,
  // against the filed part, another task, and with the reach asked or not.
  for (const [name, history] of Object.entries(HISTORIES))
    for (const cited of ["plan card", "other card"] as const)
      it(`${name} on the ${cited}`, async () => {
        const h = await planned();
        let card = h.plan.id;
        if (cited === "other card")
          card = h.supervisor.cards.addFirstmateCard({
            id: "fm-other",
            taskId: h.taskId,
            title: "Which unit first?",
            body: "<p>Two units.</p>",
            actions: [
              { id: "build", label: "Watts first", default: true },
              { id: "defer", label: "Volts first" },
              { id: "abandon", label: "Neither", declines: true },
            ],
          });
        await play(h, card, history);
        const part = filedPart(h);
        const other = seedTask(h.tasks, {
          id: "other",
          title: "Read the gauge",
          status: "queued",
        }).id;
        const counts = (taskId: string, filedBy: boolean) =>
          h.supervisor.overrides.citedCaptainWords(taskId, card, { partOf: true, filedBy }).ok;
        const clickCounts = cited === "plan card" && COUNTS.includes(name as never);
        expect({
          part: counts(part, true),
          unasked: counts(part, false),
          other: counts(other, true),
        }).toEqual({ part: clickCounts, unasked: false, other: false });
      });

  it("turns autonomy on through update_task from that click, and not without citing it", async () => {
    let db: ConstructorParameters<typeof DecisionStore>[0] | undefined;
    const h = await plannerWithPlanCard(
      FIRST,
      (home) => {
        db = home.db;
        return meter(home);
      },
      {
        mergeDecision: {
          models: { allowsUse: () => true, switchMark: () => 0, decide: async () => ({}) },
          ledger: {
            merge: () => undefined,
            recordMerge: (...args) => new DecisionStore(db as never).recordMerge(...args),
          },
          words: () => "",
          directions: () => [],
        },
      },
    );
    await play(h, h.plan.id, HISTORIES.approve);
    const part = filedPart(h);
    const update = (await firstmateSeat(h)).tools.find((tool) => tool.name === "update_task");
    if (!update) throw new Error("the first mate has no update_task");
    const autonomy = () => h.tasks.policiesOf(h.tasks.get(part) as never)?.autonomy;

    await update.run({ task: part, autonomy: "on" } as never).catch(() => undefined);
    expect(autonomy()).toEqual({ value: false, source: "project" });
    await update.run({ task: part, autonomy: "on", from: h.plan.id } as never);
    expect(autonomy()).toEqual({ value: true, source: "task" });
  });
});
