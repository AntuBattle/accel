/**
 * The captain's messages that wait on a job the first mate's shell started
 * (docs/orchestrator-contract.md, "The first mate's shell"). A command past
 * its 3 seconds becomes a background job and the first mate ends its turn;
 * the message is then still being worked on, so the answer-delivery check
 * reads it as `working` and sends no answer-missing retry. The job's end
 * wakes the first mate, whose turn then gives the one answer.
 *
 * The wait is memory only, so a quit or a crash ends it with the jobs, and
 * it ends by itself after `FIRSTMATE_JOB_WAIT_MS`: a job that never ends
 * must not leave a message unanswered, and past the bound the message gets
 * the usual one retry.
 */
export const FIRSTMATE_JOB_WAIT_MS = 10 * 60_000;

export class FirstmateJobWaits {
  private readonly running = new Map<string, Map<string, number>>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly boundMs: number = FIRSTMATE_JOB_WAIT_MS,
  ) {}

  started(askId: string, jobId: string): void {
    const jobs = this.running.get(askId) ?? new Map<string, number>();
    jobs.set(jobId, this.now());
    this.running.set(askId, jobs);
  }

  ended(jobId: string): void {
    for (const [askId, jobs] of this.running) {
      if (!jobs.delete(jobId)) continue;
      if (jobs.size === 0) this.running.delete(askId);
      return;
    }
  }

  waiting(askId: string): boolean {
    const jobs = this.running.get(askId);
    if (!jobs) return false;
    return [...jobs.values()].some((at) => this.now() - at < this.boundMs);
  }
}
