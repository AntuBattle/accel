import type { ConversationRound } from "@shared/conversation";
import type { CrewLine } from "@shared/crewTranscript";

/** How much of one line's words a pane prints; a pane is read, not archived. */
const WORDS_MAX = 2_000;

/** How many of the newest lines a pane prints when it starts or starts again. */
export const RECENT_LINES = 30;

const cut = (text: string): string => {
  const flat = text.trim();
  return flat.length > WORDS_MAX ? `${flat.slice(0, WORDS_MAX)}…` : flat;
};

/** A line of a crewmate's transcript as plain words, in the Crewmate tab's own marks: a dot, an elbow, a `>`. */
export function crewLineText(line: CrewLine, result: boolean): string[] {
  switch (line.kind) {
    case "brief":
      return [`› ${cut(line.text)}`];
    case "said":
      return [`● ${cut(line.text)}`];
    case "tool":
      return result
        ? [
            `  ⎿ ${line.result?.error ? "failed: " : ""}${line.result?.preview ?? ""} (${line.result?.lines ?? 0} lines)`,
          ]
        : [`● ${line.name}(${line.target})${line.reading ? ` ${line.reading}` : ""}`];
    case "sent":
      return [`> ${cut(line.text)}${line.queued ? " (queued)" : ""}`];
    case "plan":
      return [`● plan: ${cut(line.text)}`];
    case "report":
      return [`● report: ${cut(line.summary)}`];
    case "card":
      return [`● card: ${line.title}`];
    case "change":
      // i18n-exempt: a transcript line printed in the pane's terminal, in the English the task commands print
      return [`● pull request: ${line.title}`];
    case "stopped":
      // i18n-exempt: a transcript line printed in the pane's terminal, in the English the task commands print
      return [`● stopped by ${line.by}`];
    case "compacted":
      // i18n-exempt: a transcript line printed in the pane's terminal, in the English the task commands print
      return ["● earlier lines folded"];
    case "failed":
      return [`● failed: ${cut(line.text)}`];
  }
}

/**
 * What a pane has printed of a transcript, so each poll prints only what is
 * new: a line once, and a tool's answer once, when it arrives.
 */
export class TranscriptPrinter {
  private printed = new Map<string, { call: boolean; result: boolean }>();

  /**
   * The text of what is new in `lines`. `fresh` starts again: the newest
   * `RECENT_LINES` print and everything in `lines` counts as printed.
   */
  next(lines: readonly CrewLine[], fresh: boolean): string {
    if (fresh) this.printed = new Map();
    const out: string[] = [];
    const skipBefore = fresh ? Math.max(0, lines.length - RECENT_LINES) : 0;
    lines.forEach((line, index) => {
      const state = this.printed.get(line.id) ?? { call: false, result: false };
      const hidden = index < skipBefore;
      if (!state.call) {
        state.call = true;
        if (!hidden) out.push(...crewLineText(line, false));
      }
      if (line.kind === "tool" && line.result !== null && !state.result) {
        state.result = true;
        if (!hidden) out.push(...crewLineText(line, true));
      }
      this.printed.set(line.id, state);
    });
    return out.join("\n");
  }
}

/** The first mate's conversation as plain words, oldest first, each message and its reply once. */
export class ConversationPrinter {
  private printed = new Map<string, { asked: boolean; replied: boolean }>();

  next(newestFirst: readonly ConversationRound[], fresh: boolean): string {
    if (fresh) this.printed = new Map();
    const rounds = [...newestFirst].reverse();
    const skipBefore = fresh ? Math.max(0, rounds.length - RECENT_LINES) : 0;
    const out: string[] = [];
    rounds.forEach((round, index) => {
      const state = this.printed.get(round.id) ?? { asked: false, replied: false };
      const hidden = index < skipBefore;
      const asked =
        round.kind === "message" || round.kind === "reply"
          ? round.you
          : round.kind === "choice"
            ? round.label
            : "";
      if (!state.asked) {
        state.asked = true;
        if (!hidden && asked !== "") out.push(`> ${cut(asked)}`);
      }
      const reply =
        round.kind === "message" || round.kind === "reply"
          ? round.reply?.words || round.reply?.text
          : undefined;
      if (reply && !state.replied) {
        state.replied = true;
        if (!hidden) out.push(`● ${cut(reply)}`);
      }
      this.printed.set(round.id, state);
    });
    return out.join("\n");
  }
}
