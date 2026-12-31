**Full checks**: everything a project requires before a push, such as its whole gate and the repeat runs of edited tests. One run of all of them is a set. Avoid: push condition, wide suite.

**Focused test**: the test of the one thing a fix changed. Avoid: quick check, spot check.

**Final version**: the committed version of a change that would be merged. Avoid: last head, finished version.

**Small fix**: a fix to a comment, document, test or piece of evidence that changes nothing the app does. Avoid: nit, minor finding.

**Live proof**: a change shown working once, in the real app or service, on its final version, with the evidence kept. Avoid: check by hand, smoke test.

**Final read**: the last look at a change before its merge. A reviewer who did not build it reads the live proof and, in a Careful change, the small fixes. Avoid: proof round, last review.
