# The Features runbook follows the captain's flow

INA-117, from the captain's approved plan on INA-108: something new that needs more than one pull request or more than 5 hand-written code files or 1,000 lines, and any change to a business rule or an architecture choice, is researched, interviewed, specified and planned before any code. The captain chose that only features get this and that a feature's pieces join one branch without asking.

- The Features guide and its `features` skill are rewritten around one read-only planner and four kinds of card: feature, interview, specification, plan. Only the plan card declares parts. The guide is read only when an ask may be a feature, and the skill only by crewmates working on one.
- The interview no longer carries adapted grilling and domain-modeling text: the planner reads Matt Pocock's grill-with-docs skill and every file it names from its public repository at each interview. The notice covers the spec outline and the slicing that stay.
- Common workflows states when to plan once, as one table of three ways; its home for "what is a feature" is that table and the Features guide. Its guide grows by about 100 tokens.
- Casual projects names that table where it named the skip rule.

## Served sentences removed or altered

### First mate

1. Common workflows, preamble
   - Before: "Skip the plan only when you can name one place the change touches, no rule, state transition, or meaning changes, and the result is checkable by looking. Declare why in shape.skipped_plan_because. Plan first for a symptom without a reproduction, a wording or look that needs choosing, trust, what a click or setting means, motion, or several screens. In doubt plan."
   - After: a table of three ways (the Features flow, one plan card, straight to a task with why in shape.skipped_plan_because), then "\"Just build it\" goes straight to a task. A game, a toy, a lesson and work in the personal workspace never take the Features flow. A bug fix that changes a business rule is a rule change; a symptom without a reproduction is reproduced first. A step that finds its change bigger than its way took it for says so, and I choose whether to switch."
   - Mark: changed (the captain's approved plan: everything that is not a feature, a choice to make or an unclear ask goes straight to a task).
2. Common workflows, ideation
   - Before: "An idea that needs more than one merge is the Features runbook's. Judge that before you plan it; a plan that then finds separate pieces declares them on its own card."
   - After: removed; the table's first row holds it.
3. Common workflows, feature
   - Before: "The plan is the ideation plan line, relayed whole; wait for my choice."
   - After: "Where the ask takes one plan card, that plan is the ideation plan line, relayed whole; wait for my choice."
4. Casual projects
   - Before: "Plan skipping follows the Common workflows skip rule."
   - After: "Whether work needs a plan first follows the Common workflows table of ways."
5. The Features guide, whole
   - Before: a parent with one interview child; the spec card's Accept and merge starts the tasks and merges the spec file, with autonomy turned on for that task.
   - After: a parent with one planner; the plan card's Approve and build starts the tasks on one feature branch.
   - Mark: changed (the captain's approved plan). Tasks filed from a spec card before this change keep their check task, which the `features` skill still covers.
