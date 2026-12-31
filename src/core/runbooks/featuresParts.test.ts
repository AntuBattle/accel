import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { lintCrewmateCard } from "../pi/cardLint";

const part = (name: string) =>
  readFileSync(
    join(__dirname, "../../../resources/runbooks/features/skills/features/parts", name),
    "utf8",
  );

// The approved Features plan: the runbook holds card parts for the interview and
// spec cards, each question carrying a recommended answer and an own-words
// field. A crewmate copies a part and replaces its examples, so a part the card
// checks refuse would leave the interview with no card to show.
it("the interview part is a card a crewmate's question card goes through", () => {
  expect(
    lintCrewmateCard({
      title: "Login with tracking consent: round 2",
      body: part("interview.html"),
      actions: [
        { id: "send", label: "Send answers", default: true, sendsAnswers: true },
        { id: "stop", label: "Stop and write the spec" },
        { id: "abandon", label: "Abandon", declines: true },
      ],
    }),
  ).toBeUndefined();
});

it("the spec part is a card a crewmate's plan card goes through", () => {
  expect(
    lintCrewmateCard({
      title: "Login with tracking consent: the spec",
      body: part("spec.html"),
      actions: [
        { id: "accept", label: "Accept and merge", default: true },
        { id: "later", label: "Keep for later" },
        { id: "abandon", label: "Abandon", declines: true },
      ],
    }),
  ).toBeUndefined();
});
