# Herdr

[Herdr](https://herdr.dev) is a terminal workspace manager for coding agents.
Infinitary uses the person's own Herdr in two ways: a terminal card that runs it, and a mirror that shows every agent Infinitary runs on this computer in it.
Linux and macOS only; Infinitary never changes Herdr, installs it or starts its server for any reason but the person opening the card.

## The card

Open Herdr terminal (`terminal.herdr`, default `` Ctrl+` ``, rebindable, found by name in command search) or the terminal button beside Settings in the top bar puts a card on the stack.
It is a shell-held entry like the task browser's (`HERDR_TERMINAL_ENTRY_ID`, `src/renderer/src/app/stack.ts`), up to the stack's widest, 1040 px, and it runs `herdr` on the person's default session.
The main process keeps one pseudo-terminal per card (`src/main/herdrTerminal.ts`, `@lydell/node-pty`) and the page draws it with xterm.js (`src/renderer/src/cards/HerdrTerminalView.tsx`).
The client's environment is the host's (`hostEnv()`) without the `HERDR_*` variables Herdr sets in its own panes, with `TERM=xterm-256color`.

While the card's terminal holds focus the main process leaves every key to it except the two window commands that belong to the card (`herdrKeepsKey`, `src/main/keyboard.ts`): the toggle, and `terminal.herdr-full-screen` (default `` Ctrl+Alt+` ``).
The page reports focus through `inf:herdr:focus`; a window that closes the card, blurs or goes loses it.

The card's corner has two buttons and no others:

- **Full screen** fills Accel's window, as a card's Maximize does, and gives it back.
- **Close** (or the toggle key again) ends only the `herdr` client.
  Herdr's server and every agent keep running; nothing is kept open for it.

With no `herdr` on the person's search path the button is hidden and the command refuses with "Herdr is not installed".
`INFINITARY_HERDR` (a program's path, or `none`) and `INFINITARY_HERDR_SESSION` stand in for the program and the session in development and test runs only; a packaged app ignores both, and the end-to-end launcher sets `INFINITARY_HERDR=none` so no journey finds the person's Herdr.

## The mirror

While Accel runs, the core (`src/core/herdr/`) keeps one Herdr pane per live agent on this computer: the first mate, and each crewmate with a live session (`liveAgents`, `agents.ts`).
Only a window's own core mirrors, and only when Herdr is installed (`CoreOptions.herdr`); a command-started run and every test start leave the person's Herdr alone.

Herdr has no source on its agent list, so the mirror knows its panes by the ids Herdr gave them: a workspace labelled `Accel`, one tab per agent labelled by task key, or "First mate" in the person's language; a tab is known again by its id and the label it was given, so a change of language makes the first mate's tab again.
It keeps those ids in `herdr-mirror.json` in the app's data folder, so a later run of Accel finds what an earlier one made, and it never reads, types into or closes any other workspace or tab: a workspace the person opened that Herdr also labels `Accel`, or a tab of their own inside Accel's workspace, stays as it is.
A pass (`HerdrMirror.sync`, `mirror.ts`) reads that workspace and makes it hold exactly the wanted tabs of its own: it creates a missing workspace or tab, closes a tab of its own that is not wanted, a duplicate, or a leftover whose pane reports `accel` though this run never started it, and starts the pane's view where the pane does not report `accel`.
Herdr removes a workspace with its last tab, so a pass that leaves the workspace with no tab forgets its id and makes it again when an agent returns.
A Herdr restart brings the workspace and tabs back as bare shells with their reports cleared; the next pass, within the 15 s heartbeat, starts each view again with no resume command.
The mirror closes a pane when its agent ends and every Accel tab when Accel quits.

Each pane reports `--source accel --agent accel` with a rising sequence (`max(last + 1, now)`; Herdr ignores a stale one) and a state from the agent's facts (`herdrStateOf`): working while it runs, blocked, with the card's title as the message, while a card waits on the person, idle otherwise.
The pane's title is `Accel · KEY · title`, set as metadata and as the terminal's title.
Herdr's own safety net also clears a report when the pane returns to an idle shell prompt.

### The pane's view

Each pane runs `resources/axi-bin/accel-herdr-pane`, a POSIX `sh` and `curl` command shipped beside the task commands.
It streams the transcript from a loopback endpoint (`PaneDoor`, `door.ts`) and sends each line typed to the agent: a crewmate's as the Crewmate tab's prompt does (`inf:task:steer`), the first mate's as the message box does (`inf:converse`).
The endpoint follows the task-command channel's rules (`docs/axi-commands.md`): loopback only, a 256-bit key in a `0600` file in a `0700` folder emptied on open and close, a request with another `Host` or any `Origin` refused before the key is read, and the key naming the agent.
As `accel-axi` is never the crew's (`docs/axi-commands.md`, "Never the crew's"), a request from a program Accel started, or one left running in a crewmate's shell group, is refused before its key is read, by the same reading of the system's process table (`loopbackCaller`); a request whose caller cannot be read is refused too.
The card therefore starts Herdr's server apart from Accel when none runs (`serverApart`, `src/main/herdrTerminal.ts`), in a session of its own and polled until it answers: a client that started it would leave it, and every pane under it, a program Accel started until the card closed.
Every call to `herdr` runs without the `HERDR_*` variables Herdr sets inside its panes.
A pane whose connection the door refuses prints the door's words and asks again after 30 seconds; only an ended agent or an unreachable Accel closes it.
The folder is `herdr-panes` in the app's data folder, one key file per agent, removed with its agent.
A pane holds one connection to the door (`GET /stream`), which reads who asked once, when it opens, and then reads the agent every two seconds itself, sending a record only for what the transcript gained (`inf:tasks:crewmate` with the held revision), so a quiet agent costs one blank line per read and no process-table pass runs after the first.
Each record is a line led by its kind: `t ` the pane's title, `o ` a line of the transcript, `e` the agent ended; a blank line keeps a quiet stream alive, so a pane whose command has ended (the reader exits at the next record) shows as a failed write and the connection closes; a dropped connection opens again and the transcript starts again.
Everything it prints, and the pane's title, has its control characters removed first, so text a crewmate read cannot drive the person's terminal.
A line to a crewmate is held to the Crewmate tab's limit (`CARD_REPLY_MAX_CHARS`), a line to the first mate to the message box's (`CONVERSE_TEXT_MAX_CHARS`), and a longer one is refused in the pane's words.
The words the pane prints come from Accel in the person's language (`GET /words`, `GET /stream`).
A pane whose agent ended prints that and exits.

## Testing

`src/core/herdr/herdrAnswers.fixture.ts` holds answers recorded from Herdr 0.9.5; the unit tests parse them through the same schemas the client uses.
Live checks run only in a session of their own (`herdr --session accel-test`), never the person's default one.
The rule the mirror must keep, one pane per live agent and none outliving it, is checked over every order of up to five events (a start, an end, a restart of Herdr or of Accel, and the person opening a workspace or tab of their own labelled like Accel's), so the rule that the mirror touches nothing it did not make holds too, in `src/core/herdr/mirror.rules.test.ts`.
