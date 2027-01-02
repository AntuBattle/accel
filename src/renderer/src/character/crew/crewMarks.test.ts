// A project past the limit shows as one mark in place of its crewmates (the
// Appearance limit's ask, INA-113; docs/crew-orbits.md, "A project as one
// mark"). Both checks below are bounded: they run every case up to the bound
// on the real counting and the real stage model.

import { type CrewMarkLimit, crewMarksOf, markedCrewOf } from "@shared/crewMarks";
import type { DeviceView } from "@shared/devices";
import { projectPillsOf } from "@shared/projectFocus";
import type { TaskView } from "@shared/tasks";
import { describe, expect, it } from "vitest";
import { ComputerOrbits } from "./computers";

const PROJECTS = ["a", "b"].map((id) => ({
  id,
  key: id.toUpperCase(),
  name: `Project ${id}`,
  archived: false,
  repo: { name: id, delivery: "direct-pr" as const, autonomy: false },
}));
const LIMITS: CrewMarkLimit[] = ["off", 0, 1, 2, 3, 4];

const task = (id: string, projectId: string, patch: Partial<TaskView> = {}): TaskView =>
  ({
    id,
    projectId,
    kind: "work",
    status: "active",
    activity: "running",
    priority: 2,
    ...patch,
  }) as TaskView;

/** Every way to put up to `most` crew in project a, project b or a project with no pill. */
function rosters(most: number): string[][] {
  const out: string[][] = [[]];
  for (let length = 1; length <= most; length++) {
    for (const shorter of out.filter((roster) => roster.length === length - 1))
      for (const project of ["a", "b", ""]) out.push([...shorter, project]);
  }
  return out;
}

const device: DeviceView = { id: "peer", kind: "work", name: "Peer", pairedAt: 1, inReach: true };

type Stage = { name: string; devices: DeviceView[]; grouping: "project" | "none" | null };
const STAGES: Stage[] = [
  { name: "one computer", devices: [], grouping: null },
  { name: "several computers", devices: [device], grouping: null },
  { name: "grouped by project", devices: [device], grouping: "project" },
  { name: "no grouping", devices: [device], grouping: "none" },
];

function stageOf(stage: Stage, tasks: readonly TaskView[]): ComputerOrbits {
  const model = new ComputerOrbits(0, () => 0.5);
  model.configure(stage.devices);
  if (stage.grouping)
    model.setGrouping({
      grouping: stage.grouping,
      projects: PROJECTS.map((p) => ({ id: p.id, name: p.name, builtIn: false })),
      projectOf: (id) => tasks.find((t) => t.id === id)?.projectId,
      focus: null,
    });
  tasks.forEach((t, i) => {
    model.setPlacement(t.id, stage.devices.length && i % 2 ? "peer" : null);
    model.spawn(t.id, "working", 0, true);
  });
  return model;
}

describe("project marks on the stage", () => {
  it.each(STAGES)(
    "draw every crewmate on its own or count it in exactly one mark, with $name, across every change of limit",
    (stage) => {
      const wrong: string[] = [];
      for (const roster of rosters(5)) {
        const tasks = roster.map((project, i) => task(`c${i}`, project));
        const model = stageOf(stage, tasks);
        const { projects } = projectPillsOf({ projects: PROJECTS, tasks });
        for (const limit of [...LIMITS, ...[...LIMITS].reverse()]) {
          const marks = crewMarksOf(projects, tasks, limit);
          model.setStowed(markedCrewOf(marks));
          const drawn = model.present();
          const counted = [...marks.marks.flatMap((m) => m.crew), ...(marks.more?.crew ?? [])];
          for (const { id, projectId } of tasks) {
            const size = tasks.filter((t) => t.projectId === projectId).length;
            const expectsMark = limit !== "off" && projectId !== "" && size > limit;
            const times = [drawn, counted].map((list) => list.filter((x) => x === id).length);
            const want = expectsMark ? [0, 1] : [1, 0];
            if (times.join() !== want.join())
              wrong.push(`${roster.join()} limit ${limit} ${id}: drawn,counted = ${times.join()}`);
          }
          if (model.held().length !== tasks.length)
            wrong.push(`${roster.join()} limit ${limit}: holds ${model.held().length}`);
        }
      }
      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );

  it.each(STAGES)(
    "keep a marked crewmate's state through any order of up to five changes, with $name",
    (stage) => {
      const changes = ["mark", "unmark", "start", "close", "work", "rest"] as const;
      const wrong: string[] = [];
      const run = (order: readonly (typeof changes)[number][]) => {
        const model = stageOf(stage, [task("c0", "a")]);
        let marked = false;
        let alive = true;
        let status = "working";
        for (const change of order) {
          if (change === "mark" || change === "unmark") {
            marked = change === "mark";
            model.setStowed(new Set(marked ? ["c0"] : []));
          } else if (change === "close") {
            alive = false;
            model.leave("c0", "away", 0);
          } else if (change === "start") {
            if (!alive) status = "working";
            alive = true;
            model.spawn("c0", status as "working" | "idle", 0, true);
          } else {
            status = change === "work" ? "working" : "idle";
            model.setStatus("c0", status as "working" | "idle");
          }
        }
        const got = [model.present().length, model.held().length, alive && model.statusOf("c0")];
        const want = [alive && !marked ? 1 : 0, alive ? 1 : 0, alive && status];
        if (got.join() !== want.join()) wrong.push(`${order.join()}: ${got} not ${want}`);
      };
      const every = (order: (typeof changes)[number][]) => {
        run(order);
        if (order.length < 5) for (const change of changes) every([...order, change]);
      };
      every([]);
      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );

  it("counts active crewmates only, and shows past eight marks as one more", () => {
    const projects = Array.from({ length: 11 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      working: 1,
      idle: 0,
    }));
    const tasks = [
      ...projects.map((p) => task(`c-${p.id}`, p.id)),
      task("done", "p0", { status: "done" }),
      task("card", "p0", { kind: "card" as TaskView["kind"] }),
    ];
    const marks = crewMarksOf(projects as never, tasks, 0);
    expect(marks.marks.map((m) => m.id)).toEqual([..."01234567"].map((i) => `p${i}`));
    expect(marks.marks[0]?.crew).toEqual(["c-p0"]);
    expect(marks.more).toEqual({ projects: 3, crew: ["c-p8", "c-p9", "c-p10"] });
  });
});
