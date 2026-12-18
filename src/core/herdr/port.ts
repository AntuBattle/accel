import type { MirrorAgent } from "@shared/herdr";

/** A tab of the Accel workspace as Herdr holds it. */
export type HerdrTab = { id: string; label: string };

/** A pane of the Accel workspace; `agent` is the label a report gave it, null when none holds it. */
export type HerdrPane = { id: string; tabId: string; agent: string | null };

/** The Accel workspace as Herdr holds it now. */
export type HerdrWorkspace = { id: string; tabs: HerdrTab[]; panes: HerdrPane[] };

/**
 * Herdr as the mirror reaches it (`herdr workspace|tab|pane ...` over its
 * socket, `cli.ts`). Every call that changes Herdr rejects when Herdr
 * does not answer, and the mirror tries again on its next pass.
 */
export interface HerdrPort {
  /** The workspace labelled Accel, or null when Herdr holds none. */
  read(): Promise<HerdrWorkspace | null>;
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
