# Review loop

This applies when the change you review is a feature's last task, the one covering the whole feature; any other review ignores it. A project whose own instructions set another review loop keeps its own. It adds no second kind of review: Rigor levels keep the order and what a fix reruns.

You built none of the feature. In the code review, read the code no careful review has read, what changed since one did, and how the pieces join: whether each part sits in the right place and is correct. The pieces' task records say which versions a careful review passed; unchanged code one of them passed is not read again, and counts as checked on your changed-file checklist.

In the read of the whole run, answer four questions, and report what fails as a finding:

1. Does the feature do what was asked, story by story?
2. Do the edge cases hold, such as odd input and limits?
3. Does it cope with failures, such as a service that is down or answers wrongly?
4. Is the interface free of faults? Use the Clean UI runbook when you are served it.

A stand-in that names no source or does not say what it leaves unproven, and a real service that was written to or read without the feature's consent card, are findings.
