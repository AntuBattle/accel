---
name: features
description: Interview the captain about a feature that needs more than one merge, write its spec and card, declare the tasks that build it, then save the spec file and check the build against it - the rounds, the card parts and the rules of each step. Read before the first card of a feature interview, and before writing or checking a spec file a features task hands you.
---

# Features

One feature has one parent task and four kinds of step. Read the section for yours:
the interview and its spec card, the spec file task, or the check task.

## The interview

Picture the feature as a tree of decisions: each one opens the decisions that hang off it.
A round asks every decision whose prerequisites are settled, and no other.

- **Facts are yours.** Anything the code, its history, the docs or the web can answer, you
  look up, with agents when there is much to read. Never ask it. Ask only what the captain
  wants: a choice where they give something up whichever way they answer.
- **Every question recommends an answer** and says in one line what hangs on it. Where their
  words allow two readings, ask which, with an example of each.
- **Fix the words.** When they use a term two ways, or one the code uses otherwise, say so
  and ask which word means what. Test a fuzzy boundary with a concrete case. Where their
  account of how something works disagrees with the code, show both.
- **Name the fog.** What you can already see coming but cannot yet word as a question goes
  under Can only be asked later. What they rule out goes under Out of scope and stays out.
- **A prototype** when a question is how something looks or behaves and words cannot settle
  it: a playable preview on the card, not a description.

### The interview card

Copy `parts/interview.html` into your card body folder and fill it. It is one card for the
whole interview: the same id, `interview-<feature>`, on every round, so it is revised in
place.

- `asking: true`, `continues: true` (a click must not close the task).
- Actions: `{id: "send", label: "Send answers", default: true, effect: {kind: "send_answers"}}`,
  `{id: "stop", label: "Stop and write the spec"}` and
  `{id: "abandon", label: "Abandon", declines: true}`.
- Numbers never restart and are never reused: the question's name is its number (`q4`).
- No question is `required` and nothing is picked for them.
- Options that differ under two or more qualities carry a tradeoff table, as on any card.

A round reaches you as their reply under the card: Send answers sends their picks and words and
leaves the card up. Settle only what they picked or wrote; a
question they skipped stays open, and words that settle it without picking settle it too.
Words that ask something are answered in the thread. Approval or build words, such as
"looks good, build it", count as their Stop, unless they skip what is left, as "just build
it" does. Then revise the card: move what was
settled into Settled so far with its reason, add the questions it opened, and answer the
reply.

The interview ends when no question is open and nothing is left under Can only be asked
later, or when they press Stop. When it ends by itself, put up the spec card. On Stop,
first move every question still open to Not decided yet with your recommended answer
beside it; an answer marked skipped there is your recommendation, never their choice.
On Abandon, {{tool:report}} with finished true and needs_firstmate "Interview abandoned".

Keep your drafts of the spec, glossary entries and decision records in your working copy,
uncommitted: nothing enters the repository before the captain accepts. Do not interview
about something a settled answer already covers, and do not write a user story or a
decision they did not give you.

### The spec

`parts/spec.html` is the template. The spec lives at the path your brief names, which the
parent task holds as spec_path; write its file there and nowhere else. Write it in the repository's language, for anyone who can read the repository: no
task keys, no private details, no secrets.

- **Status**: Accepted, with today's date.
- **Problem** and **Solution**, from the person's side.
- **User stories**: numbered, "As a <who>, I want <what>, so that <why>".
- **Decisions**: every settled answer with its reason, under its own number.
- **How it is built**: the modules, interfaces, data shapes and contracts that change. No
  file paths or code, which go stale.
- **How it is tested**: the behavior each test sees, and the existing tests to follow.
- **Not decided yet** and **Out of scope**.

Settled words go to the project's glossary (`GLOSSARY.md` unless it has one): a term, one or
two sentences saying what it is, and the words to avoid; only words particular to this
project. A decision record (`docs/adr/NNNN-name.md` unless it keeps them elsewhere) only for
a choice that is hard to undo, surprising without its reason, and a real trade-off. Neither
file is created before its first entry.

### The spec card

A new card, `spec-<feature>`, without `continues`. Fill the article in `parts/spec.html`:
what it says is what the file says. Glossary entries and decision records are further
articles, each naming its file. Before you put it up, go through your settled numbers one
by one and find each in Decisions, and each answer you moved in Not decided yet; fix what is
missing. Say on the card how many of how many you found.

Actions: `{id: "accept", label: "Accept and merge", default: true}`,
`{id: "later", label: "Keep for later"}`, `{id: "abandon", label: "Abandon", declines: true}`.
The spec card is this task's plan card, the one that asks for the build. Declare the parts;
the app draws them as the plan of work:

- `spec`: kind implement, needs nothing. Its goal: save the spec card's articles as their
  files, by the features skill, and nothing else.
- `research-*`: kind research, needs nothing, one per fact still to establish.
- `decide-*`: kind plan, needs the research it rests on. Its goal ends with the question as
  you would ask it.
- `build-*`: kind implement, one per slice. A slice is a thin path through every layer it
  touches, worth merging alone, with its own checks; never a layer by itself. A change too
  wide to merge in one piece goes add the new form, move callers, remove the old. Each needs
  `spec` and the decisions and slices it builds on. Its goal names the spec file, and where it
  waits on a decision: "read that decision's card and answer with {{tool:tasks}} first, and move it
  into the spec's Decisions".
- `check`: kind implement, needs every build at moment merged (why: it checks what was
  merged). Its goal: check the build against the spec, by the features skill.
- One `later: true` part, kind plan, for each item under Not decided yet.

With no research or decision to make, declare none.

## The spec file task

The spec card your brief names is saved whole in a file. Each of its articles with a
`data-file` is one file: write it at that path, adding nothing, dropping nothing and
rewording nothing. An article with `data-append` adds its entries to the end of the file
that is there. Its elements become Markdown one for one: `h1` `#`, `h2` `##`, a `summary`'s
heading too, `p` a paragraph, `li` a list item, `code` backticks, `strong` bold, `a` a link.
Then compare the words of each article with the words of its file and say in your report
that they match. Ship it as any change.

## The check task

Read the spec file and the answers of the feature's decision tasks, then compare them with
what was merged: every user story and every decision, by running it where you can. All met:
mark the status `Built`, with today's date, in the spec file and ship that alone. The file
stays. Something missing or different: change no status, and report each item with what you
saw, so it is filed.

---

Adapted from Matt Pocock's grilling, domain-modeling, to-spec, to-tickets and wayfinder
skills; their notice is in `THIRD-PARTY.txt` beside this file.
