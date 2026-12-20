import { HERDR_SOURCE, HERDR_WORKSPACE, type MirrorAgent } from "@shared/herdr";
import { z } from "zod";
import type { HerdrPort, HerdrWorkspace } from "./port";

/** Runs `herdr` with these arguments; resolves with what it printed and its exit code. */
export type HerdrRun = (args: string[]) => Promise<{ code: number; out: string; err: string }>;

/** Herdr's own words for an error: JSON with a code and a message, on stderr. */
const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const workspaceListSchema = z.object({
  result: z.object({
    workspaces: z.array(z.object({ workspace_id: z.string(), label: z.string() })),
  }),
});
const tabListSchema = z.object({
  result: z.object({ tabs: z.array(z.object({ tab_id: z.string(), label: z.string() })) }),
});
const paneListSchema = z.object({
  result: z.object({
    panes: z.array(
      z.object({ pane_id: z.string(), tab_id: z.string(), agent: z.string().optional() }),
    ),
  }),
});
const workspaceCreatedSchema = z.object({
  result: z.object({
    workspace: z.object({ workspace_id: z.string() }),
    tab: z.object({ tab_id: z.string() }),
    root_pane: z.object({ pane_id: z.string() }),
  }),
});
const tabCreatedSchema = z.object({
  result: z.object({
    tab: z.object({ tab_id: z.string() }),
    root_pane: z.object({ pane_id: z.string() }),
  }),
});

/** What a failed `herdr` command said, in Herdr's own words when it said them as JSON. */
export function herdrFailure(
  args: string[],
  run: { code: number; out: string; err: string },
): Error {
  for (const text of [run.err, run.out]) {
    try {
      const parsed = errorSchema.safeParse(JSON.parse(text));
      if (parsed.success)
        return new Error(
          `${args.join(" ")}: ${parsed.data.error.code}: ${parsed.data.error.message}`,
        );
    } catch {
      // Not JSON: the exit code and the text say it.
    }
  }
  return new Error(
    `${args.join(" ")}: exit ${run.code}: ${(run.err || run.out).trim().slice(0, 200)}`,
  );
}

/**
 * Herdr 0.9.5 through its own command line (docs/herdr.md). Its writes are
 * the three Herdr's own guide names for a program that reports an agent
 * itself: `pane report-agent`, `pane report-metadata` and
 * `pane release-agent`; `src/core/herdr/herdrAnswers.fixture.ts` holds the answers
 * Herdr 0.9.5 gave to each call here, which the three pane writes and `pane run` answer
 * with nothing at all.
 */
export class HerdrCli implements HerdrPort {
  /** `session` names a Herdr session by `--session`; absent, the person's default one. */
  constructor(
    private readonly run: HerdrRun,
    private readonly session?: string,
  ) {}

  private async call(args: string[]): Promise<string> {
    const full = this.session ? ["--session", this.session, ...args] : args;
    const answer = await this.run(full);
    if (answer.code !== 0) throw herdrFailure(args, answer);
    return answer.out;
  }

  private async json<T>(args: string[], schema: z.ZodType<T>): Promise<T> {
    return schema.parse(JSON.parse(await this.call(args)));
  }

  async read(workspaceId: string): Promise<HerdrWorkspace | null> {
    const list = await this.json(["workspace", "list"], workspaceListSchema);
    const found = list.result.workspaces.find(
      (workspace) => workspace.workspace_id === workspaceId && workspace.label === HERDR_WORKSPACE,
    );
    if (!found) return null;
    const [tabs, panes] = await Promise.all([
      this.json(["tab", "list", "--workspace", found.workspace_id], tabListSchema),
      this.json(["pane", "list", "--workspace", found.workspace_id], paneListSchema),
    ]);
    return {
      id: found.workspace_id,
      tabs: tabs.result.tabs.map((tab) => ({ id: tab.tab_id, label: tab.label })),
      panes: panes.result.panes.map((pane) => ({
        id: pane.pane_id,
        tabId: pane.tab_id,
        agent: pane.agent ?? null,
      })),
    };
  }

  async createWorkspace(tabLabel: string) {
    const made = await this.json(
      ["workspace", "create", "--label", HERDR_WORKSPACE, "--no-focus"],
      workspaceCreatedSchema,
    );
    await this.call(["tab", "rename", made.result.tab.tab_id, tabLabel]);
    return {
      workspaceId: made.result.workspace.workspace_id,
      tabId: made.result.tab.tab_id,
      paneId: made.result.root_pane.pane_id,
    };
  }

  async createTab(workspaceId: string, label: string) {
    const made = await this.json(
      ["tab", "create", "--workspace", workspaceId, "--label", label, "--no-focus"],
      tabCreatedSchema,
    );
    return { tabId: made.result.tab.tab_id, paneId: made.result.root_pane.pane_id };
  }

  async closeTab(tabId: string): Promise<void> {
    await this.call(["tab", "close", tabId]);
  }

  async startView(paneId: string, command: string): Promise<void> {
    await this.call(["pane", "run", paneId, command]);
  }

  async report(paneId: string, agent: MirrorAgent, seq: number): Promise<void> {
    const args = [
      "pane",
      "report-agent",
      paneId,
      "--source",
      HERDR_SOURCE,
      "--agent",
      HERDR_SOURCE,
      "--state",
      agent.state,
      "--seq",
      String(seq),
    ];
    if (agent.state === "blocked" && agent.message) args.push("--message", agent.message);
    await this.call(args);
  }

  async setTitle(paneId: string, title: string): Promise<void> {
    await this.call([
      "pane",
      "report-metadata",
      paneId,
      "--source",
      HERDR_SOURCE,
      "--agent",
      HERDR_SOURCE,
      "--title",
      title,
    ]);
  }

  async release(paneId: string, seq: number): Promise<void> {
    await this.call([
      "pane",
      "release-agent",
      paneId,
      "--source",
      HERDR_SOURCE,
      "--agent",
      HERDR_SOURCE,
      "--seq",
      String(seq),
    ]);
  }
}
