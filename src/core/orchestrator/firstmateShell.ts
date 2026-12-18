import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import type { ShellAuditBody } from "@shared/auditEvents";
import { FIRSTMATE_SESSION_ID } from "@shared/observe";
import { beforeCall, beforeWords, type CrewHooks, hookAction } from "../hooks/hookStep";
import type { BashOutcome } from "../jobs/jobManager";
import { backgroundJobReceipt } from "../pi/bashWords";
import type { ShellInput, ShellRun } from "../pi/shellTool";
import { gateAction, piPass } from "../policy/actionKinds";
import { gateCall } from "../policy/gateCall";
import { ShellCalls } from "../session/shellCalls";

/**
 * The first mate's shell (docs/orchestrator-contract.md, "The first mate's
 * shell"): one command at a time through the home's `JobManager`, as a Pi
 * crewmate's is, from a scratch folder of its own. It carries no task
 * channel key and no commit name, so nothing in it can act as a task, and
 * `ShellGroups` keeps its groups until Accel quits, so the `accel-axi` door
 * refuses it and anything it leaves running (docs/axi-commands.md,
 * "Never the crew's").
 *
 * Each call passes what a crewmate's command passes before it runs: the
 * person's hooks, then the action gate under the crew's approval mode
 * (docs/action-gate.md). The first mate has no task to hold a yes for, so a
 * call the gate stops is refused with words that send the work to a
 * crewmate, and none is ever lifted.
 */

/** The owner a job and a shell group carry for the first mate, as `JobEnds` tells its end. */
export const FIRSTMATE_SHELL_OWNER = FIRSTMATE_SESSION_ID;

export type FirstmateShellOptions = {
  /** `JobManager.run`, which also keeps the shell's group (`ShellGroups`). */
  run: (input: {
    ownerId: string;
    command: string;
    cwd: string;
    background?: boolean;
    jobEnded: (end: { jobId: string; exitCode: number | null; durationMs: number }) => void;
  }) => Promise<BashOutcome>;
  /** The scratch folder every command runs in, made at the first call. */
  folder: string;
  approval: () => CrewApproval;
  /** The home's gate for the first mate; absent, only Full access runs a call. */
  gate?: (
    action: GateAction,
    captain: string,
    signal?: AbortSignal,
    approval?: CrewApproval,
  ) => Promise<GateVerdict>;
  /** The person's hooks and the organization's, as a crewmate's calls meet them. */
  hooks?: Omit<CrewHooks, "sessionId" | "transcriptPath">;
  /** The audit stream's ear (`OrgTelemetry.audit`). */
  audit?: (body: ShellAuditBody) => void;
};

/** Said after every refusal: no yes of the captain's reaches a call of the first mate's. */
// i18n-exempt: a tool answer served to the first mate's model, which stays English
export const SHELL_REFUSED_LEAD =
  "This command did not run, and no yes of the captain's can lift it for you: do not retry it or look for another way to the same effect; give the work to a crewmate.";

/**
 * A stop's words without the way a crewmate takes out of it: the consent
 * card it names and the sentence that says no yes lifts it, since the
 * first mate has no task to keep a yes on (`blockedText`).
 */
export function withoutConsentWay(text: string): string {
  // i18n-exempt: served to the model, never shown
  return (text.split(" Try a safer way")[0] ?? text).split(" No yes lets it run")[0] ?? text;
}

/** The shell for one tool set; `captain` reads the captain's words in the turn running now, which the reviewer reads. */
export function firstmateShell(options: FirstmateShellOptions, captain: () => string): ShellRun {
  const calls = new ShellCalls({ workingCopy: options.folder });
  if (options.audit) calls.listen(options.audit);
  const hooks: CrewHooks | undefined = options.hooks
    ? { ...options.hooks, sessionId: () => FIRSTMATE_SHELL_OWNER }
    : undefined;
  return async (input: ShellInput, signal?: AbortSignal) => {
    const callId = randomUUID();
    const call = {
      command: input.command,
      ...(input.description ? { description: input.description } : {}),
    };
    calls.started(callId, { ...call, cwd: options.folder });
    const refuse = (words: string): never => {
      calls.ended(callId, true);
      throw new Error(words);
    };
    await mkdir(options.folder, { recursive: true });
    const args = { command: input.command };
    const ran = await beforeCall(hooks, "pi", options.folder, "bash", args, {
      appTools: new Set(),
      ...(signal ? { signal } : {}),
    });
    const action = gateAction("pi", "bash", args, piPass(options.folder, "bash", args, new Set()));
    const { gate } = options;
    const verdict = await gateCall(
      options.approval(),
      gate ? (asked, aborted, approval) => gate(asked, captain(), aborted, approval) : undefined,
      ran.stop ? { ...action, hook: hookAction(ran.stop.answer, ran.stop) } : action,
      signal,
    );
    if (!verdict.run)
      return refuse(
        [withoutConsentWay(verdict.text ?? ""), SHELL_REFUSED_LEAD, beforeWords(ran.notes) ?? ""]
          .filter(Boolean)
          .join("\n"),
      );
    const outcome = await options.run({
      ownerId: FIRSTMATE_SHELL_OWNER,
      command: input.command,
      cwd: options.folder,
      ...(input.background !== undefined ? { background: input.background } : {}),
      jobEnded: (end) => calls.jobEnded(callId, end),
    });
    calls.answered(
      callId,
      outcome.kind === "done" ? { exitCode: outcome.exitCode } : { jobId: outcome.jobId },
    );
    calls.ended(callId, false);
    const notes = beforeWords(ran.notes);
    const body =
      outcome.kind === "done"
        ? // i18n-exempt: served to the model, never shown
          `exit ${outcome.exitCode ?? "by signal"}\n${outcome.output || "(no output)"}`
        : backgroundJobReceipt(outcome.jobId, outcome.tail);
    return notes ? `${body}\n${notes}` : body;
  };
}
