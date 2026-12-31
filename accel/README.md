# Accel

Accel is a desktop fork of [Infinitary](https://github.com/infinitary-labs/infinitary-apps)
with its own name, its own mascot and (in progress) selectable dictation
backends. Only the desktop app is changed: the iOS (`ios/`) and Android
(`android/`) apps are Infinitary's and are not built or shipped by Accel.

## What Accel changes

**Identity.** The operating system knows Accel by its own bundle id
(`io.github.antubattle.accel`), product name, data folders (`accel`,
`accel-dev`), installers, desktop entry and secret store entries, so Accel and
Infinitary install side by side and never read, move or stop each other's
work. Linux ships the AppImage only; the deb and rpm packages carry a root
updater and polkit policy under Infinitary's names.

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
its process name, which is still Infinitary. The catalog
(`src/shared/i18n/messages/`) is renamed in its JSON, except `phone.json`.
`node accel/rebrand.ts --check` exits 1 naming each file still to rename.

The identity (`src/shared/codeNames.ts`, `src/shared/userDataFolders.ts`,
`package.json`, `electron-builder*.yml`) is edited by hand and conflicts only
when upstream changes those lines.

## Check

`pnpm exec tsc -p accel/tsconfig.json` type-checks this folder with
Infinitary's renderer settings.
