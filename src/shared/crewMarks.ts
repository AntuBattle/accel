import type { ProjectPill } from "./projectFocus";
import type { TaskView } from "./tasks";

/**
 * Which projects the stage draws as one still mark in place of their crewmates
 * (docs/crew-orbits.md, "A project as one mark"). Pure: every crewmate is
 * either drawn on its own or counted in exactly one mark.
 */

/** A project with more crewmates than this is a mark; `"off"` draws every crewmate. */
export type CrewMarkLimit = number | "off";

/** Marks past this many share one last mark. */
export const CREW_MARKS_SHOWN = 8;

export type ProjectMark = Pick<ProjectPill, "id" | "name" | "working" | "idle"> & {
  /** The crewmates counted here, by task id. */
  crew: readonly string[];
};

export type CrewMarks = {
  marks: readonly ProjectMark[];
  /** The projects past the eighth, sharing one mark; null while there are none. */
  more: { projects: number; crew: readonly string[] } | null;
};

export type CrewMarkTask = Pick<TaskView, "id" | "kind" | "status" | "projectId">;

export function crewMarksOf(
  projects: readonly ProjectPill[],
  tasks: readonly CrewMarkTask[],
  limit: CrewMarkLimit,
): CrewMarks {
  if (limit === "off") return { marks: [], more: null };
  const crew = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.kind !== "work" || task.status !== "active") continue;
    const ids = crew.get(task.projectId);
    if (ids) ids.push(task.id);
    else crew.set(task.projectId, [task.id]);
  }
  const over = projects.flatMap(({ id, name, working, idle }) => {
    const ids = crew.get(id);
    return ids && ids.length > limit ? [{ id, name, working, idle, crew: ids }] : [];
  });
  const rest = over.slice(CREW_MARKS_SHOWN);
  return {
    marks: over.slice(0, CREW_MARKS_SHOWN),
    more: rest.length ? { projects: rest.length, crew: rest.flatMap((mark) => mark.crew) } : null,
  };
}

/** Every crewmate a mark counts, who is therefore not drawn on its own. */
export function markedCrewOf({ marks, more }: CrewMarks): ReadonlySet<string> {
  return new Set([...marks.flatMap((mark) => mark.crew), ...(more?.crew ?? [])]);
}
