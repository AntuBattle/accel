/**
 * The data file behind the app's replay part (docs/card-authoring.md, "Parts by
 * reference"): recorded steps a card draws as a grid or a timeline with a
 * scrubber. One owner states the shape - the host checks it when a card is
 * emitted (`verifyCardImages`) and the part bundles this same module to read
 * the file, so a file the host accepted is a file the part draws.
 *
 * Version 1:
 * `{ version: 1, layout: "grid" | "timeline", title?, items: [{ id, label? }],
 * states: { <key>: { label, tone } }, initial: <key>, steps: [{ label,
 * changes: [{ item: <id>, state: <key> }] }] }`. Every item starts in
 * `initial`; each step moves the items it names to the state it names.
 */

export const REPLAY_VERSION = 1;

/** The theme tokens a state may be drawn in, one per kind of real state. */
export const REPLAY_TONES = ["ok", "warn", "danger", "idle", "accent"] as const;
export type ReplayTone = (typeof REPLAY_TONES)[number];

export type ReplayData = {
  version: typeof REPLAY_VERSION;
  layout: "grid" | "timeline";
  title?: string;
  items: { id: string; label?: string }[];
  states: Record<string, { label: string; tone: ReplayTone }>;
  initial: string;
  steps: { label: string; changes: { item: string; state: string }[] }[];
};

/**
 * Physical limits of what one card can draw: a canvas of this many squares or
 * step columns is still read at a glance, and a file past them is better cut
 * into a replay of the wanted part.
 */
export const REPLAY_MAX_ITEMS = 10_000;
export const REPLAY_MAX_STEPS = 5_000;
export const REPLAY_MAX_STATES = 8;
/** A timeline draws a row per item, so it takes far fewer than a grid's squares. */
export const REPLAY_MAX_TIMELINE_ITEMS = 400;
export const REPLAY_MAX_WORDS = 200;

export type ReplayRead = { replay: ReplayData } | { problem: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const words = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= REPLAY_MAX_WORDS;

// i18n-exempt: served to the card's author, a model, and shown to a person only for a file the host already refused
const PROBLEM = {
  notObject: () => "the file must be a JSON object.",
  version: () => `"version" must be ${REPLAY_VERSION}, the shape this app draws.`,
  layout: () =>
    '"layout" must be "grid" (a square per item) or "timeline" (a row per item over time).',
  title: () => `"title" must be words of at most ${REPLAY_MAX_WORDS} characters.`,
  noItems: () => '"items" must list at least one item, each { "id": text, "label"?: text }.',
  tooManyItems: (layout: string, limit: number, found: number) =>
    `a ${layout} draws at most ${limit} items and this file has ${found}${
      layout === "timeline" ? '; use "layout": "grid" or replay a part of the run' : ""
    }.`,
  itemId: (at: number) => `items[${at}] needs an "id" of words.`,
  itemLabel: (at: number) =>
    `items[${at}].label must be words of at most ${REPLAY_MAX_WORDS} characters.`,
  repeatedId: (at: number, id: string) => `items[${at}] repeats the id "${id}".`,
  noStates: () => '"states" must name each state as "<key>": { "label": text, "tone": ... }.',
  tooManyStates: (found: number) =>
    `"states" names at most ${REPLAY_MAX_STATES} states and this file names ${found}.`,
  stateLabel: (key: string) => `states.${key} needs a "label" of words.`,
  stateTone: (key: string) => `states.${key}.tone must be one of ${REPLAY_TONES.join(", ")}.`,
  initial: (keys: string[]) => `"initial" must name one of the states: ${keys.join(", ")}.`,
  noSteps: () => '"steps" must list at least one step, each { "label": text, "changes": [...] }.',
  tooManySteps: (found: number) =>
    `a replay holds at most ${REPLAY_MAX_STEPS} steps and this file has ${found}.`,
  stepLabel: (at: number) => `steps[${at}] needs a "label" of words.`,
  stepChanges: (at: number) =>
    `steps[${at}] needs "changes", a list of { "item": id, "state": key }, possibly empty.`,
  changeItem: (at: number, row: number) =>
    `steps[${at}].changes[${row}].item must be the id of one of the items.`,
  changeState: (at: number, row: number, keys: string[]) =>
    `steps[${at}].changes[${row}].state must name one of the states: ${keys.join(", ")}.`,
  notJson: (reason: string) => `not JSON: ${reason}`,
};

/** A file's value as replay data, or the first thing wrong with it, in words the author can act on. */
export function readReplay(value: unknown): ReplayRead {
  const bad = (problem: string): ReplayRead => ({ problem });
  if (!isRecord(value)) return bad(PROBLEM.notObject());
  if (value.version !== REPLAY_VERSION) return bad(PROBLEM.version());
  if (value.layout !== "grid" && value.layout !== "timeline") return bad(PROBLEM.layout());
  if (value.title !== undefined && !words(value.title)) return bad(PROBLEM.title());
  const { items, states, steps } = value;
  if (!Array.isArray(items) || items.length === 0) return bad(PROBLEM.noItems());
  const itemLimit = value.layout === "timeline" ? REPLAY_MAX_TIMELINE_ITEMS : REPLAY_MAX_ITEMS;
  if (items.length > itemLimit)
    return bad(PROBLEM.tooManyItems(value.layout, itemLimit, items.length));
  const ids = new Set<string>();
  for (const [at, item] of items.entries()) {
    if (!isRecord(item) || !words(item.id)) return bad(PROBLEM.itemId(at));
    if (item.label !== undefined && !words(item.label)) return bad(PROBLEM.itemLabel(at));
    if (ids.has(item.id)) return bad(PROBLEM.repeatedId(at, item.id));
    ids.add(item.id);
  }
  if (!isRecord(states) || Object.keys(states).length === 0) return bad(PROBLEM.noStates());
  const keys = Object.keys(states);
  if (keys.length > REPLAY_MAX_STATES) return bad(PROBLEM.tooManyStates(keys.length));
  for (const key of keys) {
    const state = states[key];
    if (!isRecord(state) || !words(state.label)) return bad(PROBLEM.stateLabel(key));
    if (!REPLAY_TONES.includes(state.tone as ReplayTone)) return bad(PROBLEM.stateTone(key));
  }
  if (typeof value.initial !== "string" || !keys.includes(value.initial)) {
    return bad(PROBLEM.initial(keys));
  }
  if (!Array.isArray(steps) || steps.length === 0) return bad(PROBLEM.noSteps());
  if (steps.length > REPLAY_MAX_STEPS) return bad(PROBLEM.tooManySteps(steps.length));
  for (const [at, step] of steps.entries()) {
    if (!isRecord(step) || !words(step.label)) return bad(PROBLEM.stepLabel(at));
    if (!Array.isArray(step.changes)) return bad(PROBLEM.stepChanges(at));
    for (const [row, change] of step.changes.entries()) {
      if (!isRecord(change) || typeof change.item !== "string" || !ids.has(change.item)) {
        return bad(PROBLEM.changeItem(at, row));
      }
      if (typeof change.state !== "string" || !keys.includes(change.state)) {
        return bad(PROBLEM.changeState(at, row, keys));
      }
    }
  }
  return { replay: value as unknown as ReplayData };
}

/** The same check for a file's text, as the host reads a data file. */
export function readReplayText(text: string): ReplayRead {
  try {
    return readReplay(JSON.parse(text));
  } catch (error) {
    return { problem: PROBLEM.notJson(error instanceof Error ? error.message : String(error)) };
  }
}

/**
 * Walks a replay: the state of every item after `position` steps (0 is before
 * any), as an index into `keys`, with the count in each state. Moving one step
 * forward applies only that step; any other move replays from the start.
 */
export class ReplayWalk {
  readonly keys: string[];
  readonly states: Uint8Array;
  readonly counts: number[];
  position = 0;
  private readonly slot: Map<string, number>;
  private readonly index: Map<string, number>;
  private readonly first: number;

  constructor(readonly replay: ReplayData) {
    this.keys = Object.keys(replay.states);
    this.slot = new Map(this.keys.map((key, at) => [key, at]));
    this.index = new Map(replay.items.map((item, at) => [item.id, at]));
    this.first = this.slot.get(replay.initial) ?? 0;
    this.states = new Uint8Array(replay.items.length).fill(this.first);
    this.counts = this.keys.map(() => 0);
    this.counts[this.first] = replay.items.length;
  }

  /** Moves to `position`, clamped to the steps there are. */
  goTo(position: number): void {
    const target = Math.max(0, Math.min(this.replay.steps.length, Math.trunc(position)));
    if (target < this.position || target > this.position + 1) {
      this.states.fill(this.first);
      this.position = 0;
    }
    while (this.position < target) this.apply(this.replay.steps[this.position++]);
    this.position = target;
    this.counts.fill(0);
    for (const state of this.states) this.counts[state] = (this.counts[state] ?? 0) + 1;
  }

  private apply(step: ReplayData["steps"][number] | undefined): void {
    for (const change of step?.changes ?? []) {
      this.states[this.index.get(change.item) ?? 0] = this.slot.get(change.state) ?? 0;
    }
  }
}
