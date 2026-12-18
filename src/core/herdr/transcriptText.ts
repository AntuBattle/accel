import type { ConversationRound } from "@shared/conversation";
import type { CrewLine } from "@shared/crewTranscript";
import * as m from "@shared/i18n/messages.generated";

/** How much of one line's words a pane prints; a pane is read, not archived. */
const WORDS_MAX = 2_000;

/** How many of the newest lines a pane prints when it starts or starts again. */
export const RECENT_LINES = 30;

/**
 * The text without the control characters a terminal obeys (C0 except
 * newline and tab, DEL, C1): a file or page a crewmate read can hold an
 * escape sequence, and a pane's terminal would run it - set a title, write
 * the clipboard, redraw the screen.
 */
export function withoutControls(text: string): string {
  let plain = "";
  for (const char of text) {
    const code = char.charCodeAt(0);
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    if (!control || code === 0x0a || code === 0x09) plain += char;
  }
  return plain;
}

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
            `  ⎿ ${(line.result?.error ? m.herdrTranscriptResultFailed : m.herdrTranscriptResult)({
              preview: line.result?.preview ?? "",
              lines: String(line.result?.lines ?? 0),
            })}`,
          ]
        : [`● ${line.name}(${line.target})${line.reading ? ` ${line.reading}` : ""}`];
    case "sent":
      return [
        `> ${line.queued ? m.herdrTranscriptQueued({ text: cut(line.text) }) : cut(line.text)}`,
      ];
    case "plan":
      return [`● ${m.herdrTranscriptPlan({ text: cut(line.text) })}`];
    case "report":
      return [`● ${m.herdrTranscriptReport({ summary: cut(line.summary) })}`];
    case "card":
      return [`● ${m.herdrTranscriptCard({ title: line.title })}`];
    case "change":
      return [`● ${m.herdrTranscriptPullRequest({ title: line.title })}`];
    case "stopped":
      return [`● ${m.herdrTranscriptStopped({ by: line.by })}`];
    case "compacted":
      return [`● ${m.herdrTranscriptFolded()}`];
    case "failed":
      return [`● ${m.herdrTranscriptFailed({ text: cut(line.text) })}`];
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
