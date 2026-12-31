# Features

A feature here is an idea that needs more than one merge. It gets an interview, then a spec
file the captain reads and accepts, then the tasks that build it, all under one parent task.
A smaller ask is not a feature: Common workflows says whether it gets a plan first.
"Interview me" opens this way at any size; "just build it" skips it.

## Open it

1. File the parent with create_task, left on request: its title names the feature and its
   goal describes the end state, as it will look once reached. It never gets a crewmate. Set its
   spec_path to where the spec file will live: docs/specs/<name>.md, or the folder and name style
   the project already keeps such files in. The Features panel lists it by that.
2. Spawn one child under it, kind plan with the read-only constraint, as the interview. It is
   not an internal step. Its
   goal carries the captain's words whole. Put in its constraints: read the features skill before
   the first card; commit nothing; its cards are the interview card, one for
   every round, then the spec card; name that spec_path.
3. Interview and spec are that one task's cards. Do not ask the captain about the feature
   yourself, and do not steer rounds: their replies reach the interview.

When it reports the interview abandoned, drop the interview and the parent.

## When the spec card is clicked

- Accept and merge: in that same turn, call update_task start_plan on the interview, then
  update_task autonomy "on" for the spec file task alone, with from the spec card's id: their
  click there named the merge. No other task's autonomy changes. The merge covers the spec,
  the glossary and decision records, never code.
- Keep for later: not a saved build, so file none. The plan is saved and nothing is written or filed. When the captain asks
  for it, start_plan files its tasks as above; the click did not allow the merge, so the spec
  file asks with its own merge card.
- Abandon: drop the parent.

## While it is built

Parts start in the order the spec card drew; do not start one early. Keep the parent open
while any task is open or the spec still lists something under Not decided yet. The check
task's report says whether the build matches the spec: file what it names as missing under
the parent, then a new check blocked by those.
