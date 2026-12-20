# A never-started parent's goal check is a wake

The captain asked, on INA-23 and INA-29, when a parent task closes, and approved planning a goal check before the host closes a parent that never started (INA-29's part goal-check).
Before, a parent whose last part closed by the captain's merge click, an answer-card choice, an outside merge or a sub-parent's close reached the first mate with no word about the parent: the settled wake carried no parent facts, and the host closed the parent once the turn on the part's news ended.
Only `settle_task` and the `update_task` drop answer told the first mate the parent would close.

What changed for the first mate:

- A new wake, `parent-goal-check`, names a never-started parent whose every part closed: its key, title, goal (or that it records none), basis, how it closes when the turn ends, and each part's key, title, close and outcome summary. It says to compare the goal and every piece its plan named with the parts and to file each missing piece under the parent, as an on-request part when it should wait for the captain.
- The host sends it once per newest part close, and the parent stays open until the first mate's turn on it ends. A part filed under the parent keeps it open.
- The `settle_task` and `update_task` drop answer that names the parent carries the same instruction and counts as the check, so no second wake follows. Its sentence now ends "as an on-request part when it should wait for the captain".

Homes: the `parent-goal-check` wake, which is the one home of the rule; the close answer's sentence is shared with it (`parentCloseWords`).
The fixed context does not grow; the wake is served only when a parent's parts have all closed.
