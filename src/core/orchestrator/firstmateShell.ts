import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { GateAction, GateVerdict } from "@shared/actionGate";
import type { CrewApproval } from "@shared/approvalMode";
import type { ShellAuditBody } from "@shared/auditEvents";
import { FIRSTMATE_SESSION_ID } from "@shared/observe";
import {
  afterCall,
  afterWords,
  beforeCall,
  beforeWords,
  type CrewHooks,
  hookAction,
} from "../hooks/hookStep";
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

/**
 * Said after a stop a crewmate's consent could lift (Ask first, a reviewer's
 * block, a held call): the first mate has no yes to ask for, so the work
 * goes to a crewmate.
 */
// i18n-exempt: a tool answer served to the first mate's model, which stays English
export const SHELL_REFUSED_LEAD =
  "This command did not run, and no yes of the captain's can lift it for you: do not retry it or look for another way to the same effect; give the work to a crewmate.";

/**
 * A refusal's words for the first mate. A final stop (a hook's deny, an
 * administrator's rule, a hard deny) binds a crewmate too, so it keeps
 * `blockedText`'s own words and its "report that it is blocked". Any other
 * stop loses the consent card it names, which the first mate cannot raise,
 * and leads to a crewmate.
 */
export function refusalWords(text: string, notes: string | undefined): string {
  // i18n-exempt: served to the model, never shown
  const final = text.includes(" No yes lets it run");
  const words = final
    ? text
    : [text.split(" Try a safer way")[0] ?? text, SHELL_REFUSED_LEAD].join("\n");
  return [words, notes].filter(Boolean).join("\n");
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
    if (!verdict.run) return refuse(refusalWords(verdict.text ?? "", beforeWords(ran.notes)));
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
    const body =
      outcome.kind === "done"
        ? // i18n-exempt: served to the model, never shown
          `exit ${outcome.exitCode ?? "by signal"}\n${outcome.output || "(no output)"}`
        : backgroundJobReceipt(outcome.jobId, outcome.tail);
    const after = await afterCall(
      hooks,
      "pi",
      options.folder,
      "bash",
      args,
      { content: [{ type: "text", text: body }] },
      signal ? { appTools: new Set(), signal } : { appTools: new Set() },
    );
    const words = afterWords(after, ran.notes);
    return words ? `${body}\n${words}` : body;
  };
}
