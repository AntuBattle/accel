# Accel

Accel is a desktop fork of [Infinitary](https://github.com/infinitary-labs/infinitary-apps)
with its own name, its own mascot and (in progress) selectable dictation
backends. Only the desktop app is changed: the iOS (`ios/`) and Android
(`android/`) apps are Infinitary's and are not built or shipped by Accel.

## What Accel changes

**Identity.** The operating system knows Accel by its own bundle id
(`io.github.antubattle.accel`), product name, data folders (`accel`,
`accel-dev`), installers, desktop entry and secret store entries, so Accel and
Infinitary install side by side and never read or move each other's work.
Linux ships the AppImage only; the deb and rpm packages carry a root updater
and polkit policy under Infinitary's names. On Linux the two share one crew
memory group, so one app's load can stop the other's program
("Standing differences").

**Code names stay Infinitary's.** Channels (`inf:`), protocol headers, git refs,
commit trailers and lowercase ids are unchanged, so Accel still pairs with
Infinitary phones and computers and keeps merging upstream cleanly.

**Settings.** `ACCEL_<NAME>` environment settings come first;
`INFINITARY_<NAME>` and `FM3000_<NAME>` still read.

**Task commands.** A crewmate's commands are `accel-<tool>-axi`
(`resources/axi-bin/`); the older `infinitary-` and `fm-` names still run.

**Updates.** An installed Accel reads no release source
(`src/core/update/accelUpdates.ts`): Accel publishes no updates yet, and
Infinitary's would install Infinitary over Accel.

**Mascot.** `mascot-painter.ts` draws the first mate as a sphere of linked
nodes with signals running through it, inside one beam ring, keeping
Infinitary's painter interface
(`src/renderer/src/character/firstmatePainter.ts`); `beam-tracks.css` draws the
orbit rings behind it. `electron.vite.config.ts` wraps Infinitary's config and
swaps the painter in.

Infinitary's state machine still decides what plays and for how long; the
painter only draws it. `drawFrame` also says whether anything moved: after
`setResting(sim, true)` the idle float stops, and with nothing playing the
painter holds one still frame. Reduced motion draws one still frame for each
state. The `MASCOT` constant at the top of the painter holds the look's four
multipliers. `tests/browser/accel-mascot.test.ts` checks the still frames, and
that the "All set" check stays where Infinitary's replies draw it.

## Run and build

```sh
pnpm install
pnpm dev --config accel/electron.vite.config.ts
pnpm build --config accel/electron.vite.config.ts
```

Without the flag the same commands draw Infinitary's own mascot.

## Upstream updates

The visible rename is a script, so an upstream merge never needs it redone by
hand:

```sh
git fetch upstream
git merge upstream/main            # on a conflict in renamed words, take upstream's side
node accel/rebrand.ts              # renames what a person reads, the task commands and launchers
pnpm generate:messages             # and the other generators check:changed names
pnpm check:changed
```

`accel/rebrand.ts` rewrites "Infinitary" to "Accel" only inside string
literals, template text, JSX text and regex patterns under `src/` and the
tests' subfolders, never in code names, comments, "Infinitary Labs", a path
segment or a hyphenated name. It skips the phone checks' helpers
(`tests/helpers/phone*`): they find the iPhone app in the simulator's logs by
its process name, which is still Infinitary. In the launchers
(`resources/axi-bin/`) it renames what they print, which the app reads back by
Accel's words, and leaves their comments. The catalog
(`src/shared/i18n/messages/`) is renamed in its JSON, except `phone.json`.
`node accel/rebrand.ts --check` exits 1 naming each file still to rename.

The identity (`src/shared/codeNames.ts`, `src/shared/userDataFolders.ts`,
`package.json`, `electron-builder*.yml`) is edited by hand and conflicts only
when upstream changes those lines.

### Standing differences

An upstream merge keeps these; a clash that brings upstream's side back is
resolved for Accel's.

**Card links.** Accel does not offer Share a card as a link: no card goes to
upstream's share service. The computer refuses every card-link request
(`src/core/cardLinks/noCardLinks.ts`, held by `noCardLinks.test.ts`). The
channels, types and phone screens stay, so an Infinitary phone or computer
that pairs with Accel is told sharing is off. Upstream's tables are still
created (`src/core/storage/cardLinkTables.ts`), so the schema and its
migration numbers stay upstream's: never drop or renumber an upstream
migration.

**Accel's saved columns.** A saved record keeps a migration by its number, so
Accel adds no entry to `MIGRATIONS` and no file to `migration-steps/`: a later
upstream step would take that number, and records that ran Accel's would skip
it. Accel's own columns go in `src/core/storage/accelColumns.ts`, which adds
what is missing on every full open. It also adds `captain_asks.spoken`, which a
record saved by the build that numbered `answers_sent` never gets from
upstream's step.

**System resource scheduler.** It is on by default, so a heavy run waits for
memory; upstream's is off.

**Crew memory group.** `infinitary-crew.slice` is a code name, so on Linux an
Accel and an Infinitary run by one person put their crews in one group with
one memory ceiling. They are not split: two ceilings could together exceed the
computer's memory.

## Check

`pnpm exec tsc -p accel/tsconfig.json` type-checks this folder with
Infinitary's renderer settings.
