import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CrewApproval } from "@shared/approvalMode";
import type { ShellAuditBody } from "@shared/auditEvents";
import type { HookRun } from "@shared/hooks";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AXI_ADDRESS_ENV, AXI_KEY_ENV } from "../axi/channel";
import type { ActionReviewModels } from "../decisions/actionReview";
import { type JobExit, JobManager, jobExitWake } from "../jobs/jobManager";
import { initOverflowDir } from "../overflow";
import { ActionGate } from "../policy/actionGateService";
import { blockedText } from "../policy/actionOrder";
import { openInMemoryDatabase } from "../storage/db";
import { FIRSTMATE_SHELL_OWNER, firstmateShell, withoutConsentWay } from "./firstmateShell";

/**
 * INA-5's first-mate shell, run on the real job runner: the captain's done
 * criteria are a command the first mate runs itself, a command past three
 * seconds that becomes a job whose end wakes it, and a hook of the person's
 * that blocks a command blocks it here too. The model, and glab, are
 * stand-ins; the processes, the hook and the gate order are real.
 */

beforeAll(() => initOverflowDir(scratchDir("infinitary-first-mate-shell-overflow-")));

const FULL: CrewApproval = { mode: "full" };

function harness(
  options: {
    approval?: CrewApproval;
    hooks?: HookRun[];
    review?: "allow" | "block-rule";
    withGate?: boolean;
  } = {},
) {
  const root = scratchDir("infinitary-first-mate-shell-");
  const folder = join(root, "scratch");
  const exits: JobExit[] = [];
  const audits: ShellAuditBody[] = [];
  const jobs = new JobManager({
    db: openInMemoryDatabase(),
    onExit: (exit) => exits.push(exit),
  });
  const approval = options.approval ?? FULL;
  const models: ActionReviewModels = {
    allowsUse: () => true,
    decide: async () => ({
      review: {
        value: options.review ?? "allow",
        outcome: "answered",
        version: "ar1-x",
        source: "m/1",
      },
    }),
  };
  const gate = new ActionGate({
    task: () => undefined,
    approval: () => approval,
    grant: () => undefined,
    spendGrant: () => false,
    transcript: () => [],
    trusted: async () => [],
    models,
    record: () => {},
  });
  const run = firstmateShell(
    {
      run: (input) => jobs.run(input),
      folder,
      approval: () => approval,
      ...(options.withGate === false
        ? {}
        : {
            gate: (action, words, signal, there) =>
              gate.decideFirstmate("local", action, words, signal, there),
          }),
      hooks: {
        runs: () => options.hooks ?? [],
        context: { copies: undefined, owner: "firstmate" },
      },
      audit: (body) => audits.push(body),
    },
    () => "list the open merge requests",
  );
  return { run, root, folder, exits, audits };
}

function stubProgram(root: string, name: string, body: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  const file = join(bin, name);
  writeFileSync(file, `#!/bin/sh\n${body}`);
  chmodSync(file, 0o755);
  return file;
}

describe("the first mate's shell", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("runs a person's command-line tool itself, in its own folder, with no task channel", async () => {
    // The app's own process carries no crewmate's channel or commit name; a run from a crew shell does.
    for (const name of [AXI_KEY_ENV, AXI_ADDRESS_ENV, "GIT_AUTHOR_NAME"])
      vi.stubEnv(name, undefined);
    const { run, root, folder, audits } = harness();
    const glab = stubProgram(root, "glab", 'echo "!20 Fix the login redirect (opened)"; pwd');
    const answer = await run({
      command: `${glab} mr list --state opened`,
      description: "List open merge requests",
    });
    expect(answer).toBe(`exit 0\n!20 Fix the login redirect (opened)\n${folder}`);
    expect(audits.map((body) => [body.name, "success" in body && body.success])).toEqual([
      ["shell.command", true],
    ]);
    const env = await run({ command: "env" });
    expect(env).not.toContain(AXI_KEY_ENV);
    expect(env).not.toContain(AXI_ADDRESS_ENV);
    expect(env).not.toMatch(/^GIT_AUTHOR_NAME=/m);
  });

  it("answers a failing command with its exit code and output, not an error", async () => {
    const { run, root } = harness();
    const glab = stubProgram(root, "glab", 'echo "401 Unauthorized"; exit 1');
    expect(await run({ command: glab })).toBe("exit 1\n401 Unauthorized");
  });

  it("turns a command past three seconds into a job whose end is the first mate's", async () => {
    const { run, exits } = harness();
    const started = Date.now();
    const answer = await run({ command: "sleep 3.5; echo finished" });
    expect(Date.now() - started).toBeLessThan(3_400);
    expect(answer).toMatch(
      /^Still running as background job \w+; you will receive the result when it exits\./,
    );
    await vi.waitFor(() => expect(exits).toHaveLength(1), { timeout: 8_000 });
    expect(exits[0]).toMatchObject({ ownerId: FIRSTMATE_SHELL_OWNER, exitCode: 0 });
    expect(exits[0]?.tail).toContain("finished");
    expect(jobExitWake(exits[0] as JobExit, "firstmate").facts).toMatchObject({
      kind: "job-exit",
      to: "firstmate",
    });
  }, 15_000);

  it("starts a job at once when asked to", async () => {
    const { run, exits } = harness();
    const answer = await run({ command: "echo quick", background: true });
    expect(answer).toMatch(/^Still running as background job/);
    await vi.waitFor(() => expect(exits).toHaveLength(1), { timeout: 8_000 });
    expect(exits[0]?.tail).toContain("quick");
  });
});

describe("a call meets the person's hooks and the gate before it runs", () => {
  const GUARD: HookRun = {
    id: "user-guard",
    name: "Claude Code user settings: guard",
    event: "PreToolUse",
    matcher: "Bash",
    timeout: 10,
    parts: [
      `input=$(cat); case "$input" in *'glab mr merge'*) echo "merging goes through a merge card" >&2; exit 2;; esac; exit 0`,
    ],
    files: [],
  };

  it("never starts a command a hook blocks, and says why", async () => {
    const { run, folder, audits } = harness({ hooks: [GUARD] });
    const marker = join(folder, "ran");
    await expect(run({ command: `touch ${marker}; glab mr merge 20` })).rejects.toThrow(
      /merging goes through a merge card/,
    );
    expect(existsSync(marker)).toBe(false);
    expect(audits).toEqual([expect.objectContaining({ name: "shell.command", success: false })]);
    expect(await run({ command: `echo fine` })).toBe("exit 0\nfine");
  });

  it("refuses under Ask first with no way to a yes, and sends the work to a crewmate", async () => {
    const { run, folder } = harness({ approval: { mode: "ask" } });
    const marker = join(folder, "ran");
    const refusal = await run({ command: `touch ${marker}` }).catch(
      (error: Error) => error.message,
    );
    expect(refusal).toContain("Ask first");
    expect(refusal).toContain("give the work to a crewmate");
    expect(refusal).not.toContain("consent card");
    expect(existsSync(marker)).toBe(false);
  });

  it("runs under Automatic review when the reviewer allows it, and refuses when it blocks", async () => {
    const allow = harness({ approval: { mode: "auto" } });
    expect(await allow.run({ command: "echo reviewed" })).toBe("exit 0\nreviewed");
    const block = harness({ approval: { mode: "auto" }, review: "block-rule" });
    await expect(block.run({ command: "echo reviewed" })).rejects.toThrow(/Automatic review/);
  });

  it("does not run when a mode other than Full access has no gate to ask", async () => {
    const { run } = harness({ approval: { mode: "ask" }, withGate: false });
    await expect(run({ command: "echo hi" })).rejects.toThrow(/did not run/);
  });
});

describe("the words of a stop", () => {
  it("drops the way out a crewmate takes from every step's own words", () => {
    const steps = ["hook", "admin", "held", "ask", "reviewer"] as const;
    for (const step of steps) {
      const text = blockedText(
        { step, review: "block-rule" },
        "act-0123456789ab",
        "an administrator's words",
        { answer: step === "hook" ? "ask" : "deny", words: "the hook's words" },
      );
      const cut = withoutConsentWay(text);
      expect(cut, step).toContain("Accel's action gate stopped this call");
      expect(cut, step).not.toContain("consent card");
      expect(cut, step).not.toContain("allows.gate");
      expect(cut, step).not.toContain("No yes lets it run");
    }
  });
});
