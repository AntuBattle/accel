# Accel

Accel is Infinitary with its own mascot. Everything outside this folder is
Infinitary's tree, unchanged (pinned at upstream `903f1e0a`), and builds and
runs as Infinitary's Electron app does.

## What this folder changes

- `mascot-painter.ts` draws the first mate on the home stage: an etched sphere
  with a particle field. It keeps Infinitary's painter interface
  (`src/renderer/src/character/firstmatePainter.ts`), reusing its simulation
  and every state's envelopes, and replaces only `drawFrame`.
- `beam-tracks.css` draws the two faint orbit rings behind it.
- `electron.vite.config.ts` is Infinitary's `electron.vite.config.ts` with one
  renderer plugin added: when `Firstmate.tsx` imports `./firstmatePainter`, it
  gets `mascot-painter.ts` instead. The build fails if upstream's config no
  longer exports a renderer config.

## Run and build

Infinitary's scripts pass extra arguments to electron-vite, so the overlay is
one flag:

```sh
pnpm install
pnpm dev --config accel/electron.vite.config.ts
pnpm build --config accel/electron.vite.config.ts
```

Without the flag, the same commands build Infinitary's own mascot. Packaging
with upstream's `electron-builder*.yml` runs its own build, so pass the flag
to the build that produces `out/` first.

## Check

`pnpm exec tsc -p accel/tsconfig.json` type-checks this folder with
Infinitary's renderer settings. Only errors under `accel/` matter; upstream's
own sources are checked with `pnpm typecheck`.

Only the desktop app is changed. The iOS (`ios/`) and Android (`android/`)
apps still draw Infinitary's own character.
