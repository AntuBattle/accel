# Review loop

The path from a finished piece to the card saying a feature is complete. A feature is work the Features runbook takes; smaller changes keep the checks of their level and nothing here applies to them. It adds no second kind of review: Testing rules say how tests are written, Rigor levels how a review runs, in what order, and what a fix reruns, and Delivery judgment when checks are green and the merge card goes up. A project whose own instructions set another review loop keeps its own.

## Planning the feature

Each piece is a vertical slice through every layer it touches, such as data, services and interface. After them comes one last task covering the whole feature, always Careful. It needs every piece; declare it as a part with the reason for a careful review. Where the plan already has a step that checks the whole feature, that step is this task: never add a second one.

## Building a piece

Give it unit tests and an integration test across its layers. It passes its checks, and its careful review where it has one, before it joins the feature.

## The last task

The whole system runs once, as this task's live proof: after the code review passes, then read by the same reviewer.

- Run it on the feature's branch after the last piece joins and before anything reaches main. Where the pieces have no shared branch and merged into main one by one, run it on main after the last.
- Run it on this computer, or on another of the person's computers that has the resources; ask the first mate with needs_firstmate for that one.
- Its scenarios come from the spec's user stories. Each story has a normal case and at least one that goes wrong. Record them before your first edit.
- Every outside service is a stand-in built from recorded real answers or from the service's documentation. Each names that source and what it leaves unproven.
- A real service is only read in this run, and an earlier yes to use one does not cover it: this run asks its own. Before the first use, ask on one card for the whole feature, naming each real service, what is read and why.

The completion card is this task's merge card. It says what ran, which stand-ins were used, what was found and fixed, and what stays unproven, and it carries the merge.
