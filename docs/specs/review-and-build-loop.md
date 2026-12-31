# Full checks at two moments in the build and review loop

Status: Accepted, 2026-12-31.

## Problem

A Careful change runs its full checks again at every version it sends to review.
It also goes back to the reviewer for every fix, however small.

Eight Careful changes from December 2026 were measured.
The repeated checks took about 1.5 hours in the median change.
Of the 46 reviews that sent work back, 22 found nothing wrong in what the app does.
Fifteen Default changes from the same month ran their project's gate three times in the median change.

## Solution

The app's built-in text tells the crew when full checks run: before the first review, and on the final version after the last one.
Between reviews, each fix gets its focused test.
Small fixes are read once, together with the live proof.
A feature built in pieces gets its full checks as a whole.

Every Default change ends as a Careful one does, with a live proof and a final read.
What Careful adds is a review of the code by someone who did not build it, repeated until no fault is left.

## User stories

1. As a person who asks for a Careful change, I want its full checks to run before the first review and on the final version only, so that it is ready sooner and still fully checked.
2. As a person who asks for a Default change, I want its full checks to run once, on the final version, so that no check is repeated without a reason.
3. As a person who asks for a Default change, I want it shown working and read by someone who did not build it, so that I do not have to find out after the merge that it fails.
4. As a person whose change has only small things left to fix, I want them read with the live proof, so that a comment or a document does not cost another review.
5. As a person whose project has its own CI, I want the final full checks to pass on this computer before the push, so that most failures show before CI runs.
6. As the owner of a project with its own rules on checks, I want the crew to follow them, so that the app's default never overrides my project.
7. As a person who approved a feature in several pieces, I want its full checks to run on the whole feature, so that no piece repeats them.

## Decisions

- **When.**
  Full checks run before the first review and on the final version after the last one, never between.
  Between reviews they cost the most time, and the final version is checked in any case.
  A Default change has no code review, so its full checks run once, on its final version.
- **Default.**
  A Default change always gets a live proof and a final read.
  A reviewer who did not build it then sees it work before the merge.
  The cost is the proof and one more reader on every Default change.
- **Where.**
  The rule is the app's default for every project.
  It is not a rule of one repository, because every project repeats checks the same way.
- **Q1.**
  A small fix does not go back for another review.
  The final read checks it with the live proof, because nearly half of the measured reviews that sent work back found only small things.
  A fault in what the app does always goes back for another review.
- **Q2.**
  The final full checks run on this computer first, then again in the project's CI.
  Most failures then show before the push.
  The cost is that some checks run twice.
- **Q3.**
  When a full check fails on the final version, all full checks run again on the version that holds the fix.
  Every check has then passed on one version.
  The cost is one more set.
- **Q4.**
  New built-in text tells the crew when to run full checks.
  The app keeps no record of their results and refuses no run.
  This is the simplest form, and the crew can still run a check when a fix needs it.
- **Q5.**
  A project's own instructions win when they ask for full checks more often.
  The project keeps control of its checks.
  The cost is that such a project saves less time.
- **Q6.**
  A feature built in several pieces gets its full checks on the whole feature only.
  Each piece runs its own tests before it joins.
  This takes far fewer sets.
  The cost is that a piece that breaks another shows at the end.

## How it is built

The order of a Careful change:

1. The builder works with focused tests and commits.
2. The full checks pass on that version.
   Only then does the builder ask for the first review.
3. Each fix gets its focused test and a format check.
   A fix for a fault goes back for another review.
4. The review that finds no fault passes the code and lists the small fixes still to make.
5. The builder makes all of them together.
   The result is the final version.
6. The full checks and the live proof run on the final version.
7. The same reviewer makes the final read: the live proof, each small fix, and that every full check passed on that exact version.
8. The change is pushed, CI runs, and the merge is offered when CI passes.

When the final read finds a small fix that was not made, the change goes back to the builder.
The new version gets all full checks again.

The order of a Default change:

1. The builder writes down what the live proof must show, then works with focused tests and commits the final version.
2. The full checks and the live proof run on that version.
3. A reviewer who did not build it makes the final read: the live proof against what was asked, and that every full check passed on that exact version.
   The reviewer does not review the code.
4. The change is pushed, CI runs, and the merge is offered when CI passes.

This replaces wording that leaves the wide tests to CI alone when a project has one, and wording that asks for one check by hand.

When the final read of a Default change finds a fault, the change goes back to the builder.
The new version gets all full checks again, the live proof of what the fix reaches, and another final read.

The app gains one kind of assignment: a final read of a version whose code no reviewer has passed.
It starts the same way as a Careful review.
The app already offers no merge while a planned live proof is not accepted, and that now covers Default too.

When a change has nothing to run, such as a document, the live proof says so and the final read confirms it.

The reviewer's assignment changes with it.
A review before the final read neither asks for a full check nor names one as owed.
A failure the builder reports is still read like any failing test.

A review finding gains one mark, which the reviewer sets: a small fix, to be made without holding the code.
The app sends the small fixes to the builder with its request for the live proof, and lists them in the final read's assignment.
The app never judges which findings are small.
Findings recorded earlier carry no mark and keep their meaning.

A review that started with no live proof planned, such as one asked for on earlier work, has no final read.
Its small fixes go back for review as before.

The repeat runs of edited tests are part of the full checks and follow the same two moments.

A feature's pieces that join one shared branch run only their own tests and a format check, also when a piece has a Careful review.
Each piece still gets its own live proof and final read, which asks for the piece's own tests in place of the full checks.
The feature's last task covers the whole and runs the full checks before its first review and on its final version.
A piece that reaches the main branch by itself is a change of its own and follows the order above.

This repository's own rule asks for its full gate before every push.
It gains one exemption: a piece that joins a feature's shared branch.

These rules stay as they are: a Careful change's live proof runs once its code has passed, each new test is shown to fail once, and a rebase repeats checks only when it brings in overlapping changes.

## How it is tested

- The reviewer's assignment is read at a first review, a later review and a final read.
  Only the final read asks for full check results.
  The existing tests of the checks owed before a push are the ones to follow.
- A review that passes the code with two small fixes reaches the builder with both fixes and the request for the live proof.
  The next assignment names both.
  The existing tests of review handoffs are the ones to follow.
- The final read of a Default change is assigned with no earlier code review.
  It names the live proof and the full checks and asks for no review of the code.
  No merge is offered before it accepts the proof.
- A review that finds a fault returns the change to the builder with no request for the live proof, even when it also lists small fixes.
- The evaluation of Careful with a real model gains five cases: only small things found, a fault found, a later review with no full check result, a final version with one missing, and a Default change whose live proof does not show what was asked.
  Each run spends model allowance, so the person allows it first.
- After release, the app's record of the next changes is counted.
  A Careful change shows two sets of full checks and a Default change one.
  A failed final set, an overlapping rebase or a project's own rule explains any more.

## Not decided yet

- Exactly which fixes count as small.
  Recommended: a fix is small only when it changes nothing the app does.
  In doubt it is not small, and a fix after the last review that changes what the app does gets a review of its difference.
- What happens when a full check cannot run on this computer.
  Recommended: the crew names the check and the reason.
  CI covers it when the project has one; otherwise the crew asks before the merge.

## Out of scope

- A record in the app of which version passed which check, and any new view of checks when a merge is offered.
- Refusing a full check that starts at another moment.
- A review of the code of a Default change.
- Quick changes, which keep only the checks their repository asks for.
- Making tests start faster.
- Leaving the time a computer sleeps out of task times.
