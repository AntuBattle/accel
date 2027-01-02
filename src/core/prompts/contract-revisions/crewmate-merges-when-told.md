# A crewmate merges a pull request when the captain tells it to

The captain's ask: a crewmate should merge from its shell only when instructed to by the captain, and then should not refuse.
Before it, a crewmate told "merge it" closed its card and handed the words to the first mate, or sent the captain to a button.

- The shared card-reply rule (`CARD_REPLY`, the core) says a reply authorizes merging only when its words instruct it, and that a crewmate so instructed merges the pull request from its shell.
  Any other merge, such as one into a project kept on this computer, still goes to the first mate as before.
- The crewmate's own half is its prompt's identity paragraph and what opens a thread reply or a Crewmate tab message; it is not part of this contract.
- The first mate's own merges, and how it files and steers work, are unchanged.

By the prompt budget's count (characters / 4), the core grows by about 25 tokens.

## Served sentences removed or altered

From `node scripts/served-sentences.ts`.
The first two are the same for the crewmate and the first mate; the third is the crewmate's alone.

1. prompt
   - Before: Replies resolve nothing but signs_off, settles and puts_off; buttons stay: a reply is not a closing choice and does not authorize merging; never close merely for a reply.
   - After: Replies resolve nothing but signs_off, settles and puts_off; buttons stay: a reply is not a closing choice and authorizes merging only when its words instruct it; never close merely for a reply.
   - Mark: dropped: "does not authorize merging", on the captain's ask.
2. prompt
   - Before: For merging, discarding, a fresh try after they reject the result or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.
   - After: For any other merging, discarding, a fresh try after they reject the result or unrelated work, close your card and report the captain's words verbatim with needs_firstmate, naming the card's id; the first mate acts.
   - Mark: moved: a pull request's merge is now the sentence before it, "When their words instruct a crewmate to merge a pull request, it merges from its shell."
3. prompt
   - Before: Never merge a pull request or push to a default branch from your shell, even when your goal names that merge: a merge goes only through your merge card, and one past the branch rules, such as an admin merge the captain asks for, only through check_change skipRules and its card, which the captain's click alone sends; if your task cannot prepare that card, report it for the first mate to route.
   - After: Never merge a pull request or push to a default branch from your shell unless the captain instructs it, in their own words or in their words relayed by the first mate; then do it, never refuse, and go past a branch rule only when their words say so. A goal that names the merge is no such instruction: without one, a merge goes only through your merge card, and one past the branch rules only through check_change skipRules and its card, which the captain's click alone sends; if your task cannot prepare that card, report it for the first mate to route.
   - Mark: dropped: "such as an admin merge the captain asks for", which is now an instruction the crewmate follows.
