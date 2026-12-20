# A record carries its whole parts tree

A task's detail (`tasks.detail`) may carry `tree`: every task under the record at any depth, each with its parent, key, title, short title, status, close reason, Tasks group and wait line, and the captain's choices on the cards of the record and those tasks.
It is absent on a task with no parts.
A home from before sends no `tree`, and a view then lists the record's direct parts alone, as `parts` gives them.
A view from before ignores the field.
