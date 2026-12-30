import { seedTask } from "@core/tasks/seedTask";
import type { TaskService } from "../../src/core/tasks/taskService";
import { CLAUDE_CREW_PROMPT_MARKER } from "../e2e/crewScripts";

/** Real task-service fixtures for issue #46 update regressions.
 * @journey-area src/core/tasks/
 */
/** Each native regression owns its board sizes; this owner writes the real task store. */
export function seedTaskList(tasks: TaskService, body: string) {
  const seed = JSON.parse(body) as {
    prefix: string;
    working?: number;
    backlog?: number;
    done?: number;
    startable?: boolean;
    family?: number;
    familyRunning?: boolean;
    tree?: boolean;
  };
  for (let i = 0; i < (seed.working ?? 0); i++)
    seedTask(tasks, {
      id: `task-list-${seed.prefix}-w-${i}`,
      title: `Working task ${i} checks the harbour charts`,
      status: "running",
    });
  for (let i = 0; i < (seed.done ?? 0); i++) {
    const done = seedTask(tasks, {
      id: `task-list-${seed.prefix}-d-${i}`,
      title: `Done task ${i} logged the neap tides`,
      status: "completed",
    });
    tasks.close(done.id, {
      status: "done",
      reason: "finished",
      actor: "host",
    });
  }
  for (let i = 0; i < (seed.backlog ?? 0); i++) {
    const title = `Backlog task ${i} maps the channel markers near the old pier`;
    const prompt = `${title} ${CLAUDE_CREW_PROMPT_MARKER}.`;
    seedTask(tasks, {
      id: `task-list-${seed.prefix}-b-${i}`,
      title,
      status: "queued",
      startPolicy: "on-request",
      ...(seed.startable
        ? {
            prompt,
            intent: {
              goal: title,
              userWords: prompt,
              constraints: [{ kind: "read-only" as const }],
            },
          }
        : {}),
    });
  }
  if (seed.family) {
    const parent = seedTask(tasks, {
      id: `task-list-${seed.prefix}-p`,
      title: `Program ${seed.prefix} charts the whole coast`,
      status: "queued",
      startPolicy: "on-request",
    });
    for (let i = 0; i < seed.family; i++) {
      const title = `Part ${i} surveys one stretch of the coast`;
      const prompt = `${title} ${CLAUDE_CREW_PROMPT_MARKER}.`;
      seedTask(tasks, {
        id: `task-list-${seed.prefix}-c-${i}`,
        title,
        parentId: parent.id,
        status: i === 0 && seed.familyRunning ? "running" : "queued",
        ...(i === 0 && seed.familyRunning ? {} : { startPolicy: "on-request" as const }),
        ...(seed.startable
          ? {
              prompt,
              intent: {
                goal: title,
                userWords: prompt,
                constraints: [{ kind: "read-only" as const }],
              },
            }
          : {}),
      });
    }
  }
  return { ok: true, ...(seed.tree ? seedPartsTree(tasks, seed.prefix) : {}) };
}

/**
 * INA-29: a parent in Backlog with a part waiting for Start that has a part of its own, and a finished part, so the
 * phone's record draws its parts tree (Later holding two rows, Done one) and its search finds the parent by words
 * typed in the other order. The keys come back so the journey names each row.
 */
function seedPartsTree(tasks: TaskService, prefix: string) {
  const part = (id: string, title: string, parentId: string) =>
    seedTask(tasks, {
      id: `task-list-${prefix}-${id}`,
      title,
      status: "queued",
      startPolicy: "on-request",
      parentId,
    });
  const parent = seedTask(tasks, {
    id: `task-list-${prefix}-tree`,
    title: "Survey the tide gauges",
    status: "queued",
    startPolicy: "on-request",
  });
  const mount = part("mount", "Mount the tide gauge", parent.id);
  const calibrate = part("calibrate", "Calibrate the tide gauge", mount.id);
  const read = seedTask(tasks, {
    id: `task-list-${prefix}-read`,
    title: "Read the tide gauge",
    status: "completed",
    parentId: parent.id,
  });
  tasks.close(read.id, { status: "done", reason: "finished", actor: "host" });
  return {
    id: parent.id,
    later: { key: mount.key, title: mount.title },
    nested: { key: calibrate.key },
    done: { key: read.key },
  };
}

export function updateTaskList(tasks: TaskService, body: string) {
  const { ids, op } = JSON.parse(body) as {
    ids: string[];
    op: "start" | "done";
  };
  for (const id of ids) {
    if (op === "start") {
      tasks.starts.dispatch(id, {
        workspace: { repoDir: "", worktreeDir: "", branch: "" },
        accountId: null,
        assignee: "crewmate",
      });
      tasks.turns.setActivity(id, "running");
    } else tasks.close(id, { status: "done", reason: "finished", actor: "host" });
  }
  return { ok: true };
}

/** Outside request #1316: Activity opens the dropped record by the key of the work it can restart. */
export function discardChart(tasks: TaskService) {
  const discarded = seedTask(tasks, {
    id: "discarded-chart",
    title: "Chart the outer harbour",
    status: "idle",
    intent: {
      goal: "Chart the outer harbour before the storm.",
      userWords: "chart the outer harbour before the storm",
    },
  });
  tasks.close(discarded.id, { status: "dropped", reason: "discarded", actor: "captain" });
  tasks.placement.markWorkspaceRemoved(discarded.id);
  return { key: discarded.key };
}

/** INF-944 item 4: an Activity list longer than the screen, so scrolling it makes the tabs recede. */
export function longActivity(tasks: TaskService, taskId: string) {
  for (let line = 1; line <= 30; line++)
    tasks.turns.recordReport(taskId, {
      text: `Checked the harbour chart (${line})`,
      summary: `Checked the harbour chart (${line})`,
    });
  return { newest: "Checked the harbour chart (30)" };
}
