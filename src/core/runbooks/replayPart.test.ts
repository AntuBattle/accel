import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cardDataNames } from "@shared/cardPictures";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { verifyCardImages } from "../pi/cardImages";
import { lintCrewmateCard } from "../pi/cardLint";

// The approved plan's replay part: a card names the part beside a JSON data
// file, the shape is checked at emit_card with a clear refusal, and the body
// stays a prose card because the reference sits inside its still's figure.
const BODY = (src: string) =>
  `<p>Eight hundred lifts ran in waves of twenty.</p><figure aria-label="Replay of the run, drawn as a still"><svg viewBox="0 0 750 40" width="100%" role="img" aria-label="800 lifts, most landed"><rect width="750" height="40" style="fill:var(--ok)"/></svg><script type="application/json" src="${src}"></script><script data-inf-part="replay"></script></figure>`;

function world() {
  const base = scratchDir("fm-replay-card-");
  const worktree = join(base, "worktree");
  mkdirSync(worktree, { recursive: true });
  return {
    base,
    worktree,
    root: { worktree, dir: join(base, "crewmates", "t1", "cards"), taskId: "t1" },
  };
}

it("a replay card naming a real lift run's file is kept and goes through the card checks", async () => {
  const { worktree, root } = world();
  copyFileSync(
    join(__dirname, "../../../tests/fixtures/replay/lift-run.json"),
    join(worktree, "lift-run.json"),
  );
  const { body } = await verifyCardImages(BODY("lift-run.json"), root);
  expect(cardDataNames(body)).toHaveLength(1);
  expect(lintCrewmateCard({ title: "Replay of the lift run", body, actions: [] })).toBeUndefined();
});

it("refuses a data file that is not replay data, naming what to fix", async () => {
  const { worktree, root } = world();
  writeFileSync(
    join(worktree, "run.json"),
    JSON.stringify({ version: 1, layout: "grid", items: [] }),
  );
  await expect(verifyCardImages(BODY("run.json"), root)).rejects.toThrow(
    /Card data refused: run\.json is not replay data the app draws: "items" must list at least one item/,
  );
});

it("refuses a replay reference that names no data file", async () => {
  const { root } = world();
  await expect(
    verifyCardImages('<figure><script data-inf-part="replay"></script></figure>', root),
  ).rejects.toThrow(
    /the replay part draws the file named by a <script type="application\/json" src/,
  );
});
