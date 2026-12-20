import type { MirrorAgent } from "@shared/herdr";

/** A tab of the Accel workspace as Herdr holds it. */
export type HerdrTab = { id: string; label: string };

/** A pane of the Accel workspace; `agent` is the label a report gave it, null when none holds it. */
export type HerdrPane = { id: string; tabId: string; agent: string | null };

/**
 * What the mirror made in Herdr: the workspace and the tabs, by the ids Herdr
 * gave them. Only these are ever read, typed into or closed, so a workspace or
 * tab a person made, even one labelled Accel, is never touched.
 */
export type HerdrOwned = { workspaceId: string | null; tabs: HerdrTab[] };

/** Where the mirror keeps what it made, so a later run of Accel finds it again. */
export type HerdrOwnedStore = { load(): HerdrOwned; save(owned: HerdrOwned): void };

/** The Accel workspace as Herdr holds it now. */
export type HerdrWorkspace = { id: string; tabs: HerdrTab[]; panes: HerdrPane[] };

/**
 * Herdr as the mirror reaches it (`herdr workspace|tab|pane ...` over its
 * socket, `cli.ts`). Every call that changes Herdr rejects when Herdr
 * does not answer, and the mirror tries again on its next pass.
 */
export interface HerdrPort {
  /** The workspace with this id, or null when Herdr holds none by it that is still labelled Accel. */
  read(workspaceId: string): Promise<HerdrWorkspace | null>;
  /** Makes the workspace with one tab, which an agent then uses. */
  createWorkspace(
    tabLabel: string,
  ): Promise<{ workspaceId: string; tabId: string; paneId: string }>;
  createTab(workspaceId: string, label: string): Promise<{ tabId: string; paneId: string }>;
  closeTab(tabId: string): Promise<void>;
  /** Types a command into the pane's shell. */
  startView(paneId: string, command: string): Promise<void>;
  report(paneId: string, agent: MirrorAgent, seq: number): Promise<void>;
  setTitle(paneId: string, title: string): Promise<void>;
  release(paneId: string, seq: number): Promise<void>;
}

/** What a pane's shell command needs from Accel: where to reach it, never the key itself. */
export type ViewGrant = { address: string; keyFile: string };
