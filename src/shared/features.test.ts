import { describe, expect, it } from "vitest";
import {
  type FeatureFacts,
  featureStateOf,
  type SpecCardState,
  specPathSchema,
  type TaskStatusName,
} from "./features";

/**
 * The approved Features panel plan (INA-91): each feature has exactly one
 * state, and it follows from its tasks and cards alone. A bounded check: the
 * feature's own task in every status, with no plan task or one in every
 * status, spec card ending and filing, and every list of up to three parts.
 */

const STATUSES: TaskStatusName[] = ["open", "active", "done", "dropped"];
const CARDS: SpecCardState[] = ["open", "approved", "closed"];
const MAX_PARTS = 3;

const lists = (length: number): TaskStatusName[][] =>
  length === 0 ? [[]] : lists(length - 1).flatMap((list) => STATUSES.map((s) => [...list, s]));
const PARTS = Array.from({ length: MAX_PARTS + 1 }, (_, length) => lists(length)).flat();
const PLANS: FeatureFacts["plan"][] = [
  undefined,
  ...STATUSES.flatMap((status) =>
    CARDS.flatMap((card) => [false, true].map((filed) => ({ status, card, filed }))),
  ),
];

/** The plan's rules in order, the first that holds naming the state. */
function expected({ epic, plan, parts }: FeatureFacts): string {
  const counted = parts.filter((status) => status !== "dropped");
  const rules: [boolean, string][] = [
    [epic === "dropped", "not listed"],
    [epic === "done", "built"],
    [!!plan?.filed, `building ${counted.filter((s) => s === "done").length}/${counted.length}`],
    [plan?.card === "open", "spec_ready"],
    [plan?.card === "approved", "spec_ready"],
    [plan?.card === "closed" && plan.status === "done", "kept"],
    [true, "interview"],
  ];
  return rules.find(([holds]) => holds)?.[1] ?? "none";
}

describe("a feature's state", () => {
  it("is the one the tasks and cards give it, in every case", () => {
    let cases = 0;
    for (const epic of STATUSES)
      for (const plan of PLANS)
        for (const parts of PARTS) {
          const facts = { epic, ...(plan ? { plan } : {}), parts };
          const reading = featureStateOf(facts);
          const said = !reading
            ? "not listed"
            : reading.state === "building"
              ? `building ${reading.done}/${reading.total}`
              : reading.state;
          expect(said, JSON.stringify(facts)).toBe(expected(facts));
          cases += 1;
        }
    // 4 statuses x 25 plans x 85 part lists.
    expect(cases).toBe(8_500);
  });
});

/**
 * INA-91: the spec read opens only the linked path inside the repository. A
 * bounded check over every path of up to three of these segments.
 */
describe("a spec path", () => {
  const SEGMENTS = ["docs", "login.md", "", ".", "..", "a\\b", "x\u0000y", ":(top)login.md"];
  const paths = [1, 2, 3].flatMap((length) =>
    Array.from({ length }).reduce<string[][]>(
      (all) => all.flatMap((list) => SEGMENTS.map((segment) => [...list, segment])),
      [[]],
    ),
  );

  it("is accepted only when it names a Markdown file inside the repository", () => {
    for (const segments of paths) {
      const path = segments.join("/");
      const inside =
        path !== "" &&
        !path.startsWith(":") &&
        segments.at(-1)?.endsWith(".md") === true &&
        segments.every((s) => !["", ".", "..", "a\\b", "x\u0000y"].includes(s));
      expect(specPathSchema.safeParse(path).success, JSON.stringify(path)).toBe(inside);
    }
    expect(paths).toHaveLength(584);
  });
});
