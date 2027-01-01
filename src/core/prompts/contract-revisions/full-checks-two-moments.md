# Full checks at two moments

The approved spec `docs/specs/review-and-build-loop.md`, its build loop part: review rounds cost most of their time re-running a project's checks, and a comment or test nit cost another whole round.

- Default's care section: the full checks (everything the project requires before a push) run once, on the final version, on this computer before the push, then CI where the project has it. A failed final run is fixed and all of them run again. Each earlier fix gets its focused test. A project's own instructions win.
- The careful-change skill: the full checks run before the first review is asked for and on the final version after the last one, never between; the push condition that ran them beside each review round is gone.
- The testing section: the repeated runs of edited tests belong to the full checks.
- The reviewer's brief: one full checks line per round. Only the final read asks for their results; no round names a check as owed. A finding may carry the `smallFix` mark; while live proof is still to be read, a marked finding does not hold the code, and the final read's assignment lists each one.
- The handoffs: the fix handoff asks for focused tests only; the proof handoff lists the small fixes and asks for the full checks on the final version; the ship handoff asks that they passed on that version.
- The report's validation shape gains the optional `smallFix` field on a finding.

The first mate's instructions are unchanged. The crew's grow by the numbers `node scripts/served-sentences.ts` lists.
