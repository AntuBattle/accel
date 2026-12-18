import { CARD_REPLY_MAX_CHARS } from "@shared/cardAnswers";
import { type Card, CONVERSE_TEXT_MAX_CHARS } from "@shared/cards";
import {
  type CrewTranscript,
  transcriptAfter,
  transcriptHeld,
  transcriptTail,
} from "@shared/crewTranscript";
import { HERDR_FIRST_MATE, herdrPaneTitle, herdrStateOf, type MirrorAgent } from "@shared/herdr";
import * as m from "@shared/i18n/messages.generated";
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
      name: HERDR_FIRST_MATE,
      label: m.crewmateFirstmate(),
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
  const crew = new Map<string, { printer: TranscriptPrinter; held: CrewTranscript | null }>();
  const firstMate = new ConversationPrinter();
  const find = (name: string) => agents().find((agent) => agent.name === name);
  return {
    async read(name, fresh) {
      const agent = find(name);
      if (!agent) {
        crew.delete(name);
        return null;
      }
      const title = herdrPaneTitle(agent);
      if (agent.taskId === null) {
        const page = await dispatch("inf:conversation:thread", [{ limit: 30 }]);
        return { title, text: firstMate.next(page.rounds, fresh) };
      }
      const seen = crew.get(name) ?? { printer: new TranscriptPrinter(), held: null };
      crew.set(name, seen);
      // A read that names the revision this pane holds answers in a few bytes
      // while the transcript has not moved, which is nearly every poll.
      const held = fresh ? null : seen.held;
      const read = await dispatch("inf:tasks:crewmate", [agent.taskId, held?.revision]);
      const next = held
        ? transcriptAfter(held, read)
        : transcriptHeld(read) || transcriptTail(read)
          ? null
          : read;
      if (next === null) seen.held = null;
      if (next === null || next === held) return { title, text: "" };
      seen.held = next;
      return { title, text: seen.printer.next(next.lines, fresh) };
    },
    lineMax(name) {
      const agent = find(name);
      if (!agent) return null;
      return agent.taskId === null ? CONVERSE_TEXT_MAX_CHARS : CARD_REPLY_MAX_CHARS;
    },
    async send(name, text) {
      const agent = find(name);
      if (!agent) return { ok: false, text: m.herdrPaneAgentEnded() };
      const line = text.trim();
      if (line === "") return { ok: false, text: m.herdrPaneNothingToSend() };
      if (agent.taskId === null) {
        await dispatch("inf:converse", [line]);
        return { ok: true };
      }
      const result = await dispatch("inf:task:steer", [agent.taskId, line]);
      return result.ok ? { ok: true } : { ok: false, text: result.text };
    },
  };
}
