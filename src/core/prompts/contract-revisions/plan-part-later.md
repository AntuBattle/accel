# A plan card declares a phase it puts off as a later part

INA-29 planned it after the captain asked for a proper hierarchical task view and what closes a parent: a plan that put a phase off ("Later, at CERN, as its own plan") left it only in the card's prose, where nothing kept it open or findable.
Approval filed every part when-ready, with no way to say otherwise.

- `emit_card`'s `parts` description gives a part `later?: true`, a phase the plan puts off, usually of kind plan, which approval files on request in the backlog under the plan's parent, waiting for the captain's Start with its needs kept as waits (about 60 tokens more, served to an answer task's crewmate, not the first mate's fixed context). It says never to leave a put-off phase only in the card's prose, and that a later part takes no `waits_for` or tag wait and no part or step needs it.
- The card contract's plan sentence says to declare a put-off phase as a part with `later` true (about 40 tokens more for an answer task's crewmate). Its home is that sentence.
- The Common workflows guide's ideation section says the same in one bullet (`sequencesSkill`), read when its moment comes, so the fixed context does not grow.
- `start_plan`'s answer reads a later part's line as "later: waits in the backlog for the captain's Start", and its refusals carry the rest: `later` with `waits_for` or `moment`, and a part or step that needs a later part.

## Served sentences removed or altered

From `node scripts/served-sentences.ts`; none removed. The `parts` description's sentence "A step's prerequisites may name part ids." now ends "never a later part."

### Crewmate

1. tool emit_card · parts, and command infinitary-card-axi emit · --parts
   - Before: ... holds the work it needs merged}. A step's prerequisites may name part ids.
   - After: ... holds the work it needs merged, later?: true: a phase the plan puts off ...}. A step's prerequisites may name part ids, never a later part.
   - Mark: kept (says all it did, and adds the later part).
