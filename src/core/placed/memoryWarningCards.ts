import { escapeHtml } from "@shared/cardBodyMarkup";
import type { Card } from "@shared/cards";
import { MEMORY_ALERT_CARD, STOP_WARNED_RUN_OP } from "@shared/hostOps";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { LOAD_STOP_REASONS, type LoadStopReason, type LoadWarning } from "@shared/load";
import { z } from "zod";
import { RUN_LIMIT_BYTES, shortFloorBytes } from "./loadStop";

/**
 * One warning card for each computer whose line finds a memory limit crossed
 * (docs/heavy-runs.md, "A memory warning"). The card only informs: a run is
 * stopped by its button alone.
 */

type CardInput = Omit<Card, "author" | "priority" | "status" | "createdAt" | "replies">;
type ComputerId = string | null;

/** Stop buttons beside Keep running: a card offers at most three choices. */
const STOP_BUTTONS = 2;
/** How long readings must find nothing before the card is taken down, so one low reading does not flap it. */
export const WARNING_CLEAR_MS = 30_000;
/** After a chosen stop, how long the run may take to end before the computer is warned about again. */
export const STOP_SETTLE_MS = 20_000;

const warnedRunArgSchema = z.object({
  card: z.string(),
  computerId: z.string().nullable(),
  /** Each stop button's run, and the limit the card showed it past. */
  stops: z.record(z.string(), z.object({ key: z.string(), why: z.enum(LOAD_STOP_REASONS) })),
});

type Episode = {
  id: string;
  /** What had crossed a limit when the person was last asked: `short`, or a run's key. */
  asked: Set<string>;
  shown: string;
  clearSince?: number;
  answeredAt?: number;
};

export type MemoryWarningTask = { key: string; title: string } | undefined;

export class MemoryWarningCards {
  private readonly episodes = new Map<ComputerId, Episode>();
  private raised = 0;

  constructor(
    private readonly options: {
      raise: (card: CardInput) => void;
      withdraw: (id: string) => void;
      chosen: (id: string) => string | undefined;
      task: (taskId: string) => MemoryWarningTask;
      computerName: (computerId: ComputerId) => string;
      stop: (computerId: ComputerId, key: string, why: LoadStopReason) => void;
      now?: () => number;
      clock?: () => number;
    },
  ) {}

  /** A card from before this start has no line behind it: its buttons would name nothing. */
  restore(cards: Iterable<Card>): void {
    for (const card of cards)
      if (card.author === "host" && card.id.startsWith(MEMORY_ALERT_CARD))
        this.options.withdraw(card.id);
  }

  observe(computerId: ComputerId, warning: LoadWarning | undefined): void {
    const now = (this.options.now ?? (() => performance.now()))();
    let episode = this.episodes.get(computerId);
    if (!warning) {
      if (!episode) return;
      episode.clearSince ??= now;
      if (now - episode.clearSince < WARNING_CLEAR_MS) return;
      if (this.options.chosen(episode.id) === undefined) this.options.withdraw(episode.id);
      this.episodes.delete(computerId);
      return;
    }
    const crossed = [
      ...(warning.short ? ["short"] : []),
      ...warning.runs.filter((run) => run.over).map((run) => run.key),
    ];
    if (episode) {
      episode.clearSince = undefined;
      const chosen = this.options.chosen(episode.id);
      if (chosen !== undefined) {
        episode.answeredAt ??= now;
        const stopFailed = chosen !== "keep" && now - episode.answeredAt >= STOP_SETTLE_MS;
        // A choice to keep running covers what was shown; a new crossing is news.
        if (!stopFailed && crossed.every((each) => episode?.asked.has(each))) return;
        episode = undefined;
      }
    }
    const shown = signature(warning);
    if (episode?.shown === shown) return;
    const id =
      episode?.id ??
      `${MEMORY_ALERT_CARD}${computerId ?? "home"}:${(this.options.clock ?? Date.now)()}:${++this.raised}`;
    this.episodes.set(computerId, {
      id,
      shown,
      asked: new Set([...(episode?.asked ?? []), ...crossed]),
    });
    this.options.raise(this.card(id, computerId, warning));
  }

  stop(arg: string | undefined): void {
    let raw: unknown;
    try {
      raw = JSON.parse(arg ?? "");
    } catch {
      return;
    }
    const parsed = warnedRunArgSchema.safeParse(raw);
    if (!parsed.success) return;
    const { card, computerId, stops } = parsed.data;
    const chosen = this.options.chosen(card);
    const stop = chosen === undefined ? undefined : stops[chosen];
    if (stop) this.options.stop(computerId, stop.key, stop.why);
  }

  private card(id: string, computerId: ComputerId, warning: LoadWarning): CardInput {
    const computer = this.options.computerName(computerId);
    const text = escapeHtml;
    const taskName = (taskId: string) => this.options.task(taskId)?.key ?? taskId;
    const program = (name: string) => name || m.memoryWarningUnknownProgram();
    const limit = size(RUN_LIMIT_BYTES);
    const why = [
      ...(warning.critical ? [m.memoryWarningCritical({ computer })] : []),
      ...freeMemory(computer, warning),
      ...warning.runs.flatMap((run) =>
        run.over && run.declaredBytes !== undefined
          ? [
              m.memoryWarningOver({
                task: taskName(run.taskId),
                program: program(run.program),
                used: size(run.usedBytes),
                asked: size(run.declaredBytes),
                limit,
              }),
            ]
          : [],
      ),
    ];
    const rows = warning.runs
      .map((run) => {
        const task = this.options.task(run.taskId);
        const growth =
          run.grownMs < 1000
            ? m.memoryWarningJustSeen()
            : m.memoryWarningGrew({
                size: `${run.grownBytes < 0 ? "-" : "+"}${size(Math.abs(run.grownBytes))}`,
                seconds: formatNumber(Math.round(run.grownMs / 1000)),
              });
        const cells = [
          task ? `${task.key} ${task.title}` : run.taskId,
          program(run.program),
          size(run.usedBytes),
          run.declaredBytes === undefined ? m.memoryWarningNotAsked() : size(run.declaredBytes),
          growth,
        ];
        return `<tr>${cells.map((cell) => `<td>${text(cell)}</td>`).join("")}</tr>`;
      })
      .join("");
    const heads = [
      m.memoryWarningTask(),
      m.memoryWarningProgram(),
      m.memoryWarningMemory(),
      m.memoryWarningAsked(),
      m.memoryWarningGrowth(),
    ];
    const runs = warning.runs.length
      ? `<h3>${text(m.memoryWarningRunsHeading())}</h3><table><tr>${heads.map((head) => `<th>${text(head)}</th>`).join("")}</tr>${rows}</table>`
      : "";
    const others = warning.others.length
      ? `<h3>${text(m.memoryWarningOthersHeading())}</h3><ul>${warning.others
          .map(
            (other) =>
              `<li>${text(m.memoryWarningOther({ program: other.program, size: size(other.usedBytes), count: formatNumber(other.count) }))}</li>`,
          )
          .join("")}</ul>`
      : "";
    // A run within its ask is offered only while the computer itself is short. Its
    // button is named by the run, so a press on an older drawing never reaches another.
    const stoppable = warning.runs
      .filter((run) => run.over || warning.short)
      .slice(0, STOP_BUTTONS)
      .map((run) => ({
        run,
        action: `stop-${run.key}`,
        why: (run.over ? "over-ask" : "memory-short") satisfies LoadStopReason,
      }));
    const ways = [
      ...(stoppable.length ? [m.memoryWarningWayStop()] : []),
      ...(warning.short ? [m.memoryWarningWayClose()] : []),
      ...(warning.runs.length ? [m.memoryWarningWayAsk()] : []),
    ];
    const body = `<section class="inf-panel">${why.map((line) => `<p><strong>${text(line)}</strong></p>`).join("")}<p>${text(m.memoryWarningNothingStopped())}</p></section>${runs}${others}<h3>${text(m.memoryWarningWays())}</h3><ul>${ways.map((way) => `<li>${text(way)}</li>`).join("")}</ul>`;
    const arg = JSON.stringify({
      card: id,
      computerId,
      stops: Object.fromEntries(
        stoppable.map(({ run, action, why }) => [action, { key: run.key, why }]),
      ),
    });
    return {
      id,
      meta: "Accel",
      title: m.memoryWarningTitle({ computer }),
      body,
      actions: [
        ...stoppable.map(({ run, action }) => ({
          id: action,
          label: m.memoryWarningStop({
            task: taskName(run.taskId),
            program: program(run.program),
          }),
          effect: { kind: "host" as const, op: STOP_WARNED_RUN_OP, arg },
        })),
        { id: "keep", label: m.memoryWarningKeep(), default: true, declines: true },
      ],
    };
  }
}

/** How much memory is free, said as a shortage only when it is under the floor. */
function freeMemory(computer: string, warning: LoadWarning): string[] {
  const { availableBytes, totalBytes } = warning;
  if (availableBytes === undefined) return [];
  const facts = { computer, available: size(availableBytes), total: size(totalBytes) };
  const floor = shortFloorBytes(totalBytes);
  return warning.short && availableBytes < floor
    ? [m.memoryWarningShort({ ...facts, floor: size(floor) })]
    : [m.memoryWarningFree(facts)];
}

function size(bytes: number): string {
  const options = { maximumFractionDigits: 1 };
  return bytes >= 1024 ** 3
    ? m.fseventsdSizeGB({ size: formatNumber(bytes / 1024 ** 3, options) })
    : m.fseventsdSizeMB({ size: formatNumber(bytes / 1024 ** 2, options) });
}

/** What makes the card worth redrawing: who is listed, who is over, and sizes to half a GiB. */
function signature(warning: LoadWarning): string {
  const rough = (bytes: number) => Math.round(bytes / (512 * 1024 ** 2));
  return JSON.stringify([
    warning.short,
    warning.critical,
    warning.runs.map((run) => [run.key, run.over, run.program, rough(run.usedBytes)]),
    warning.others.map((other) => other.program),
  ]);
}
