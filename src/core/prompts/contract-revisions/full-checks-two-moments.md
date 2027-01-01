# Full checks at two moments

The approved spec `docs/specs/review-and-build-loop.md`, its build loop part: review rounds cost most of their time re-running a project's checks, and a comment or test nit cost another whole round.

- Default's care section: the full checks (everything the project requires before a push) run once, on the final version, on this computer before the push, then CI where the project has it. A failed final run is fixed and all of them run again. Each earlier fix gets its focused test. A project's own instructions win.
- The careful-change skill: the full checks run before the first review is asked for and on the final version after the last one, never between; the push condition that ran them beside each review round is gone.
- The testing section: the repeated runs of edited tests belong to the full checks.
- The reviewer's brief: one full checks line per round. Only the final read asks for their results; no round names a check as owed. A finding may carry the `smallFix` mark; while live proof is still to be read, a marked finding does not hold the code, and the final read's assignment lists each one.
- The handoffs: the fix handoff asks for focused tests only; the proof handoff lists the small fixes and asks for the full checks on the final version; the ship handoff asks that they passed on that version.
- The report's validation shape gains the optional `smallFix` field on a finding.

The first mate's served text is unchanged. The Default care and testing words every crewmate is served grow by about 135 tokens (counted as four characters to a token).

Removed or altered served sentences (`node scripts/served-sentences.ts`), all in the crewmate's prompt:

1. Default rigor, before a pull request
   - Before: Before opening or updating a pull request: [...] and check the change once, at its final version: run the tests that cover it, end-to-end tests of a changed surface included, and the format and lint checks already installed.
   - After: Before opening or updating a pull request: [...] and run the full checks on its final version, the one that would be merged, on this computer before the push: everything the project requires before a push, such as its gate and the repeated runs of edited tests, and, where its instructions name no gate, the tests that cover the change, end-to-end tests of a changed surface included, with the format and lint checks already installed.
   - Mark: kept (says all it did), and asks for the project's whole set of checks.
2. Default rigor
   - Before: The project's own CI runs the wide suite; where a project has none, run its gate once.
   - After: Push once they pass; where the project has CI, it then runs too.
   - Mark: dropped "where a project has none, run its gate once" on purpose: the gate now runs on this computer before the push whether or not the project has CI (the approved spec's second decision).
3. Default rigor
   - Before: Repeat a passing check only when the code changed since, as a rebase that brings in overlapping changes does.
   - After: Repeat a passing run only when the code changed since, as a rebase that brings in overlapping changes does.
   - Mark: kept (says all it did).
4. Testing rules
   - Before: Run the tests that cover your change once, at its final version; the project's own CI runs the wide suite.
   - After: Run the tests that cover your change at its final version, and the full checks when your rigor level's guidance says.
   - Mark: moved: when the wide checks run is the rigor level's to say.
5. Testing rules
   - Before: Where a project has none, run its gate once, or past the cap request its prescribed sweep.
   - After: Where a gate is past the cap, request its prescribed sweep.
   - Mark: moved: "run its gate" is Default rigor's "run the full checks on its final version".

Added sentences, besides the ones above: "Until the final version, each fix gets its focused test." "At Default they run once; Careful also runs them before its first review, as its skill says." "When a full check fails on the final version, fix it and run all of them again on the fixed version." "A project's own instructions on when checks run win." "Those repeated runs are part of the full checks and run when they do."
