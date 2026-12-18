import { HERDR_AGENT, HERDR_WORKSPACE, type MirrorAgent } from "@shared/herdr";
import { describe, expect, it } from "vitest";
import { HerdrMirror } from "./mirror";
import type { HerdrPort, HerdrWorkspace } from "./port";

/**
 * Rules (docs/herdr.md, "The mirror"; the captain's words: "all the agents in
 * Axl to be visible inside Herder" and the plan's "Untouched: ... your
 * existing Herdr workspaces"):
 *  1. each live Accel agent on this computer has exactly one Accel pane in
 *     Herdr, and no Accel pane outlives its agent;
 *  2. the mirror never reads, types into or closes a workspace or tab it did
 *     not make, whatever the person labelled it.
 *
 * Method: a bounded check. Every order of up to five of the eight events below
 * is run against the real `HerdrMirror`, over a model of Herdr that keeps the
 * behaviours its recorded answers showed (src/core/herdr/herdrAnswers.fixture.ts):
 * a workspace vanishes with its last tab, a restart brings tabs back as bare
 * shells whose reports are cleared, and a report with a stale sequence is
 * ignored.
 */

type Pane = { id: string; tabId: string; agent: string | null; viewing: boolean; seq: number };
type Tab = { id: string; label: string; person: boolean };
type Workspace = { id: string; label: string; tabs: Tab[]; person: boolean };

class ModelHerdr implements HerdrPort {
  workspaces: Workspace[] = [];
  panes: Pane[] = [];
  private next = 0;
  private id(prefix: string) {
    this.next += 1;
    return `${prefix}${this.next}`;
  }

  /** What the mirror did to a thing the person made. */
  touched: string[] = [];

  async read(workspaceId: string): Promise<HerdrWorkspace | null> {
    const found = this.workspaces.find(
      (workspace) => workspace.id === workspaceId && workspace.label === HERDR_WORKSPACE,
    );
    if (!found) return null;
    if (found.person) this.touched.push(`read ${found.id}`);
    const ids = new Set(found.tabs.map((tab) => tab.id));
    return {
      id: found.id,
      tabs: found.tabs.map((tab) => ({ ...tab })),
      panes: this.panes
        .filter((pane) => ids.has(pane.tabId))
        .map((pane) => ({ id: pane.id, tabId: pane.tabId, agent: pane.agent })),
    };
  }
  private makeTab(workspace: Workspace, label: string, person = false) {
    const tab = { id: this.id("t"), label, person };
    workspace.tabs.push(tab);
    const pane = { id: this.id("p"), tabId: tab.id, agent: null, viewing: false, seq: 0 };
    this.panes.push(pane);
    return { tabId: tab.id, paneId: pane.id };
  }
  async createWorkspace(tabLabel: string) {
    const workspace = { id: this.id("w"), label: HERDR_WORKSPACE, tabs: [], person: false };
    this.workspaces.push(workspace);
    return { workspaceId: workspace.id, ...this.makeTab(workspace, tabLabel) };
  }
  /** The person opens a workspace of their own that Herdr labels Accel, holding a tab named like an agent. */
  personWorkspace() {
    const workspace = { id: this.id("w"), label: HERDR_WORKSPACE, tabs: [], person: true };
    this.workspaces.push(workspace);
    this.makeTab(workspace, "first mate", true);
  }
  /** The person opens a tab of their own in the first workspace labelled Accel that the mirror made. */
  personTab(label: string) {
    const workspace = this.workspaces.find((candidate) => !candidate.person);
    if (workspace) this.makeTab(workspace, label, true);
  }
  async createTab(workspaceId: string, label: string) {
    const workspace = this.workspaces.find((candidate) => candidate.id === workspaceId);
    if (!workspace) throw new Error("workspace_not_found");
    return this.makeTab(workspace, label);
  }
  async closeTab(tabId: string) {
    const workspace = this.workspaces.find((candidate) =>
      candidate.tabs.some((tab) => tab.id === tabId),
    );
    if (!workspace) throw new Error("tab_not_found");
    if (workspace.tabs.find((tab) => tab.id === tabId)?.person)
      this.touched.push(`closed ${tabId}`);
    workspace.tabs = workspace.tabs.filter((tab) => tab.id !== tabId);
    this.panes = this.panes.filter((pane) => pane.tabId !== tabId);
    if (workspace.tabs.length === 0)
      this.workspaces = this.workspaces.filter((candidate) => candidate !== workspace);
  }
  private pane(id: string) {
    const found = this.panes.find((pane) => pane.id === id);
    if (!found) throw new Error("pane_not_found");
    return found;
  }
  private touchesPerson(paneId: string, what: string) {
    const tabId = this.pane(paneId).tabId;
    const tab = this.workspaces.flatMap((workspace) => workspace.tabs).find((t) => t.id === tabId);
    if (tab?.person) this.touched.push(`${what} ${paneId}`);
  }
  async startView(paneId: string) {
    this.touchesPerson(paneId, "typed into");
    this.pane(paneId).viewing = true;
  }
  async report(paneId: string, _agent: MirrorAgent, seq: number) {
    this.touchesPerson(paneId, "reported on");
    const pane = this.pane(paneId);
    if (seq <= pane.seq) return;
    pane.seq = seq;
    pane.agent = HERDR_AGENT;
  }
  async setTitle(paneId: string) {
    this.pane(paneId);
  }
  async release(paneId: string, seq: number) {
    const pane = this.pane(paneId);
    if (seq <= pane.seq) return;
    pane.seq = seq;
    pane.agent = null;
  }
  /** A Herdr restart: workspaces, tabs and panes come back, as bare shells with no report. */
  restart() {
    for (const pane of this.panes) {
      pane.agent = null;
      pane.viewing = false;
      pane.seq = 0;
    }
  }
}

type Event =
  | "add a"
  | "add b"
  | "end a"
  | "end b"
  | "restart herdr"
  | "restart accel"
  | "person opens workspace Accel"
  | "person opens tab a in Accel";
const EVENTS: Event[] = [
  "add a",
  "add b",
  "end a",
  "end b",
  "restart herdr",
  "restart accel",
  "person opens workspace Accel",
  "person opens tab a in Accel",
];
const DEPTH = 5;
const TEN_SECONDS = 10_000;

const agent = (name: string): MirrorAgent => ({ name, title: `Task ${name}`, state: "working" });

/** Every agent the person's Herdr shows Accel's: one tab, one pane, and a view running in it. */
function problems(herdr: ModelHerdr, live: ReadonlySet<string>): string[] {
  const accel = herdr.workspaces.filter((workspace) => !workspace.person);
  const found: string[] = herdr.touched.map((touch) => `touched the person's: ${touch}`);
  if (accel.length > 1) found.push(`${accel.length} Accel workspaces`);
  const tabs = accel.flatMap((workspace) => workspace.tabs).filter((tab) => !tab.person);
  for (const name of live) {
    const mine = tabs.filter((tab) => tab.label === name);
    if (mine.length !== 1) found.push(`${name} has ${mine.length} tabs`);
    for (const tab of mine) {
      const panes = herdr.panes.filter((pane) => pane.tabId === tab.id);
      if (panes.length !== 1) found.push(`${name} has ${panes.length} panes`);
      else if (!panes[0]?.viewing || panes[0].agent !== HERDR_AGENT)
        found.push(`${name} is not shown`);
    }
  }
  for (const tab of tabs) if (!live.has(tab.label)) found.push(`${tab.label} outlived its agent`);
  return found;
}

describe("the Accel panes in Herdr", () => {
  it("shows each live agent once and none outlives it, in every order of start, end and restart", async () => {
    let sequences = 0;
    const walk = async (done: Event[]) => {
      const herdr = new ModelHerdr();
      let clock = 1_000_000;
      const make = () =>
        new HerdrMirror({
          port: herdr,
          store,
          viewCommand: () => "view",
          forget: () => {},
          now: () => clock,
        });
      let kept = {
        workspaceId: null as string | null,
        tabs: [] as { id: string; label: string }[],
      };
      const store = {
        load: () => structuredClone(kept),
        save: (owned: typeof kept) => {
          kept = structuredClone(owned);
        },
      };
      let mirror = make();
      const live = new Set<string>(["first mate"]);
      const settle = async () => {
        clock += TEN_SECONDS;
        await mirror.update([...live].map(agent));
        await mirror.resync();
      };
      await settle();
      for (const event of done) {
        if (event === "restart herdr") herdr.restart();
        else if (event === "restart accel") mirror = make();
        else if (event === "person opens workspace Accel") herdr.personWorkspace();
        else if (event === "person opens tab a in Accel") herdr.personTab("a");
        else if (event.startsWith("add ")) live.add(event.slice(4));
        else live.delete(event.slice(4));
        await settle();
        const found = problems(herdr, live);
        expect(found, done.join(", ")).toEqual([]);
      }
      await mirror.quit();
      expect(
        herdr.workspaces
          .filter((workspace) => !workspace.person)
          .flatMap((w) => w.tabs.filter((t) => !t.person)),
        `${done.join(", ")}, then quit`,
      ).toEqual([]);
      expect(herdr.touched, `${done.join(", ")}, then quit`).toEqual([]);
      sequences += 1;
    };
    const orders = (length: number): Event[][] =>
      length === 0
        ? [[]]
        : orders(length - 1).flatMap((head) => EVENTS.map((event) => [...head, event]));
    for (let length = 1; length <= DEPTH; length += 1)
      for (const order of orders(length)) await walk(order);
    expect(sequences).toBe(
      EVENTS.length +
        EVENTS.length ** 2 +
        EVENTS.length ** 3 +
        EVENTS.length ** 4 +
        EVENTS.length ** 5,
    );
  });
});
