import { describe, expect, it } from "vitest";
import { HerdrCli, type HerdrRun, herdrFailure } from "./cli";
import {
  PANE_LIST_ONE_REPORTED,
  PANE_NOT_FOUND,
  TAB_CREATED,
  TAB_LIST_TWO,
  TAB_RENAMED,
  WORKSPACE_CREATED,
  WORKSPACE_LIST_ACCEL,
  WORKSPACE_LIST_OTHER,
} from "./herdrAnswers.fixture";

// The mirror's reach into the person's Herdr (docs/herdr.md, "The mirror"):
// each call is the one Herdr 0.9.5 answered in the recorded fixtures.

function scripted(answers: Record<string, string>) {
  const calls: string[][] = [];
  const run: HerdrRun = async (args) => {
    calls.push(args);
    const out = answers[args.join(" ")];
    if (out === undefined) return { code: 1, out: "", err: PANE_NOT_FOUND };
    return { code: 0, out, err: "" };
  };
  return { run, calls };
}

describe("HerdrCli", () => {
  it("reads the Accel workspace's tabs and which panes Accel reports", async () => {
    const { run } = scripted({
      "workspace list": WORKSPACE_LIST_ACCEL,
      "tab list --workspace w1": TAB_LIST_TWO,
      "pane list --workspace w1": PANE_LIST_ONE_REPORTED,
    });
    expect(await new HerdrCli(run).read()).toEqual({
      id: "w1",
      tabs: [
        { id: "w1:t1", label: "INA-4" },
        { id: "w1:t2", label: "first" },
      ],
      panes: [
        { id: "w1:p1", tabId: "w1:t1", agent: "accel" },
        { id: "w1:p2", tabId: "w1:t2", agent: null },
      ],
    });
  });

  it("finds no Accel workspace among another's", async () => {
    const { run } = scripted({ "workspace list": WORKSPACE_LIST_OTHER });
    expect(await new HerdrCli(run).read()).toBeNull();
  });

  it("makes the workspace and names its first tab for the agent", async () => {
    const { run, calls } = scripted({
      "workspace create --label Accel --no-focus": WORKSPACE_CREATED,
      "tab rename w1:t1 INA-4": TAB_RENAMED,
    });
    expect(await new HerdrCli(run).createWorkspace("INA-4")).toEqual({
      workspaceId: "w1",
      tabId: "w1:t1",
      paneId: "w1:p1",
    });
    expect(calls).toHaveLength(2);
  });

  it("makes a tab without taking the person's focus", async () => {
    const { run } = scripted({
      "tab create --workspace w1 --label first --no-focus": TAB_CREATED,
    });
    expect(await new HerdrCli(run).createTab("w1", "first")).toEqual({
      tabId: "w1:t2",
      paneId: "w1:p2",
    });
  });

  it("joins the session it was given before every command", async () => {
    const { run, calls } = scripted({
      "--session accel-test workspace list": WORKSPACE_LIST_OTHER,
    });
    await new HerdrCli(run, "accel-test").read();
    expect(calls).toEqual([["--session", "accel-test", "workspace", "list"]]);
  });

  it("reports an agent with the source, agent, state, sequence and a blocked card's title", async () => {
    const { run, calls } = scripted({});
    const herdr = new HerdrCli(async (args) => {
      calls.push(args);
      return { code: 0, out: "", err: "" };
    });
    await herdr.report(
      "w1:p1",
      { name: "INA-4", title: "t", state: "blocked", message: "Plan ready" },
      7,
    );
    await herdr.report(
      "w1:p1",
      { name: "INA-4", title: "t", state: "working", message: "ignored" },
      8,
    );
    expect(calls).toEqual([
      [
        "pane",
        "report-agent",
        "w1:p1",
        "--source",
        "accel",
        "--agent",
        "accel",
        "--state",
        "blocked",
        "--seq",
        "7",
        "--message",
        "Plan ready",
      ],
      [
        "pane",
        "report-agent",
        "w1:p1",
        "--source",
        "accel",
        "--agent",
        "accel",
        "--state",
        "working",
        "--seq",
        "8",
      ],
    ]);
    void run;
  });

  it("says what Herdr said when a command fails", async () => {
    const { run } = scripted({});
    await expect(new HerdrCli(run).closeTab("w1:t3")).rejects.toThrow(
      "tab close w1:t3: pane_not_found: pane w1:p3 not found",
    );
  });
});

describe("herdrFailure", () => {
  it("falls back to the exit code and text when Herdr did not answer in JSON", () => {
    expect(herdrFailure(["workspace", "list"], { code: 2, out: "", err: "boom\n" }).message).toBe(
      "workspace list: exit 2: boom",
    );
  });
});
