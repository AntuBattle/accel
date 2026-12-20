import type { Card } from "@shared/cards";
import { nowGroupOf } from "@shared/nowPanel";
import { partWordOf } from "@shared/recordAttention";
import { taskStatusOf } from "@shared/taskPresentation";
import type { TaskTreeChoice, TaskTreeNode, TaskView } from "@shared/tasks";
import type { TaskEvent } from "../storage/taskEventStore";

/**
 * A record's whole parts tree (`docs/task-record.md`, "The parts tree"):
 * every task under it, each listed after its parent and among its siblings
 * in filing order, read from the views the record read for them.
 */
export function treeNodesOf(
  rootId: string,
  views: ReadonlyMap<string, TaskView>,
  childrenOf: (id: string) => readonly { id: string }[],
): TaskTreeNode[] {
  const nodes: TaskTreeNode[] = [];
  const seen = new Set([rootId]);
  const walk = (parentId: string) => {
    for (const child of childrenOf(parentId)) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const view = views.get(child.id);
      if (!view) continue;
      const reading = taskStatusOf(view);
      const group = nowGroupOf(view);
      nodes.push({
        id: view.id,
        parentId,
        key: view.key || view.id,
        title: view.title,
        ...(view.shortTitle ? { shortTitle: view.shortTitle } : {}),
        status: view.status,
        closedReason: view.closedReason,
        // The tree's group list is published and closed, so older views refuse a
        // new member; a blocked step's mark is queued already, and every reader
        // of this group only splits Later from Now.
        group: group === "waitingOnWork" ? "queued" : group,
        mark: reading.mark,
        word: partWordOf(view),
        ...(reading.reason ? { wait: reading.reason } : {}),
        parts: view.children.total,
      });
      walk(child.id);
    }
  };
  walk(rootId);
  return nodes;
}

/**
 * What the captain chose on the cards of one task: each card's title, the
 * button pressed and the labels picked for the body's own questions. A card
 * that ended with none of its buttons, or that the captain did not end,
 * names no choice.
 */
export function choicesOf(
  taskId: string,
  timeline: readonly TaskEvent[],
  card: (cardId: string) => Card | undefined,
): TaskTreeChoice[] {
  const choices: TaskTreeChoice[] = [];
  for (const event of timeline) {
    if (event.kind !== "card_resolved" || event.actor !== "captain") continue;
    const data = event.data ?? {};
    const cardId = typeof data.cardId === "string" ? data.cardId : event.ref;
    if (!cardId) continue;
    const found = card(cardId);
    const action = typeof data.action === "string" ? data.action : undefined;
    const chosen = found?.actions.find((each) => each.id === action)?.label;
    const answers = (Array.isArray(data.answers) ? data.answers : []).flatMap((entry) => {
      const answer = entry as { name?: unknown; values?: unknown; labels?: unknown };
      if (typeof answer.name !== "string") return [];
      const picked = Array.isArray(answer.labels) ? answer.labels : answer.values;
      const labels = (Array.isArray(picked) ? picked : []).filter(
        (label): label is string => typeof label === "string" && label !== "",
      );
      return labels.length > 0 ? [{ question: answer.name, labels }] : [];
    });
    if (chosen === undefined && answers.length === 0) continue;
    choices.push({
      taskId,
      cardId,
      cardTitle: found?.title ?? event.text.replace(/^card "(.*)": .*$/, "$1"),
      ...(chosen !== undefined ? { chosen } : {}),
      answers,
      at: event.at,
    });
  }
  return choices;
}
