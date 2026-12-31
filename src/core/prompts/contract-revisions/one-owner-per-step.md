# Each step of the work has one owner

A planner could be told two things about one step: its brief said its task lands as one card while its runbook asked for an interview card and then a spec card, the plan rules read as if every card a planner put up asked for a build, and a personal skill and a runbook could each describe how to plan.
The approved plan for one Features flow gave each step one owner, listed in `docs/runbooks.md`, "The owner of each step".

What the first mate and a planner are told now:

- The plan card is the card that asks for a build: only it declares parts or plan steps, asks careful review and offers "Approve and build".
  A card ahead of it declares `continues`, and approval or build words there move to its next step; only words such as "just build it" or "skip the interview" start the build.
  Home: the hand-over rules (`cardContract.ts`), read by plans and answer tasks.
- "How this fits" goes on the plan card, or on a recommending card with no plan card to follow. Home: the same rules.
- Where a runbook that is on and a personal skill both describe how work is planned, asked about or reviewed, the runbook decides.
  Homes: the personal ranking of each seat (`PERSONAL_RESOURCE_RULES`, the first mate's skill index).

What a crewmate is told besides: its answer brief names several cards where its runbook asks for them, and an optional question may stay optional where a runbook says a skipped one stays open, and it asks what a runbook on its task says to ask.
The runbooks say the same where they had said otherwise:

- Features: a smaller ask is not a feature, and Common workflows says whether it gets a plan first; approval or build words under an interview count as its Stop; the spec card is that task's plan card.
- Common workflows: whether an ask is a feature is judged before planning it, and a plan that then finds separate pieces declares them itself; the built-in sequences text says the same.
- Review loop: the whole run asks its own yes for a real service, and unchanged code a careful review passed counts as checked on the reviewer's checklist.

 on a card that continues its task, and offers Critique only on a plan card that does not.

The first mate's fixed context does not grow: the words reach it in the plans guide, read at that moment, and in its personal section.
The first mate's plans guide grows by about 130 tokens (characters / 4), and a crewmate's prompt by about 35.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. prompt
   - Before: Otherwise ask only if impossible to interpret; report reasonable calls.
   - After: Otherwise ask only if impossible to interpret, or what a runbook on your task says to ask; report reasonable calls.
   - Mark: kept (says all it did); the added clause leaves which questions to the runbook, such as an interview's rounds.
2. prompt
   - Before: An optional question may be skipped, sending its data-inf-recommended option, tagged Default: leave it optional only when you would act on that option unasked, and mark one.
   - After: An optional question may be skipped, sending its data-inf-recommended option, tagged Default: leave it optional only when you would act on that option unasked, or a runbook says a skipped one stays open, and mark one.
   - Mark: kept (says all it did); the added clause is the case a runbook's interview needs.
