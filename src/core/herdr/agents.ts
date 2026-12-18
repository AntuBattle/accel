import type { Card } from "@shared/cards";
import { HERDR_FIRST_MATE_TAB, herdrStateOf, type MirrorAgent } from "@shared/herdr";
import type { TaskView } from "@shared/tasks";
import type { CoreServices } from "../coreServices";
import type { CoreDispatch } from "../dispatcher";
import type { PaneAgents } from "./door";
import { ConversationPrinter, TranscriptPrinter } from "./transcriptText";

/** An agent the mirror shows, and the task it is when it is a crewmate (the first mate has none). */
export type AgentRow = MirrorAgent & { taskId: string | null };

/** The board's facts the mirror reads, so the rule below is tested without a core. */
export type LiveFacts = {
  tasks: readonly Pick<
    TaskView,
    "id" | "key" | "title" | "status" | "activity" | "startedAt" | "waitingCardId" | "place"
  >[];
  cards: readonly Pick<Card, "id" | "title" | "taskId" | "author" | "actions">[];
  firstMateBusy: boolean;
};

/**
 * Every agent Accel runs on this computer: the first mate, and each task a
 * crewmate here is working, which is a started task not yet closed and not
 * placed on another computer.
 */
export function liveAgents(facts: LiveFacts): AgentRow[] {
  const waiting = (card: LiveFacts["cards"][number]) => card.actions.length > 0;
  const firstMateCard = facts.cards.find(
    (card) => card.author === "firstmate" && !card.taskId && waiting(card),
  );
  const agents: AgentRow[] = [
    {
      name: HERDR_FIRST_MATE_TAB,
      title: "",
      taskId: null,
      ...herdrStateOf({
        running: facts.firstMateBusy,
        waitingCardTitle: firstMateCard?.title ?? null,
      }),
    },
  ];
  for (const task of facts.tasks) {
    if (task.status !== "active" || task.startedAt == null || task.place) continue;
    const card = task.waitingCardId
      ? facts.cards.find((candidate) => candidate.id === task.waitingCardId)
      : undefined;
    agents.push({
      name: task.key,
      title: task.title,
      taskId: task.id,
      ...herdrStateOf({
        running: task.activity === "running" || task.activity === "starting",
        waitingCardTitle: task.waitingCardId ? (card?.title ?? task.title) : null,
      }),
    });
  }
  return agents;
}

/** The agents of the running core. */
export function agentsOf(services: CoreServices): AgentRow[] {
  return liveAgents({
    tasks: services.taskProtocol.board().tasks,
    cards: services.supervisor.cards.snapshot(),
    firstMateBusy: services.firstmate.isBusy(),
  });
}

/**
 * What the door answers for each Accel pane: the agent's transcript as the
 * Crewmate tab reads it, and a typed line sent the way the tab's prompt
 * sends it (`inf:task:steer`), or for the first mate the way the message
 * box does (`inf:converse`).
 */
export function paneAgents(dispatch: CoreDispatch, agents: () => readonly AgentRow[]): PaneAgents {
  const crew = new Map<string, TranscriptPrinter>();
  const firstMate = new ConversationPrinter();
  const find = (name: string) => agents().find((agent) => agent.name === name);
  return {
    async read(name, fresh) {
      const agent = find(name);
      if (!agent) return null;
      const title = `Accel · ${agent.name}${agent.title ? ` · ${agent.title}` : ""}`;
      if (agent.taskId === null) {
        const page = await dispatch("inf:conversation:thread", [{ limit: 30 }]);
        return { title, text: firstMate.next(page.rounds, fresh) };
      }
      const read = await dispatch("inf:tasks:crewmate", [agent.taskId]);
      const printer = crew.get(name) ?? new TranscriptPrinter();
      crew.set(name, printer);
      return { title, text: "lines" in read ? printer.next(read.lines, fresh) : "" };
    },
    async send(name, text) {
      const agent = find(name);
      // i18n-exempt: a refusal the pane's command prints in its terminal, in the English the task commands print
      if (!agent) return { ok: false, text: "This agent has ended." };
      const line = text.trim();
      // i18n-exempt: a refusal the pane's command prints in its terminal, in the English the task commands print
      if (line === "") return { ok: false, text: "There is nothing to send." };
      if (agent.taskId === null) {
        await dispatch("inf:converse", [line]);
        return { ok: true };
      }
      const result = await dispatch("inf:task:steer", [agent.taskId, line]);
      return result.ok ? { ok: true } : { ok: false, text: result.text };
    },
  };
}
