/**
 * A plan's later part (INA-29's approved plan, part later-parts; docs/task-graph.md,
 * "A part the plan puts off"): a phase the plan puts off files on request in the
 * backlog, under the plan's parent or under the plan, with its needs as waits, and its
 * row on the plan card says it waits for the captain's Start.
 */
import { describe, expect, it } from "vitest";
import { fakeCrewTimersEachTest, intentOf, tick } from "../../../tests/helpers/crewHarness";
import { GUARD, lines, plannerWithPlanCard, strip } from "../../../tests/helpers/planCards";
import { planChainRefusal } from "../tasks/planChain";

fakeCrewTimersEachTest();

type Harness = Awaited<ReturnType<typeof plannerWithPlanCard>>;

const CERN = {
  id: "cern",
  title: "Run the audit at CERN",
  goal: "Later, at CERN, as its own plan: audit the detector readout.",
  kind: "plan" as const,
  later: true as const,
  needs: [{ on: "guard" }],
};

async function approveAndFile(h: Harness) {
  h.supervisor.cardActions.act(h.plan.id, "build", "chrome", { answers: [] });
  await tick();
  const started = h.supervisor.startPlan(h.taskId);
  if ("refused" in started) throw new Error(started.refused);
  await tick();
  return new Map(
    started.filed.map((entry) => [entry.id, h.tasks.get(entry.task.id) ?? entry.task]),
  );
}

describe("a later part of an approved plan", () => {
  it("files on request in the backlog under the plan, waiting on its need, while the other part starts", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD, CERN], required_actions: [] });
    const filed = await approveAndFile(h);
    const cern = filed.get("cern");
    const guard = filed.get("guard");
    expect(cern).toMatchObject({ startPolicy: "on-request", status: "open", parentId: h.taskId });
    expect(h.tasks.graph.waitingOn(cern?.id as string).map((row) => row.id)).toEqual([guard?.id]);
    expect(guard?.startPolicy).toBe("when-ready");
    expect(cern?.intent?.constraints).toContainEqual({
      kind: "free",
      text: expect.stringContaining("waits in the backlog for the captain's Start"),
    });
  });

  it("files a plan's only part under the plan, so the part has a parent to keep open", async () => {
    const h = await plannerWithPlanCard({
      parts: [{ ...CERN, needs: [] }],
      required_actions: [],
    });
    const [cern] = [...(await approveAndFile(h)).values()];
    expect(cern).toMatchObject({ startPolicy: "on-request", parentId: h.taskId });
  });

  it("files under the plan's own parent when it has one", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD, CERN], required_actions: [] });
    const stream = h.supervisor.intake.plan({
      title: "Audit the readout",
      intent: intentOf("audit the readout"),
    });
    h.tasks.setParent(h.taskId, stream.id, "firstmate");
    expect((await approveAndFile(h)).get("cern")?.parentId).toBe(stream.id);
  });

  it("says on its row that it waits for the captain's Start", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD, CERN], required_actions: [] });
    const body = h.cardStore.listOpen().find((card) => card.taskId === h.taskId)?.body ?? "";
    expect(lines(strip(body))).toContain(
      "Waits in the backlog for your Start, and starts only once part 1 merges",
    );
  });
});

describe("a later part's declaration", () => {
  it("is refused when another part or a step needs it, or it waits for an event", async () => {
    const h = await plannerWithPlanCard({ parts: [GUARD], required_actions: [] });
    const deps = { tasks: h.tasks, repos: h.repos };
    const after = {
      id: "after",
      title: "After it",
      goal: "Follow the audit.",
      kind: "implement" as const,
      needs: [{ on: "cern", moment: "approved" as const }],
    };
    expect(planChainRefusal(deps, h.taskId, [{ ...CERN, needs: [] }, after], [], {})).toContain(
      "which is later",
    );
    expect(
      planChainRefusal(deps, h.taskId, [{ ...CERN, needs: [] }], ["step"], { step: ["cern"] }),
    ).toContain("later part among its prerequisites");
    const event = { integration: "github", event: "release", why: "the 1.8.0 release" };
    expect(
      planChainRefusal(deps, h.taskId, [{ ...CERN, needs: [], waits_for: event }], [], {}),
    ).toContain("waits for the captain's Start");
  });
});
