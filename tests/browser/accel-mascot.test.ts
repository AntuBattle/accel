import { afterEach, describe, expect, test } from "vitest";
import {
  createSim,
  drawFrame,
  fitBacking,
  resolvePointerSetup,
  setResting,
} from "../../accel/mascot-painter";
import type {
  FidgetVariant,
  FirstmateEmote,
  MachineSnapshot,
} from "../../src/renderer/src/character/machine";
import { simulateReducedMotion } from "../../src/renderer/src/character/reducedMotion";
import { drawReplyGarnish } from "../../src/renderer/src/character/replies";
import { pickFrom as pick, seededRandom } from "../helpers/seededRandom";

/**
 * Accel's mascot, from the approved spec for it (INA-111): when nothing plays
 * the painter holds one still frame and reports that nothing moved, reduced
 * motion draws that frame, and the "All set" check stays where Infinitary's
 * replies put it. Drawn by the real painter on a real canvas at a stepped
 * clock, over seeded histories, so every run tries the same cases.
 */

const SIZE = 200;
const FRAME_MS = 1000 / 30;
const SEED = 122;
const CASES = 40;

type Random = () => number;

const EMOTES: readonly Exclude<FirstmateEmote, "fidget">[] = [
  "greet",
  "celebrate",
  "ponder",
  "confused",
  "nod",
  "salute",
  "tick",
  "tuck",
  "aww",
];
const FIDGETS: readonly FidgetVariant[] = [
  "roll",
  "yawn",
  "orbit",
  "orion",
  "dipper",
  "saturn",
  "galaxy",
  "algol",
  "tunnel",
  "sphere",
  "corkscrew",
  "supernova",
  "shower",
  "storm",
  "fireball",
  "blackhole",
];
const CUES = ["notice", "sendoff", "receive", "flicker"] as const;

type Base = {
  state: "idle" | "listening" | "working";
  busy: boolean;
  folding: boolean;
  crystalActive: boolean;
};

const base = (next: Random): Base => ({
  state: pick(next, ["idle", "listening", "working"] as const),
  busy: next() < 0.5,
  folding: next() < 0.3,
  crystalActive: next() < 0.3,
});

const snapshot = (b: Base, over: Partial<MachineSnapshot> = {}): MachineSnapshot => ({
  ...b,
  phase: 0,
  emoteT: 0,
  variant: null,
  clip: "none",
  blendT: 1,
  ...over,
});

const QUIET: Base = { state: "idle", busy: false, folding: false, crystalActive: false };

afterEach(() => {
  simulateReducedMotion(null);
  document.body.replaceChildren();
});

function mascot() {
  const canvas = document.createElement("canvas");
  canvas.style.width = canvas.style.height = `${SIZE}px`;
  document.body.append(canvas);
  const sim = createSim(SIZE, canvas, 0, 0);
  let now = 100_000;
  let folds = 0;
  let folding = false;
  sim.last = sim.lastReal = now;
  const draw = (snap: MachineSnapshot, level = 0) => {
    now += FRAME_MS;
    fitBacking(canvas, SIZE);
    if (snap.folding && !folding) folds++;
    folding = snap.folding;
    sim.cinch.update(now, folding, folds);
    return drawFrame(sim, canvas, now, now, snap, level, 0, resolvePointerSetup(true));
  };
  const cue = (name: (typeof CUES)[number]) => {
    if (name === "notice") sim.noticeAt = now;
    if (name === "receive") sim.receiveAt = now;
    if (name === "flicker") {
      sim.flickerAt = now;
      sim.flickerBoost = 1.4;
    }
    if (name === "sendoff") {
      sim.sendoffAt = now;
      sim.sendoffDir = { dx: 0.8, dy: -0.6 };
      sim.sendoffStrength = 1;
    }
  };
  return { sim, draw, cue, pixels: () => canvas.toDataURL() };
}
type Mascot = ReturnType<typeof mascot>;

/** A few seconds of anything the app can ask of it: states, animations, cues, the voice and the pointer. */
function history(m: Mascot, next: Random): string {
  const said: string[] = [];
  for (let step = 2 + Math.floor(next() * 4); step > 0; step--) {
    const b = base(next);
    const frames = 2 + Math.floor(next() * 20);
    const kind = pick(next, ["base", "emote", "fidget", "cue", "pointer"] as const);
    const emote = pick(next, EMOTES);
    const variant = pick(next, FIDGETS);
    const cue = pick(next, CUES);
    const start = next() * 0.6;
    if (kind === "cue") m.cue(cue);
    for (let i = 0; i < frames; i++) {
      if (kind === "pointer") m.sim.pointer.move(Math.sin(i + step), Math.cos(i * 2 + step) * 0.8);
      const t = start + (0.4 * i) / frames;
      m.draw(
        kind === "emote"
          ? snapshot(b, { state: emote, emoteT: t })
          : kind === "fidget"
            ? snapshot(b, { state: "fidget", variant, emoteT: t })
            : snapshot(b),
        next(),
      );
    }
    said.push(
      `${b.state}/${kind === "emote" ? emote : kind === "fidget" ? variant : kind === "cue" ? cue : kind}`,
    );
  }
  return said.join(" ");
}

describe("Accel mascot", () => {
  test("with reduced motion it draws one frame for a state, whatever played before, and reports nothing moved", () => {
    const next = seededRandom(SEED);
    const wrong: string[] = [];
    for (let n = 0; n < CASES; n++) {
      simulateReducedMotion(false);
      const used = mascot();
      const played = history(used, next);
      const b = base(next);
      simulateReducedMotion(true);
      const fresh = mascot();
      fresh.draw(snapshot(b));
      const expected = fresh.pixels();
      // Later frames, an animation asked for and a cue must all leave it as it is.
      const inputs = [
        snapshot(b),
        snapshot(b, { state: pick(next, EMOTES), emoteT: next() }),
        snapshot(b, { state: "fidget", variant: pick(next, FIDGETS), emoteT: next() }),
      ];
      for (const [i, snap] of inputs.entries()) {
        used.cue(pick(next, CUES));
        used.sim.pointer.move(next() - 0.5, next() - 0.5);
        const moved = used.draw(snap, next());
        // A state of its own for an animation is not the same state as `b`.
        if (moved) wrong.push(`case ${n} frame ${i}: moved after ${played}`);
        if ((i === 0 || b.state === "idle") && used.pixels() !== expected) {
          wrong.push(`case ${n} frame ${i}: another frame after ${played}`);
        }
      }
      document.body.replaceChildren();
    }
    expect(wrong).toEqual([]);
  });

  test("resting with nothing playing it settles to one still frame, and moves again when anything plays", () => {
    simulateReducedMotion(false);
    const next = seededRandom(SEED + 1);
    const wrong: string[] = [];
    for (let n = 0; n < CASES; n++) {
      const m = mascot();
      setResting(m.sim, true);
      const played = history(m, next);
      for (let i = 0; i < 8000 / FRAME_MS; i++) m.draw(snapshot(QUIET));
      const still = m.pixels();
      let moved = 0;
      for (let i = 0; i < 1000 / FRAME_MS; i++) moved += Number(m.draw(snapshot(QUIET)));
      if (moved) wrong.push(`case ${n}: moved ${moved} frames after ${played}`);
      if (m.pixels() !== still) wrong.push(`case ${n}: the still frame changed after ${played}`);

      const wake = pick(next, ["emote", "fidget", "cue", "pointer", "work"] as const);
      const cue = pick(next, CUES);
      const snap =
        wake === "emote"
          ? snapshot(QUIET, { state: pick(next, EMOTES), emoteT: 0.4 })
          : wake === "fidget"
            ? snapshot(QUIET, { state: "fidget", variant: pick(next, FIDGETS), emoteT: 0.4 })
            : wake === "work"
              ? snapshot({ ...QUIET, state: "working", busy: true })
              : snapshot(QUIET);
      if (wake === "cue") m.cue(cue);
      let woke = false;
      for (let i = 0; i < 8; i++) {
        if (wake === "pointer") m.sim.pointer.move(0.9, -0.5 - i / 100);
        woke = m.draw(snap) || woke;
      }
      if (!woke || m.pixels() === still)
        wrong.push(`case ${n}: ${wake} ${wake === "cue" ? cue : ""} did not move it`);
      document.body.replaceChildren();
    }
    expect(wrong).toEqual([]);
  });

  test("a mascot that rests from the start draws the reduced-motion frame", () => {
    simulateReducedMotion(true);
    const reduced = mascot();
    reduced.draw(snapshot(QUIET));
    simulateReducedMotion(false);
    const resting = mascot();
    setResting(resting.sim, true);
    resting.draw(snapshot(QUIET));
    expect(resting.pixels()).toBe(reduced.pixels());
  });

  test("the All set check is drawn where Infinitary's replies put it", () => {
    simulateReducedMotion(false);
    /** The corners and ends of every straight stroke, in canvas pixels. */
    const points = (canvas: HTMLCanvasElement, draw: () => void) => {
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      const seen: { x: number; y: number }[] = [];
      for (const name of ["moveTo", "lineTo"] as const) {
        const real = ctx[name].bind(ctx);
        ctx[name] = (x: number, y: number) => {
          const at = ctx.getTransform().transformPoint({ x, y });
          seen.push({ x: at.x, y: at.y });
          real(x, y);
        };
      }
      draw();
      return seen;
    };
    const theirs = document.createElement("canvas");
    theirs.width = theirs.height = SIZE;
    const expected = points(theirs, () =>
      drawReplyGarnish({
        ctx: theirs.getContext("2d") as CanvasRenderingContext2D,
        emote: "tick",
        et: 0.5,
        c: SIZE / 2,
        R: SIZE * 0.27, // The upstream body's radius.
        size: SIZE,
        col: [255, 255, 255],
        eyes: [],
        eyeR: 0,
        pose: (x, y) => [x, y],
      }),
    ).slice(0, 3);
    const m = mascot();
    m.draw(snapshot(QUIET));
    const canvas = document.body.querySelector("canvas") as HTMLCanvasElement;
    const drawn = points(canvas, () => m.draw(snapshot(QUIET, { state: "tick", emoteT: 0.75 })));
    const scale = canvas.width / SIZE;
    const nearest = expected.map((p) =>
      Math.min(...drawn.map((q) => Math.hypot(q.x / scale - p.x, q.y / scale - p.y))),
    );
    expect(expected).toHaveLength(3);
    expect(Math.max(...nearest)).toBeLessThan(0.5);
  });
});
