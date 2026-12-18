import { HERDR_AGENT, herdrPaneTitle, type MirrorAgent } from "@shared/herdr";
import type { HerdrOwned, HerdrOwnedStore, HerdrPane, HerdrPort, HerdrTab } from "./port";

/** How long a pane that was just given its view is left alone before it is given it again. */
const VIEW_GRACE_MS = 8_000;

export type HerdrMirrorOptions = {
  port: HerdrPort;
  /** What this mirror made in Herdr, kept between runs of Accel. */
  store: HerdrOwnedStore;
  /**
   * The command a pane types to show this agent, which grants the agent its
   * key; null when none can be made, and the pane is left a bare shell.
   */
  viewCommand: (name: string) => string | null;
  /** An agent's tab is gone: its key goes with it. */
  forget: (name: string) => void;
  now?: () => number;
  log?: (line: string) => void;
};

type Shown = { paneId: string; state: string; message: string; title: string; startedAt: number };

/**
 * One Herdr tab with one pane for each live Accel agent, in the workspace
 * labelled Accel (docs/herdr.md).
 *
 * The mirror touches only what it made, known by the ids Herdr gave and kept
 * in `store`: a workspace or tab a person made, whatever its label, is never
 * read, typed into or closed.
 *
 * Every pass reads that workspace as Herdr holds it now and makes it match
 * the agents wanted: a missing tab is made, a tab of its own that no agent
 * wants or a second tab of one agent is closed, and a pane whose view is not running, because
 * it is new or Herdr restarted and brought it back as a bare shell, is given
 * its view and its report again. A pass leaves a workspace that already
 * matches untouched, so a pass repeated is harmless, and the passes run one
 * at a time.
 */
export class HerdrMirror {
  private wanted = new Map<string, MirrorAgent>();
  private shown = new Map<string, Shown>();
  private chain: Promise<void> = Promise.resolve();
  private seq = 0;
  private ended = false;
  private owned: HerdrOwned;

  constructor(private readonly options: HerdrMirrorOptions) {
    this.owned = options.store.load();
  }

  private own(owned: HerdrOwned): void {
    this.owned = owned;
    this.options.store.save(owned);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private log(line: string): void {
    this.options.log?.(line);
  }

  /** `--seq` rises with every report, across restarts of Accel, because it is a clock reading at least one past the last. */
  private nextSeq(): number {
    this.seq = Math.max(this.seq + 1, this.now());
    return this.seq;
  }

  /** The agents the mirror shows from now on; resolves once a pass has matched Herdr to them. */
  update(agents: readonly MirrorAgent[]): Promise<void> {
    if (this.ended) return this.chain;
    this.wanted = new Map(agents.map((agent) => [agent.name, agent]));
    return this.pass();
  }

  /** A pass against the agents last given: it finds Herdr changed behind the mirror's back. */
  resync(): Promise<void> {
    return this.ended ? this.chain : this.pass();
  }

  /** Quit: every pane is released and its tab closed, and the mirror shows nothing again. */
  quit(): Promise<void> {
    this.wanted = new Map();
    const done = this.pass();
    this.ended = true;
    return done;
  }

  private pass(): Promise<void> {
    this.chain = this.chain.then(() => this.sync()).catch((error) => this.log(`herdr: ${error}`));
    return this.chain;
  }

  private async sync(): Promise<void> {
    const { port } = this.options;
    const known = this.owned.workspaceId;
    const workspace =
      known === null
        ? null
        : await port.read(known).catch((error) => {
            // i18n-exempt: a line of the app's own log, never shown
            this.log(`herdr: not read (${error})`);
            return undefined;
          });
    if (workspace === undefined) return;
    if (workspace === null && (known !== null || this.owned.tabs.length > 0))
      this.own({ workspaceId: null, tabs: [] });
    const panes: HerdrPane[] = [...(workspace?.panes ?? [])];
    const paneOf = (tabId: string) => panes.find((pane) => pane.tabId === tabId);
    let workspaceId = workspace?.id;
    const present = workspace?.tabs ?? [];
    // A tab counts as ours only while its id still carries the label we gave it.
    const mine = present.filter((tab) =>
      this.owned.tabs.some((made) => made.id === tab.id && made.label === tab.label),
    );
    if (workspace && mine.length !== this.owned.tabs.length)
      this.own({ workspaceId: workspace.id, tabs: mine });

    const labelOf = (agent: MirrorAgent) => agent.label ?? agent.name;
    const nameOfLabel = new Map(
      [...this.wanted.values()].map((agent) => [labelOf(agent), agent.name]),
    );
    const claimed = new Map<string, HerdrTab>();
    let closed = 0;
    for (const tab of mine) {
      // A pane that reports Accel's agent which this run never started is a
      // leftover of an earlier run, whose view is gone or about to go: its
      // tab is made again rather than typed into.
      const name = nameOfLabel.get(tab.label);
      const leftover =
        name === undefined || (!this.shown.has(name) && paneOf(tab.id)?.agent === HERDR_AGENT);
      if (name !== undefined && !claimed.has(name) && !leftover) {
        claimed.set(name, tab);
        continue;
      }
      if (await this.closeTab(tab, paneOf(tab.id))) closed += 1;
    }
    // Herdr removes a workspace with its last tab.
    if (claimed.size === 0 && present.length - closed === 0) workspaceId = undefined;
    for (const name of this.shown.keys()) {
      if (!this.wanted.has(name)) {
        this.shown.delete(name);
        this.options.forget(name);
      }
    }

    for (const agent of this.wanted.values()) {
      try {
        let tab = claimed.get(agent.name);
        let pane: HerdrPane | undefined = tab ? paneOf(tab.id) : undefined;
        if (!tab) {
          let paneId: string;
          if (workspaceId === undefined) {
            const made = await port.createWorkspace(labelOf(agent));
            workspaceId = made.workspaceId;
            tab = { id: made.tabId, label: labelOf(agent) };
            paneId = made.paneId;
            this.own({ workspaceId, tabs: [tab] });
          } else {
            const made = await port.createTab(workspaceId, labelOf(agent));
            tab = { id: made.tabId, label: labelOf(agent) };
            paneId = made.paneId;
            this.own({ workspaceId, tabs: [...this.owned.tabs, tab] });
          }
          pane = { id: paneId, tabId: tab.id, agent: null };
          claimed.set(agent.name, tab);
        }
        if (!pane) continue;
        await this.show(agent, pane);
      } catch (error) {
        // i18n-exempt: a line of the app's own log, never shown
        this.log(`herdr: ${agent.name} not shown (${error})`);
      }
    }
  }

  private async closeTab(tab: HerdrTab, pane: HerdrPane | undefined): Promise<boolean> {
    const { port } = this.options;
    try {
      if (pane?.agent === HERDR_AGENT) await port.release(pane.id, this.nextSeq()).catch(() => {});
      await port.closeTab(tab.id);
      this.own({
        workspaceId: this.owned.workspaceId,
        tabs: this.owned.tabs.filter((made) => made.id !== tab.id),
      });
      return true;
    } catch (error) {
      // i18n-exempt: a line of the app's own log, never shown
      this.log(`herdr: tab ${tab.label} not closed (${error})`);
      return false;
    }
  }

  private async show(agent: MirrorAgent, pane: HerdrPane): Promise<void> {
    const { port } = this.options;
    const before = this.shown.get(agent.name);
    const title = herdrPaneTitle(agent);
    const mine = pane.agent === HERDR_AGENT;
    const moved = before?.paneId !== pane.id;
    const fresh = before && !moved && this.now() - before.startedAt < VIEW_GRACE_MS;
    const needsView = !mine && !fresh;
    let startedAt = needsView ? this.now() : (before?.startedAt ?? 0);
    if (needsView) {
      const command = this.options.viewCommand(agent.name);
      if (command !== null) await port.startView(pane.id, command);
      else startedAt = 0;
    }
    const message = agent.message ?? "";
    const changed =
      needsView ||
      moved ||
      before?.state !== agent.state ||
      before?.message !== message ||
      before?.title !== title;
    if (changed) {
      await port.report(pane.id, agent, this.nextSeq());
      if (needsView || moved || before?.title !== title) await port.setTitle(pane.id, title);
      this.shown.set(agent.name, {
        paneId: pane.id,
        state: agent.state,
        message,
        title,
        startedAt,
      });
    }
  }
}
