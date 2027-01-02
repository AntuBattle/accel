import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planPartsSchema } from "@shared/planParts";
import { expect, it } from "vitest";
import { lintCrewmateCard } from "../pi/cardLint";
import { featureShape } from "../tasks/featureBranch";

const part = (name: string) =>
  readFileSync(
    join(__dirname, "../../../resources/runbooks/features/skills/features/parts", name),
    "utf8",
  );

// The approved Features plan (INA-108): the feature runbook holds a card part for
// each of its four cards. A crewmate copies a part and replaces its examples, so
// a part the card checks refuse would leave that step with no card to show.
it.each([
  [
    "feature.html",
    "Order again: what it takes",
    [
      { id: "approve", label: "Approve and start the interview", default: true },
      { id: "later", label: "Save and defer" },
      { id: "abandon", label: "Abandon", declines: true as const },
    ],
  ],
  [
    "interview.html",
    "Order again, sold-out items: round 2",
    [
      { id: "send", label: "Send answers", default: true, sendsAnswers: true as const },
      { id: "stop", label: "Stop and write the spec" },
      { id: "abandon", label: "Abandon", declines: true as const },
    ],
  ],
  [
    "spec.html",
    "Order again: the spec",
    [
      { id: "approve", label: "Approve the spec", default: true },
      { id: "later", label: "Save and defer" },
      { id: "abandon", label: "Abandon", declines: true as const },
    ],
  ],
  [
    "plan.html",
    "Order again: the plan",
    [
      { id: "build", label: "Approve and build", default: true },
      { id: "later", label: "Save and defer" },
      { id: "abandon", label: "Abandon", declines: true as const },
    ],
  ],
])("the %s part is a card the card checks pass", (name, title, actions) => {
  expect(lintCrewmateCard({ title, body: part(name), actions })).toBeUndefined();
});

// INA-108: a feature's pieces ride one branch, ending on the task that checks the
// whole feature, so the parts a planner copies must be ones start_plan can file so.
it("the plan parts make a feature branch that ends on the whole check", () => {
  const parts = planPartsSchema.parse(JSON.parse(part("plan.json")));
  expect(featureShape(parts, () => "shop")).toEqual({
    last: "whole",
    pieces: new Set(["spec", "build-basket", "build-sold-out"]),
  });
});
