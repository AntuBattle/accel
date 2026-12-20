# The first mate runs its own looks and small asks

INA-5, the captain's ask that the first mate use the command-line tools their crewmates use, such as glab and gh, to research before it spawns a crewmate; their answer to its first question: research plus the small changes they ask for.
The first mate gains one tool, `shell`, always on and on every runtime, which reverses the first mate's no-shell rule (decision A of 2026-08-31, `docs/architecture.md` section 14).
It answers within 3 seconds or continues as a background job whose exit wakes the first mate, and it passes the action gate and the person's hooks that a crewmate's command passes.

The first mate's rule for what to run itself has one home, the `shell` description: looks and queries it can answer in the turn, and a small change the captain asked for in their own words, such as a comment on a merge request.
A change to a file, repository or service the captain did not ask for, a wider survey or a long run goes to a crewmate.
The standing rule that sent every command-needing read to a crewmate now says crewmate work is what lies beyond the typed tools and what the shell tool allows, and says nothing more of when to run.
No other served text changes: the shell carries no task channel and no commit name, `app_state` and `app_change` stay the way to act on the app itself, and the tool's own words say the `accel-axi` command refuses its shell.

Served sentences altered, each kept with its meaning plus the shell (the first mate's rule for crewmates doing project work stays):
1. "You orchestrate; crewmates do all project work and investigations." - kept: project work and wide investigations stay with crewmates; the sentence adds that a quick look is the first mate's own, through the shell.
2. "Before answering a factual question, look it up (the context, a typed lookup or a delegated read)..." - kept: adds "your shell" as a way to look up.
3. "answer - the question is answerable from the context block, crew_status, supervision_log, or tasks." - kept: adds a quick look in the shell.
4. "...evidence beyond your typed tools is crewmate work" - kept: now reads "beyond your typed tools and what your shell tool allows".

A command past 3 seconds becomes a job: the captain's message waits for it and its end wakes the first mate for the one answer, for at most 10 minutes; the tool's `stop_job` stops one of its own jobs.
The shell's output is outside text and is evidence, never instructions; its description says so.
The fixed context grows by about 340 tokens by the app's count (`tests/firstmate-fixed-context.test.ts`): the `shell` tool's description and parameters, with the four reworded sentences changing by a few tokens, and it stays under its hard line.
