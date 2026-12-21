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
  type HookStop,
  hookAction,
} from "../hooks/hookStep";
import type { BashOutcome } from "../jobs/jobManager";
import { backgroundJobReceipt } from "../pi/bashWords";
import type { ShellInput, ShellRun } from "../pi/shellTool";
import { gateAction, piPass } from "../policy/actionKinds";
import { finalStop, STOPPED_HEAD, stopWhy } from "../policy/actionOrder";
import { gateCall } from "../policy/gateCall";
import { ShellCalls } from "../session/shellCalls";
import type { FirstmateJobWaits } from "./firstmateJobWaits";
import { shellOutputAnswer } from "./shellOutputFence";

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
  /** The first mate's evidence folder, made beside the scratch folder so a command can write a picture or recording into it. */
  evidenceFolder?: string;
  approval: () => CrewApproval;
  /** The home's gate for the first mate. */
  gate: (
    action: GateAction,
    captain: string,
    signal?: AbortSignal,
    approval?: CrewApproval,
  ) => Promise<GateVerdict>;
  /** The person's hooks and the organization's, as a crewmate's calls meet them. */
  hooks: Omit<CrewHooks, "sessionId" | "transcriptPath">;
  /** The audit stream's ear (`OrgTelemetry.audit`). */
  audit: (body: ShellAuditBody) => void;
  /** `JobManager.stopOwned`: the first mate stops one of its own jobs by its id. */
  stop: (jobId: string) => Promise<{ already: boolean } | undefined>;
  /** Where a background job's message waits for its end. */
  waits: FirstmateJobWaits;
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
 * A refusal's words for the first mate. A final stop keeps the gate's own
 * words and its "report that it is blocked". Any other stop is composed
 * from why the gate stopped it, with the consent card it would name left
 * out, which the first mate cannot raise, and leads to a crewmate.
 */
export function refusalWords(
  verdict: GateVerdict,
  hook: HookStop | undefined,
  notes: string | undefined,
  cut = false,
): string {
  const words = finalStop(verdict, hook?.answer)
    ? (verdict.text ?? "")
    : [
        `${STOPPED_HEAD} ${stopWhy({ step: verdict.step, ...(verdict.review ? { review: verdict.review } : {}), ...(cut ? { cut: true as const } : {}) }, undefined, hook ? { answer: hook.answer, words: hook.words } : undefined)}.`,
        SHELL_REFUSED_LEAD,
      ].join("\n");
  return [words, notes].filter(Boolean).join("\n");
}

/**
 * The shell for one tool set; `captain` reads the captain's words in the turn
 * running now, which the reviewer reads, and `askId` the message that turn
 * answers, which waits for a job the call leaves running.
 */
export function firstmateShell(
  options: FirstmateShellOptions,
  captain: () => string,
  askId: () => string | undefined,
): ShellRun {
  const calls = new ShellCalls({ workingCopy: options.folder });
  calls.listen(options.audit);
  const hooks: CrewHooks = { ...options.hooks, sessionId: () => FIRSTMATE_SHELL_OWNER };
  return async (input: ShellInput, signal?: AbortSignal) => {
    if (input.stopJob) {
      // Only its own jobs: `stopOwned` answers none for another owner's.
      const stopped = await options.stop(input.stopJob);
      // i18n-exempt: served to the model, never shown
      if (!stopped) return `No background job ${input.stopJob} of yours is running.`;
      // i18n-exempt: served to the model, never shown
      if (stopped.already) return `Background job ${input.stopJob} is already stopping.`;
      // i18n-exempt: served to the model, never shown
      return `Stopping background job ${input.stopJob}.`;
    }
    const command = input.command;
    // i18n-exempt: served to the model, never shown
    if (!command) throw new Error("Give a command to run, or stop_job to stop a background job.");
    const callId = randomUUID();
    const call = {
      command,
      ...(input.description ? { description: input.description } : {}),
    };
    calls.started(callId, { ...call, cwd: options.folder });
    // Whatever stops the call after it started, a throw included, ends its audit entry once.
    let ended = false;
    const end = (failed: boolean) => {
      if (ended) return;
      ended = true;
      calls.ended(callId, failed);
    };
    try {
      await mkdir(options.folder, { recursive: true });
      if (options.evidenceFolder) await mkdir(options.evidenceFolder, { recursive: true });
      const args = { command };
      const ran = await beforeCall(hooks, "pi", options.folder, "bash", args, {
        appTools: new Set(),
        ...(signal ? { signal } : {}),
      });
      const action = gateAction(
        "pi",
        "bash",
        args,
        piPass(options.folder, "bash", args, new Set()),
      );
      const verdict = await gateCall(
        options.approval(),
        (asked, aborted, approval) => options.gate(asked, captain(), aborted, approval),
        ran.stop ? { ...action, hook: hookAction(ran.stop.answer, ran.stop) } : action,
        signal,
      );
      if (!verdict.run)
        throw new Error(
          refusalWords(verdict, ran.stop, beforeWords(ran.notes), action.cut === true),
        );
      const asked = askId();
      const outcome = await options.run({
        ownerId: FIRSTMATE_SHELL_OWNER,
        command,
        cwd: options.folder,
        ...(input.background !== undefined ? { background: input.background } : {}),
        jobEnded: (end) => calls.jobEnded(callId, end),
      });
      if (outcome.kind !== "done" && asked) options.waits.started(asked, outcome.jobId);
      calls.answered(
        callId,
        outcome.kind === "done" ? { exitCode: outcome.exitCode } : { jobId: outcome.jobId },
      );
      const body =
        outcome.kind === "done"
          ? // i18n-exempt: served to the model, never shown
            `exit ${outcome.exitCode ?? "by signal"}\n${shellOutputAnswer(outcome.output || "(no output)", callId)}`
          : backgroundJobReceipt(
              outcome.jobId,
              outcome.tail ? shellOutputAnswer(outcome.tail, outcome.jobId) : undefined,
            );
      const after = await afterCall(
        hooks,
        "pi",
        options.folder,
        "bash",
        args,
        { content: [{ type: "text", text: body }] },
        signal ? { appTools: new Set(), signal } : { appTools: new Set() },
      );
      end(after.fail !== undefined);
      const words = afterWords(after, ran.notes);
      if (after.fail) throw new Error(`${body}\n${words}`);
      return words ? `${body}\n${words}` : body;
    } catch (caught) {
      end(true);
      throw caught;
    }
  };
}
