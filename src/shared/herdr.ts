/**
 * The Herdr terminal and the mirror that shows Accel's agents in Herdr
 * (docs/herdr.md).
 *
 * Herdr (herdr.dev) is a terminal workspace manager for coding agents. It
 * lists an agent for a pane when a program running there reports one, which
 * is how Accel's agents appear in it without a change to Herdr.
 */

/** The program the card runs and the mirror drives. */
export const HERDR_PROGRAM = "herdr";

/** `pane report-agent --source`: stable and unique to Accel, never `herdr:`-prefixed. */
export const HERDR_SOURCE = "accel";

/** `pane report-agent --agent`: the name Herdr shows for every Accel pane. */
export const HERDR_AGENT = "accel";

/** The Herdr workspace that holds one tab for each live Accel agent. */
export const HERDR_WORKSPACE = "Accel";

/** The first mate's identity among Accel's agents; a crewmate's is its task key. Its tab and pane show a label in the person's language instead. */
export const HERDR_FIRST_MATE = "firstmate";

/** A setting a test or a development run names a Herdr session by; a person's run uses the default one. */
export const HERDR_SESSION_ENV = "INFINITARY_HERDR_SESSION";

/** What an Accel agent is doing, in Herdr's own three words. */
export type HerdrState = "working" | "blocked" | "idle";

/** One live Accel agent as the mirror shows it. */
export type MirrorAgent = {
  /** Its identity in the Accel workspace: a task key, or the first mate's. */
  name: string;
  /** What its tab and pane say, when that is not its identity: the first mate's, in the person's language. */
  label?: string;
  /** The words after `Accel · ` in the pane's title. */
  title: string;
  state: HerdrState;
  /** The title of the card that waits on the captain, while the agent is blocked. */
  message?: string;
};

/** The pane's title, which Herdr reads as metadata and as the terminal title. */
export function herdrPaneTitle(agent: Pick<MirrorAgent, "name" | "label" | "title">): string {
  const parts = ["Accel", agent.label ?? agent.name];
  if (agent.title.trim() !== "") parts.push(agent.title.trim());
  return parts.join(" · ");
}

/**
 * The state a task shows in Herdr, from its typed facts: a running turn is
 * working, a card that waits on the captain is blocked, and everything else
 * is idle.
 */
export function herdrStateOf(facts: {
  running: boolean;
  waitingCardTitle: string | null;
}): Pick<MirrorAgent, "state" | "message"> {
  if (facts.running) return { state: "working" };
  if (facts.waitingCardTitle !== null) return { state: "blocked", message: facts.waitingCardTitle };
  return { state: "idle" };
}

/** Whether this computer's system has a Herdr build (Windows has only a beta, which this does not use). */
export function herdrSystemSupported(platform: string): boolean {
  return platform === "linux" || platform === "darwin";
}
