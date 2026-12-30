/**
 * The goal's two rules for a plan that names a feature branch: every filed
 * change part goes into the branch or none is filed, and no part of a feature
 * reaches the project's branch before the last part's merge. These check the
 * pure decisions over every small case; featurePlan.test.ts checks the filing.
 */
import type { PlanPart } from "@shared/planParts";
import { describe, expect, it } from "vitest";
import { featureMergeRefusal, featurePartShape, featureShape } from "./featureBranch";

const IDS = ["a", "b", "c", "d"];
/** Every need a part may have on an earlier one, so every acyclic shape of four parts. */
const EDGES = IDS.flatMap((from, at) => IDS.slice(0, at).map((on) => [from, on] as const));

function cases() {
  const out: { parts: PlanPart[]; edges: (readonly [string, string])[]; answers: Set<string> }[] =
    [];
  for (let size = 1; size <= IDS.length; size++) {
    const ids = IDS.slice(0, size);
    const edges = EDGES.filter(([from]) => ids.includes(from));
    for (let graph = 0; graph < 1 << edges.length; graph++) {
      const taken = edges.filter((_, index) => graph & (1 << index));
      for (let mask = 0; mask < 1 << size; mask++) {
        const answers = new Set(ids.filter((_, index) => mask & (1 << index)));
        out.push({
          edges: taken,
          answers,
          parts: ids.map((id) => ({
            id,
            title: id,
            goal: id,
            kind: answers.has(id) ? "research" : "implement",
            needs: taken
              .filter(([from]) => from === id)
              .map(([, on]) => ({ on, moment: "approved" as const })),
          })),
        });
      }
    }
  }
  return out;
}

/** Whether `from` needs `to`, by closing the edges until nothing new is reached. */
function reaches(edges: readonly (readonly [string, string])[], from: string, to: string) {
  const seen = new Set([from]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [a, b] of edges)
      if (seen.has(a) && !seen.has(b)) {
        seen.add(b);
        grew = true;
      }
  }
  return seen.has(to);
}

describe("a feature's parts", () => {
  it("puts every change part into the branch but the one that needs them all, or refuses", () => {
    let filed = 0;
    for (const { parts, edges, answers } of cases()) {
      const changes = parts.filter((part) => !answers.has(part.id)).map((part) => part.id);
      const ends = changes.filter((end) => changes.every((other) => reaches(edges, end, other)));
      const shape = featureShape(parts, () => "meter");
      const label = JSON.stringify({ edges, answers: [...answers] });
      if (changes.length < 2 || ends.length === 0) {
        expect("refused" in shape, label).toBe(true);
        continue;
      }
      if ("refused" in shape) throw new Error(`${label}: ${shape.refused}`);
      filed++;
      expect([shape.last], label).toEqual(ends);
      expect([...shape.pieces].sort(), label).toEqual(changes.filter((id) => id !== shape.last));
    }
    expect(filed).toBeGreaterThan(100);
  });

  it("refuses change parts in two projects and a later change part", () => {
    const part = (id: string, needs: string[], extra: Partial<PlanPart> = {}): PlanPart => ({
      id,
      title: id,
      goal: id,
      kind: "implement",
      needs: needs.map((on) => ({ on, moment: "approved" })),
      ...extra,
    });
    expect(featureShape([part("a", []), part("b", ["a"])], (one) => one.id)).toHaveProperty(
      "refused",
    );
    expect(
      featureShape([part("a", [], { later: true }), part("b", ["a"])], () => "meter"),
    ).toHaveProperty("refused");
  });

  it("lets only a together piece merge with no click, and never the last part", () => {
    for (const last of [true, false])
      for (const together of [true, false])
        for (const made of [true, false]) {
          const shape = featurePartShape({
            plan: "plan",
            branch: "feature/alerts",
            last,
            together,
            made,
          });
          expect(shape.autonomy_ask).toBe(together && !last);
          expect(shape.into).toBe(last ? undefined : "feature/alerts");
        }
  });

  it("merges a piece only into the feature branch, whatever base its pull request names", () => {
    const branch = "feature/alerts";
    for (const base of [branch, "main", "release/2.0", "feature/alerts-old", undefined]) {
      const piece = featureMergeRefusal({ plan: "p", branch, part: "piece" }, base);
      expect(piece === undefined, String(base)).toBe(base === branch);
      expect(featureMergeRefusal({ plan: "p", branch, part: "last" }, base)).toBeUndefined();
      expect(featureMergeRefusal(undefined, base)).toBeUndefined();
    }
  });
});
