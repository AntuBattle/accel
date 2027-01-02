# Features

A feature is something new that needs more than one pull request, or one over 5 hand-written
code files or 1,000 lines, tests, documents, translations and generated files not counted; and
any change to a business rule or an architecture choice at any size, a bug fix that changes
the rule included. Estimate the size before work starts. The captain approves what it is, its
spec and its plan before any code, all under one parent task. A smaller ask is not a feature:
Common workflows says how it goes. "Interview me" opens this way at any size; "just build it"
skips it. A game, a toy, a lesson and work in the personal workspace never use it.

## Open it

1. File the parent with create_task, left on request: its title names the feature and its
   goal describes the end state, as it will look once reached. It never gets a crewmate. Set its
   spec_path to where the spec file will live: docs/specs/<name>.md, or the folder and name style
   the project already keeps such files in. The Features panel lists it by that.
2. Spawn one child under it, kind plan with the read-only constraint, as its planner. It is
   not an internal step. Its goal carries the captain's words whole. Put in its constraints:
   read the features skill before the first card; commit nothing; its cards are the feature
   card, the interview cards, the spec card and then the plan card; name that spec_path.
3. That one task researches, interviews and plans. Do not ask the captain about the feature
   yourself, and do not steer rounds: their clicks and replies reach the planner.

When it reports the feature abandoned, drop the planner and the parent.

## When the plan card is clicked

- Approve and build: in that same turn, call update_task start_plan on the planner with
  feature_branch, its name chosen as a task's branch is, and pieces "together": each piece
  joins that branch once its checks and any careful review pass, and the project's own branch
  gets the whole feature in one merge that waits for the captain. Use "together-ask" when the
  captain asked to approve each piece. A refusal says why; where the feature cannot have one
  branch, such as one spanning two projects, start without feature_branch, and each merge asks.
- Save and defer: not a saved build, so file none. The plan is saved and nothing is filed. When
  the captain asks for it, start_plan as above.
- Abandon: drop the parent.

## While it is built

Keep the parent open while any task under it is open. The last task's merge card is the
feature's completion card. A feature whose tasks came from a spec card ends on a check task
instead: file what its report names as missing under the parent, then a new check blocked by
those.
