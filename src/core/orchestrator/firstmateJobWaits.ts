/**
 * The captain's messages that wait on a job the first mate's shell started
 * (docs/orchestrator-contract.md, "The first mate's shell"). A command past
 * its 3 seconds becomes a background job and the first mate ends its turn;
 * the message is then still being worked on, so the answer-delivery check
 * reads it as `working` and sends no answer-missing retry. The job's end
 * wakes the first mate, whose turn then gives the one answer.
 *
 * The hold lasts until that wake's turn has ended, not until the process
 * exits: a command that exits before the turn that started it ends would
 * otherwise leave the message unanswered while its wake still waits on the
 * lane, and the retry would serve first and without the shell. A job still
 * running ends the hold after `FIRSTMATE_JOB_WAIT_MS`, since one that never
 * ends must not leave a message unanswered; `onBound` then reads the
 * message once more so the usual one retry happens. The wait is memory
 * only, so a quit or a crash ends it with the jobs.
 */
export const FIRSTMATE_JOB_WAIT_MS = 10 * 60_000;

type Job = {
  startedAt: number;
  /** The inbox row of the job's exit wake, once queued: the hold lasts while it stays. */
  wake?: number;
  /** The process has exited; its wake is being queued. */
  exited: boolean;
};

export class FirstmateJobWaits {
  private readonly running = new Map<string, Map<string, Job>>();

  constructor(
    private readonly options: {
      /** Whether an inbox row still waits on the lane or in a turn that has not ended. */
      rowHeld: (rowId: number) => boolean;
      /** Reads every open message again, once the bound has passed. */
      onBound: () => void;
      now?: () => number;
      boundMs?: number;
    },
  ) {}

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private get boundMs(): number {
    return this.options.boundMs ?? FIRSTMATE_JOB_WAIT_MS;
  }

  started(askId: string, jobId: string): void {
    const jobs = this.running.get(askId) ?? new Map<string, Job>();
    jobs.set(jobId, { startedAt: this.now(), exited: false });
    this.running.set(askId, jobs);
    setTimeout(() => this.options.onBound(), this.boundMs).unref();
  }

  /** The job's process exited; its wake is queued next (`woke`). */
  ended(jobId: string): void {
    const job = this.find(jobId);
    if (job) job.exited = true;
  }

  /**
   * The job's exit wake was queued as `rowId`, or none was (`null`: a quit
   * or crash wakes nobody), which ends the hold at once.
   */
  woke(jobId: string, rowId: number | null): void {
    for (const [askId, jobs] of this.running) {
      const job = jobs.get(jobId);
      if (!job) continue;
      if (rowId === null) {
        jobs.delete(jobId);
        if (jobs.size === 0) this.running.delete(askId);
      } else {
        job.exited = true;
        job.wake = rowId;
      }
      return;
    }
  }

  waiting(askId: string): boolean {
    const jobs = this.running.get(askId);
    if (!jobs) return false;
    for (const [jobId, job] of jobs) {
      const held =
        job.wake !== undefined
          ? this.options.rowHeld(job.wake)
          : this.now() - job.startedAt < this.boundMs;
      if (held) return true;
      jobs.delete(jobId);
    }
    this.running.delete(askId);
    return false;
  }

  private find(jobId: string): Job | undefined {
    for (const jobs of this.running.values()) {
      const job = jobs.get(jobId);
      if (job) return job;
    }
    return undefined;
  }
}
