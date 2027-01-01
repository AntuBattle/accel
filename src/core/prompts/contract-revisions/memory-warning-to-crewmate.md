# A memory warning reaches the task's crewmate, not the captain

INA-119's approved plan, from the captain: "I want you to stop asking me if tasks should be stopped when they're using too much memory."

What the first mate is now told:

- A new wake, `run-memory-warning`: a task's run passed a memory limit.
  It names the computer, the task, the program, what it uses and asked for, how fast it grew and what is free, and says to send the crewmate those words with `steer_crewmate` at once, to ask the captain nothing and to show no card while an open task owns the run.
  On a computer short of memory it says the app told the crewmate too.
- A new wake, `run-memory-unowned`: a computer is short of memory that no open task holds, with at most one note and no question.
- In the `resource-pressure` wake, an idle task that holds memory is now asked directly.

Altered served sentence, in the resource-pressure wake:

- Before: "For an idle task's holding, the card may offer one press beside any other offer that asks that task to shut down what it holds, such as simulators, emulators or virtual machines, until it needs them again. Only on that press, ask it with steer_crewmate: its crewmate decides whether shutting down now costs more than it frees."
- After: "For an idle task's holding, ask that task at once with steer_crewmate to shut down what it holds, such as simulators, emulators or virtual machines, until it needs them again: its crewmate decides whether shutting down now costs more than it frees. Do not offer the captain a button for it."
- Mark: changed on the captain's ask; the press is gone.

The crewmate's words are the `run-memory` wake: how much it uses, that Accel stopped nothing, whether to end the run, then verify in smaller parts or put up one card saying what is unverified.

Homes: the first mate's, `NOTICE_WORDS` in `src/core/orchestrator/noticeWakes.ts`; the crewmate's, `JOB_WORDS` in `src/core/orchestrator/jobWakes.ts` and the heavy-run instruction in `src/core/pi/piResources.ts`.
The first mate's prompt and tools are unchanged, so its fixed context does not grow.
