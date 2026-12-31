// Accel's first mate: a sphere of linked nodes with signals running through it,
// inside one beam ring. Infinitary's machine decides what happens and when;
// this file only draws it, so upstream merges stay clear of the look.

// The orbit rings behind the mascot on the home stage.
import "./beam-tracks.css";
import { cinchStill } from "../src/renderer/src/character/cinch";
import { receiveFrame, RECEIVE_MS, SENDOFF_MS, sendoffFrame } from "../src/renderer/src/character/crew/cues";
import { clamp01, easeInOut, easeOut, pulse, TAU } from "../src/renderer/src/character/face";
import {
  type drawFrame as UpstreamDrawFrame,
  FM_WINDING_RANK,
  type Sim,
} from "../src/renderer/src/character/firstmatePainter";
import { flickerEnvelope } from "../src/renderer/src/character/flicker";
import type { FidgetVariant, MachineSnapshot } from "../src/renderer/src/character/machine";
import { isMeteor, METEOR_SCHEDULE, meteorBody, stormLanding } from "../src/renderer/src/character/meteors";
import { noticeFrame } from "../src/renderer/src/character/notice";
import { prefersReducedMotion } from "../src/renderer/src/character/reducedMotion";
import { isReplyEmote, type ReplyEmote, replyFrame } from "../src/renderer/src/character/replies";
import { SN_SCHEDULE } from "../src/renderer/src/character/supernova";
import { isWarp, warpEnvelope } from "../src/renderer/src/character/warp";

export {
  createSim,
  fitBacking,
  FM_WINDING_RANK,
  type PointerGazeConfig,
  resolvePointerSetup,
  type Sim,
} from "../src/renderer/src/character/firstmatePainter";

/** The captain's settings. 1 is the look as designed; `bodyHeatAtWork` is the share of ember the wires take, 0 to 1. */
const MASCOT = { liveliness: 1, cursorFollow: 1, particles: 1, bodyHeatAtWork: 0.22 };

type Vec = readonly [x: number, y: number, z: number];
type Point = readonly [x: number, y: number];
type Rgb = readonly [r: number, g: number, b: number];

const { sin, cos, sqrt, abs, min, max, floor, exp, hypot, atan2, asin, PI } = Math;
const CAMERA = 3.7; // In sphere radii, looking from +z.
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const approach = (a: number, b: number, dt: number, hz: number) => mix(a, b, 1 - exp(-dt * hz));
const fract = (n: number) => n - floor(n);
const hash = (n: number) => fract(sin(n * 17.13 + 31.7) * 43758.5453);
const noise = (x: number) => {
  const i = floor(x);
  const f = x - i;
  return mix(hash(i), hash(i + 1), f * f * (3 - 2 * f));
};
const ease = (t: number) => easeInOut(clamp01(t));
const easeIn = (t: number) => clamp01(t) ** 3;
const backOut = (t: number) => {
  const u = clamp01(t) - 1;
  return 1 + 2.9 * u * u * u + 1.9 * u * u;
};
/** 0 before `a`, 1 between, 0 after `b`, with eased edges `f` long. */
const hold = (t: number, a: number, b: number, f: number) => ease((t - a) / f) * (1 - ease((t - b + f) / f));

// ---- color ----

function readRgb(value: string, fallback: Rgb): Rgb {
  const color = value.trim();
  if (/^#[\da-f]{3}$/i.test(color)) {
    const n = parseInt(color.slice(1), 16);
    return [(n >> 8) * 17, ((n >> 4) & 15) * 17, (n & 15) * 17];
  }
  if (/^#[\da-f]{6}$/i.test(color)) {
    const n = parseInt(color.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(color);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : fallback;
}

const blend = (a: Rgb, b: Rgb, k: number): Rgb => [mix(a[0], b[0], k), mix(a[1], b[1], k), mix(a[2], b[2], k)];
const color = (rgb: Rgb, a = 1) =>
  `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${clamp01(a).toFixed(3)})`;
const positive = (value: string) => max(0, Number.parseFloat(value) || 1);

function readColors(sim: Sim, canvas: HTMLCanvasElement, real: number): void {
  if (sim.lastRead && real - sim.lastRead <= 400) return;
  const css = getComputedStyle(canvas);
  const get = (key: string) => css.getPropertyValue(key).trim();
  sim.accRgb = [...readRgb(get("--wire-accent") || get("--accent"), [127, 220, 255])];
  sim.dimRgb = [...readRgb(get("--wire-dim") || get("--fg-3"), [46, 106, 140])];
  sim.hotRgb = [...readRgb(get("--wire-hot") || get("--hot"), [255, 162, 87])];
  sim.bgRgb = [...readRgb(get("--bg-0"), [5, 7, 13])];
  sim.boost = positive(get("--wire-boost"));
  sim.haloBoost = positive(get("--halo-boost"));
  sim.lastRead = real;
}

/** The two families the design system allows, ice cyan and ember, warmed by `heat` (the agent's turn) and `warm` (a blush). */
function inksOf(sim: Sim, heat: number, warm: number) {
  const [r, g, b] = sim.bgRgb;
  const light = r * 0.2126 + g * 0.7152 + b * 0.0722 > 128;
  const hot: Rgb = light ? blend(sim.hotRgb, [77, 38, 15], 0.45) : sim.hotRgb;
  const body = MASCOT.bodyHeatAtWork;
  const wire = blend(sim.accRgb, hot, heat * 0.9 * body);
  const reactor = blend(sim.accRgb, hot, max(heat * 0.96, warm * 0.8));
  const signal = blend(
    blend(sim.accRgb, hot, heat * 0.7),
    light ? blend([12, 39, 74], [74, 30, 8], heat) : blend([211, 252, 255], [255, 240, 214], heat),
    0.56,
  );
  const dim = blend(
    sim.dimRgb,
    light ? blend(hot, sim.bgRgb, 0.45) : [hot[0] * 0.5, hot[1] * 0.42, hot[2] * 0.36],
    heat * 0.8 * body,
  );
  return {
    hot,
    wire,
    reactor,
    signal,
    far: blend(dim, wire, light ? 0.55 : 0.32),
    core: blend(reactor, light ? [14, 31, 51] : [243, 255, 255], light ? 0.6 : 0.79),
    boost: sim.boost,
    halo: (light ? 0.56 : 1) * min(1.5, sim.haloBoost),
  };
}
type Inks = ReturnType<typeof inksOf>;

// ---- geometry ----

/** A yaw, pitch and roll as a row-major 3x3. */
type Mat = readonly number[];

function mat(yaw: number, pitch: number, roll: number): Mat {
  const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch), cr = cos(roll), sr = sin(roll);
  return [
    cr * cy - sr * sp * sy, -sr * cp, cr * sy + sr * sp * cy,
    sr * cy + cr * sp * sy, cr * cp, sr * sy - cr * sp * cy,
    -cp * sy, sp, cp * cy,
  ];
}

function mul(a: Mat, b: Mat): Mat {
  const at = (row: number, col: number) =>
    a[row * 3]! * b[col]! + a[row * 3 + 1]! * b[col + 3]! + a[row * 3 + 2]! * b[col + 6]!;
  return [at(0, 0), at(0, 1), at(0, 2), at(1, 0), at(1, 1), at(1, 2), at(2, 0), at(2, 1), at(2, 2)];
}

// The projected point is left in these, so a frame allocates almost nothing.
let R = 1;
let SX = 0;
let SY = 0;
let Z = 0;

function tf(m: Mat, x: number, y: number, z: number): void {
  const X = m[0]! * x + m[1]! * y + m[2]! * z;
  const Y = m[3]! * x + m[4]! * y + m[5]! * z;
  Z = m[6]! * x + m[7]! * y + m[8]! * z;
  const k = (R * CAMERA) / (CAMERA - Z);
  SX = X * k;
  SY = Y * k;
}

/** An arc of a circle in `m`'s xy plane, split between a far and a near path by depth. */
function arc3(m: Mat, r: number, from: number, to: number, steps: number, far: Path2D, near: Path2D): void {
  let px = 0, py = 0, pz = 0;
  let open: Path2D | null = null;
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    tf(m, r * cos(a), r * sin(a), 0);
    if (i) {
      const path = (pz + Z) / 2 < 0 ? far : near;
      // One polyline while it stays on one side: a subpath per step costs far more to stroke.
      if (path !== open) path.moveTo(px, py);
      open = path;
      path.lineTo(SX, SY);
    }
    px = SX;
    py = SY;
    pz = Z;
  }
}

function fib(i: number, n: number): Vec {
  const y = 1 - (2 * (i + 0.5)) / n;
  const r = sqrt(1 - y * y);
  const a = i * 2.399963;
  return [r * cos(a), y, r * sin(a)];
}

const NODE_COUNT = 76;
const NODES: readonly Vec[] = Array.from({ length: NODE_COUNT }, (_, i) => {
  const p = fib(i, NODE_COUNT);
  const jitter = 0.16;
  const x = p[0] + jitter * (hash(i + 3) - 0.5);
  const y = p[1] + jitter * (hash(i + 59) - 0.5);
  const z = p[2] + jitter * (hash(i + 97) - 0.5);
  const length = hypot(x, y, z);
  return [x / length, y / length, z / length];
});
const distance = (a: Vec, b: Vec) => hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const LINKS: readonly (readonly [number, number])[] = (() => {
  const seen = new Set<number>();
  const links: [number, number][] = [];
  for (const [i, node] of NODES.entries()) {
    const nearest = NODES.map((p, j) => [distance(p, node), j] as const).sort((a, b) => a[0] - b[0]);
    for (let k = 1; k <= (i % 3 === 0 ? 3 : 2); k++) {
      const j = nearest[k]![1];
      const key = min(i, j) * 1000 + max(i, j);
      if (!seen.has(key)) {
        seen.add(key);
        links.push([i, j]);
      }
    }
  }
  return links;
})();
const INNER = (() => {
  const t = (1 + sqrt(5)) / 2;
  const raw: Vec[] = [];
  for (const a of [-1, 1]) for (const b of [-t, t]) raw.push([0, a, b], [a, b, 0], [b, 0, a]);
  const points = raw.map<Vec>(([x, y, z]) => [x / hypot(x, y, z), y / hypot(x, y, z), z / hypot(x, y, z)]);
  const edges: [number, number][] = [];
  for (let i = 0; i < 12; i++)
    for (let j = i + 1; j < 12; j++) if (distance(points[i]!, points[j]!) < 1.1) edges.push([i, j]);
  return { points, edges };
})();
const MOTES = Array.from({ length: 40 }, (_, i) => ({
  lon: TAU * hash(i + 137),
  lat: asin(mix(-1, 1, hash(i + 197))),
  r: i % 4 === 0 ? mix(1.04, 1.5, sqrt(hash(i + 285))) : mix(0.5, 1.02, hash(i + 285)),
  speed: mix(0.07, 0.25, hash(i + 407)) * (i % 3 === 0 ? -1 : 1),
  size: mix(0.45, 1.25, hash(i + 530)),
  drift: mix(0.02, 0.07, hash(i + 1021)),
  seed: TAU * hash(i + 1093),
}));
/** The nodes the meteor storm lifts off, one for each of its sixteen points. */
const STORM_NODES = FM_WINDING_RANK.map((_, i) => floor((i * NODE_COUNT) / FM_WINDING_RANK.length));
const nodeX = new Float32Array(NODE_COUNT);
const nodeY = new Float32Array(NODE_COUNT);
const nodeZ = new Float32Array(NODE_COUNT);

// ---- drawing primitives ----

function stroke(ctx: CanvasRenderingContext2D, path: Path2D, tint: Rgb, alpha: number, width: number): void {
  if (alpha <= 0.004) return;
  ctx.strokeStyle = color(tint, alpha);
  ctx.lineWidth = width;
  ctx.stroke(path);
}

function fill(ctx: CanvasRenderingContext2D, path: Path2D, tint: Rgb, alpha: number): void {
  if (alpha <= 0.004) return;
  ctx.fillStyle = color(tint, alpha);
  ctx.fill(path);
}

function dot(path: Path2D, x: number, y: number, r: number): void {
  // At a pixel or so a square of the same area reads as a dot and costs far less to fill.
  if (r < 1.5) {
    path.rect(x - r * 0.89, y - r * 0.89, r * 1.78, r * 1.78);
    return;
  }
  path.moveTo(x + r, y);
  path.arc(x, y, r, 0, TAU);
}

function halo(ctx: CanvasRenderingContext2D, r: number, tint: Rgb, strength: number): void {
  if (strength <= 0.004) return;
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  gradient.addColorStop(0, color(tint, strength));
  gradient.addColorStop(0.38, color(tint, strength * 0.3));
  gradient.addColorStop(1, color(tint, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(-r, -r, r * 2, r * 2);
}

/** A bright head and a short tail flying `path`, a curve of 0..1 in body radii. */
function packet(F: Frame, path: (u: number) => Point, u: number, tail: number, alpha = 1): void {
  const { ctx, inks, s } = F;
  ctx.beginPath();
  for (let i = 0; i <= 8; i++) {
    const [x, y] = path(max(0, u - (tail * i) / 8));
    if (i) ctx.lineTo(x * R, y * R);
    else ctx.moveTo(x * R, y * R);
  }
  ctx.strokeStyle = color(inks.signal, 0.8 * alpha);
  ctx.lineWidth = 1.9 * s;
  ctx.stroke();
  const [x, y] = path(u);
  ctx.fillStyle = color(inks.core, alpha);
  ctx.fillRect(x * R - 2 * s, y * R - 2 * s, 4 * s, 4 * s);
}

const line = (a: Point, b: Point) => (u: number): Point => [mix(a[0], b[0], u), mix(a[1], b[1], u)];
/** A curve from `a` to `b` that bends through `c`. */
const bend = (a: Point, c: Point, b: Point) => (u: number): Point => {
  const v = 1 - u;
  return [v * v * a[0] + 2 * v * u * c[0] + u * u * b[0], v * v * a[1] + 2 * v * u * c[1] + u * u * b[1]];
};

// ---- the pose an animation moves ----

type Pose = {
  yaw: number; pitch: number; roll: number; tx: number; ty: number; scale: number;
  /** 1 turns the beam ring face on. */
  align: number;
  spread: number; wobble: number; speed: number; streak: number; glow: number; warm: number; dim: number;
  ringRoll: number; wave: number; waveK: number;
  gazeX: number; gazeY: number; gazeW: number;
  slow: number; fast: number;
};

const restPose = (): Pose => ({
  yaw: 0, pitch: 0, roll: 0, tx: 0, ty: 0, scale: 1, align: 0, spread: 0, wobble: 0, speed: 1, streak: 0,
  glow: 0, warm: 0, dim: 0, ringRoll: 0, wave: 0, waveK: 0, gazeX: 0, gazeY: 0, gazeW: 0, slow: 0, fast: 0,
});

// Short-lived marks an animation throws off: particle tracks and expanding rings.
type Fx =
  | { kind: "spray"; t0: number; life: number; n: number; reach: number; hot: number; alpha: number; seed: number }
  | { kind: "ping"; t0: number; life: number; r0: number; r1: number; alpha: number; x: number; y: number };

type Rig = {
  /** Stage seconds the mascot has lived; `fx` ages on it. */
  t: number;
  tau: number; ph: number; spin: number; signal: number; ring: [number, number, number];
  attn: number; energy: number; level: number; heat: number;
  gx: number; gy: number; gw: number;
  /** How far the idle float is in, 0..1. */
  lean: number;
  /** The animation playing, so its one-off marks fire once. */
  playing: string;
  progress: number;
  fired: number;
  fx: Fx[];
  seed: number;
  /** Seconds to the next collision of its own. */
  next: number;
  resting: boolean;
  /** What the canvas holds, so a still frame is not painted twice. */
  painted: string;
};

const createRig = (): Rig => ({
  t: 0, tau: 1.3, ph: 0, spin: 0.4, signal: 0, ring: [0.4, 2.1, 4.4], attn: 0, energy: 0.32, level: 0, heat: 0,
  gx: 0, gy: 0, gw: 0, lean: 0, playing: "", progress: 0, fired: 0, fx: [], seed: 1, next: 3.2,
  resting: false, painted: "",
});

const rigs = new WeakMap<Sim, Rig>();
function rigOf(sim: Sim): Rig {
  let rig = rigs.get(sim);
  if (!rig) {
    rig = createRig();
    rigs.set(sim, rig);
  }
  return rig;
}

/**
 * Hold the idle float still. Anything the mascot does still plays, and it
 * turns to the pointer while the pointer moves; otherwise `drawFrame` reports
 * that nothing moved and leaves the canvas as it is.
 */
export function setResting(sim: Sim, resting: boolean): void {
  rigOf(sim).resting = resting;
}

/** Runs `mark` once per playing animation, when `t` first passes `at`. `bit` names the mark. */
function once(rig: Rig, t: number, at: number, bit: number, mark: () => void): void {
  if (t <= at || rig.fired & bit) return;
  rig.fired |= bit;
  mark();
}

const spray = (rig: Rig, n: number, reach: number, life: number, hot: number, alpha = 1) =>
  rig.fx.push({ kind: "spray", t0: rig.t, life, n, reach, hot, alpha, seed: rig.seed++ * 13.7 });
const ping = (rig: Rig, r0: number, r1: number, life: number, alpha = 1, x = 0, y = 0) =>
  rig.fx.push({ kind: "ping", t0: rig.t, life, r0, r1, alpha, x, y });

// ---- the animations: each moves the shared pose and may draw marks of its own ----

type Animation = {
  pose: (P: Pose, t: number, rig: Rig) => void;
  art?: (F: Frame, t: number) => void;
};
type AnimationName = "greet" | "celebrate" | "ponder" | "confused" | ReplyEmote | "lap" | "spiral" | "quench";

// Tick's check, where replies.ts puts it, in units of the upstream body's
// radius. replies.ts keeps these private; tests/browser/accel-mascot.test.ts
// holds the two equal.
const TICK_RADIUS = 0.27; // Of the canvas size.
const TICK_ANCHOR: Point = [1.12, 0.74];
const TICK_SIZE = 0.44;
const TICK: readonly [Point, Point, Point] = (
  [
    [-0.5, -0.02],
    [-0.14, 0.36],
    [0.6, -0.52],
  ] as const
).map<Point>(([x, y]) => [TICK_ANCHOR[0] + x * TICK_SIZE, TICK_ANCHOR[1] + y * TICK_SIZE]) as [Point, Point, Point];

const ANIMATIONS: Record<AnimationName, Animation> = {
  // Injection: a bunch arrives from outside, is caught on the ring, and a wave runs once round.
  greet: {
    pose(P, t, rig) {
      const caught = hold(t, 0.34, 0.95, 0.14);
      P.spread += 0.9 * pulse(t, 0.34, 0.5);
      P.glow += 0.5 * pulse(t, 0.3, 0.45) + 0.2 * caught;
      P.roll += 0.2 * sin(TAU * 1.5 * clamp01((t - 0.36) / 0.5)) * hold(t, 0.36, 0.9, 0.12);
      P.scale *= 1 + 0.035 * pulse(t, 0.32, 0.4);
      P.speed += 1.1 * caught;
      P.wave = -2.4 + TAU * ease((t - 0.36) / 0.46);
      P.waveK = hold(t, 0.36, 0.84, 0.08);
      P.gazeX = mix(-0.7, 0, ease(t / 0.4));
      P.gazeY = mix(-0.55, 0, ease(t / 0.4));
      P.gazeW = 1 - ease((t - 0.4) / 0.2);
      once(rig, t, 0.34, 1, () => ping(rig, 0.9, 1.55, 0.7));
    },
    art(F, t) {
      if (t < 0.37) packet(F, bend([-2.25, -1.35], [-0.3, -1.75], [-0.72, -0.62]), ease(t / 0.36), 0.22);
    },
  },
  // Collision event: two bunches meet head on; tracks fly out.
  celebrate: {
    pose(P, t, rig) {
      const hit = 0.3;
      P.scale *= 1 - 0.05 * pulse(t, 0.08, 0.24) + 0.075 * pulse(t, hit, 0.3);
      P.glow += pulse(t, hit - 0.03, 0.42) + 0.25 * hold(t, hit, 0.9, 0.1);
      P.spread += pulse(t, hit, 0.6);
      P.speed += 2.2 * hold(t, hit, 0.92, 0.12);
      P.streak = 0.6 * hold(t, hit, 0.9, 0.1);
      P.roll += 0.12 * sin(TAU * 2 * t) * hold(t, hit, 0.95, 0.15);
      once(rig, t, hit, 1, () => {
        spray(rig, 18, 1.75, 1.5, 4);
        ping(rig, 0.2, 1.5, 0.9);
      });
      once(rig, t, hit + 0.1, 2, () => ping(rig, 0.2, 1.85, 1, 0.6));
      once(rig, t, hit + 0.28, 4, () => spray(rig, 9, 1.3, 1.1, 1));
    },
    art(F, t) {
      if (t >= 0.3) return;
      const u = easeIn(t / 0.3) ** 0.7;
      packet(F, bend([-2.2, 0.55], [-1.2, -0.5], [0, 0]), u, 0.25);
      packet(F, bend([2.2, -0.55], [1.2, 0.5], [0, 0]), u, 0.25);
    },
  },
  // Scan: tips back to think, slows, and sweeps while a probe circles wide.
  ponder: {
    pose(P, t) {
      const k = hold(t, 0, 1, 0.16);
      P.pitch += 0.34 * k;
      P.yaw -= 0.3 * k;
      P.roll -= 0.1 * k;
      P.speed -= 0.7 * k;
      P.align += 0.22 * k;
      P.slow = k;
      P.gazeX = -0.5;
      P.gazeY = -0.62;
      P.gazeW = k;
      P.glow += 0.1 * pulse(t, 0.3, 0.5);
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      const k = hold(t, 0.04, 0.98, 0.12);
      const mid = -2.45 + 0.75 * sin(TAU * (t * 1.25 - 0.25));
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.36, mid - 0.34, mid + 0.34);
      ctx.strokeStyle = color(inks.signal, 0.7 * k);
      ctx.lineWidth = 1.6 * s;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.43, mid - 0.16, mid + 0.16);
      ctx.strokeStyle = color(inks.signal, 0.4 * k);
      ctx.lineWidth = 0.9 * s;
      ctx.stroke();
      // Three dots count the thought.
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = color(inks.core, 0.95 * hold(t, 0.16 + i * 0.13, 0.94, 0.06));
        ctx.fillRect(R * (1.02 + i * 0.17) - 1.9 * s, R * (-1.26 - i * 0.05) - 1.9 * s, 3.8 * s, 3.8 * s);
      }
    },
  },
  // Beam loss: the ring falls out of step and stray tracks leak, then it locks again.
  confused: {
    pose(P, t, rig) {
      const k = hold(t, 0, 0.72, 0.12);
      P.wobble += k;
      P.roll += 0.15 * k * sin(t * 21);
      P.tx += 0.012 * k * sin(t * 33);
      P.speed += 0.9 * k * sin(t * 15);
      P.dim += 0.28 * k * (0.5 + 0.5 * sin(t * 47));
      P.align += 0.55 * pulse(t, 0.7, 0.26);
      P.glow += 0.45 * pulse(t, 0.7, 0.28);
      P.gazeX = 0.55 * sin(t * 13);
      P.gazeY = -0.3 + 0.2 * sin(t * 17);
      P.gazeW = k;
      once(rig, t, 0.1, 1, () => spray(rig, 5, 1.5, 1.5, 0, 0.55));
      once(rig, t, 0.36, 2, () => spray(rig, 4, 1.4, 1.3, 0, 0.55));
      once(rig, t, 0.72, 4, () => ping(rig, 1.5, 0.95, 0.5));
    },
  },
  // Reply "Got it": two real nods.
  nod: {
    pose(P, t) {
      const beat = pulse(t, 0.05, 0.3) + 0.6 * pulse(t, 0.36, 0.24);
      P.pitch -= 0.62 * beat;
      P.ty += 0.03 * beat;
      P.glow += 0.22 * beat;
      P.gazeX = 0;
      P.gazeY = 0.5 * beat;
      P.gazeW = hold(t, 0, 0.7, 0.08);
    },
  },
  // Reply "On it": winds up, then the ring snaps into the body's plane and the beam spins up.
  salute: {
    pose(P, t, rig) {
      const wind = pulse(t, 0, 0.26);
      const snap = backOut((t - 0.2) / 0.22) * (1 - ease((t - 0.74) / 0.24));
      P.scale *= 1 - 0.07 * wind + 0.05 * pulse(t, 0.2, 0.3);
      P.spread -= 0.5 * wind;
      P.align += 0.96 * snap;
      P.ringRoll += (PI / 2) * backOut((t - 0.2) / 0.24);
      P.speed += 2.4 * hold(t, 0.3, 1, 0.1);
      P.streak = 0.5 * hold(t, 0.3, 0.95, 0.1);
      P.glow += 0.6 * pulse(t, 0.2, 0.34);
      P.gazeX = 0;
      P.gazeY = 0;
      P.gazeW = hold(t, 0.1, 0.8, 0.1);
      once(rig, t, 0.26, 1, () => ping(rig, 0.95, 1.5, 0.55));
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      const k = pulse(t, 0.2, 0.3);
      if (k <= 0) return;
      ctx.strokeStyle = color(inks.signal, 0.75 * k);
      ctx.lineWidth = 1.4 * s;
      for (const a of [-0.5, PI - 0.5]) {
        ctx.beginPath();
        ctx.arc(0, 0, R * 1.3, a - 0.5 * k - 0.1, a + 0.1);
        ctx.stroke();
      }
    },
  },
  // Reply "All set": a bunch leaves the ring and draws a check beside the body.
  tick: {
    pose(P, t, rig) {
      const u = clamp01((t - 0.3) / 0.3);
      const [from, to, k] = u < 0.4 ? [TICK[0], TICK[1], u / 0.4] : [TICK[1], TICK[2], (u - 0.4) / 0.6];
      const [x, y] = t < 0.3 ? TICK[0] : line(from, to)(k);
      P.gazeX = x * 0.5;
      P.gazeY = y * 0.6;
      P.gazeW = hold(t, 0.04, 0.9, 0.1);
      P.glow += 0.5 * pulse(t, 0.56, 0.3);
      once(rig, t, 0.6, 1, () => rig.fx.push({ kind: "ping", t0: rig.t, life: 0.5, r0: 0.05, r1: 0.4, alpha: 1, x: TICK[2][0] * F_TICK, y: TICK[2][1] * F_TICK }));
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      ctx.save();
      // The check sits on the canvas's own center and size, not on the body's.
      ctx.translate(-F.x, -F.y);
      ctx.translate(F.size / 2, F.size / 2);
      const body = R;
      R = F.size * TICK_RADIUS;
      if (t < 0.3) {
        packet(F, bend([0.55, 0.3], [0.5, 0.75], TICK[0]), ease(t / 0.3), 0.3);
      } else {
        const u = clamp01((t - 0.3) / 0.3);
        const fade = 1 - ease((t - 0.84) / 0.16);
        ctx.beginPath();
        ctx.moveTo(TICK[0][0] * R, TICK[0][1] * R);
        let [hx, hy] = line(TICK[0], TICK[1])(min(1, u / 0.4));
        ctx.lineTo(hx * R, hy * R);
        if (u > 0.4) {
          [hx, hy] = line(TICK[1], TICK[2])((u - 0.4) / 0.6);
          ctx.lineTo(hx * R, hy * R);
        }
        ctx.strokeStyle = color(inks.reactor, 0.22 * fade);
        ctx.lineWidth = 5 * s;
        ctx.stroke();
        ctx.strokeStyle = color(inks.core, 0.95 * fade);
        ctx.lineWidth = 2 * s;
        ctx.stroke();
        if (u < 1) {
          ctx.fillStyle = color(inks.core);
          ctx.fillRect(hx * R - 2.2 * s, hy * R - 2.2 * s, 4.4 * s, 4.4 * s);
        }
      }
      R = body;
      ctx.restore();
    },
  },
  // Reply "Noted": a loose particle is caught and stored in the core, and a ring closes behind it.
  tuck: {
    pose(P, t) {
      const fly = ease((t - 0.2) / 0.34);
      P.gazeX = mix(0.25, 0, fly);
      P.gazeY = mix(-0.8, 0, fly);
      P.gazeW = hold(t, 0.03, 0.72, 0.1);
      P.glow += 0.6 * pulse(t, 0.5, 0.36);
      P.scale *= 1 + 0.04 * pulse(t, 0.5, 0.22) - 0.02 * pulse(t, 0.6, 0.4);
      P.align += 0.3 * pulse(t, 0.5, 0.5);
      P.speed -= 0.5 * hold(t, 0.5, 1, 0.15);
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      if (t < 0.2) {
        ctx.fillStyle = color(inks.core, ease(t / 0.1));
        ctx.fillRect(0.42 * R - 2 * s, -1.62 * R - 2 * s + 3 * s * sin(t * 40), 4 * s, 4 * s);
      } else if (t < 0.56) {
        packet(F, bend([0.42, -1.62], [0.95, -0.5], [0, 0]), ease((t - 0.2) / 0.34), 0.3);
      }
      const c = clamp01((t - 0.5) / 0.3);
      if (c > 0 && c < 1) {
        const r = R * mix(1.5, 0.3, ease(c));
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.96, -0.22, 0, TAU);
        ctx.strokeStyle = color(inks.signal, 0.7 * sin(PI * c));
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();
      }
    },
  },
  // Reply "Any time": shy, warm, a small sway, and two blush marks.
  aww: {
    pose(P, t) {
      const k = hold(t, 0, 1, 0.18);
      P.scale *= 1 - 0.06 * k;
      P.roll += 0.11 * k * sin(TAU * 2 * t);
      P.pitch -= 0.16 * k;
      P.ty += 0.012 * k;
      P.warm = 0.85 * k;
      P.glow += 0.3 * k;
      P.align += 0.3 * k;
      P.speed -= 0.45 * k;
      P.gazeX = -0.5 * k;
      P.gazeY = 0.55 * k;
      P.gazeW = k;
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      ctx.strokeStyle = color(inks.hot, 0.8 * hold(t, 0.14, 0.96, 0.14));
      ctx.lineWidth = 1.5 * s;
      for (const side of [-1, 1])
        for (let i = 0; i < 3; i++) {
          const x = side * R * (0.62 + i * 0.1);
          ctx.beginPath();
          ctx.moveTo(x - 0.03 * R, 0.57 * R);
          ctx.lineTo(x + 0.03 * R, 0.43 * R);
          ctx.stroke();
        }
    },
  },
  // Fidget: one lap at full energy, light flying off the bends.
  lap: {
    pose(P, t) {
      const k = hold(t, 0.05, 0.9, 0.22);
      P.speed += 6.5 * k;
      P.streak = k;
      P.spread += 0.55 * k;
      P.glow += 0.35 * k;
      P.fast = k;
      P.roll += 0.1 * k * sin(TAU * t * 2);
      P.scale *= 1 + 0.02 * k;
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      const k = hold(t, 0.12, 0.9, 0.16);
      if (k <= 0) return;
      ctx.strokeStyle = color(inks.signal, 0.6 * k);
      ctx.lineWidth = 1.1 * s;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const u = fract(t * 5.5 + i / 6);
        const a = -0.42 + (i * TAU) / 6 + t * 2;
        const r = R * (1.18 + 0.5 * u);
        const length = R * 0.2 * (1 - u);
        const x = r * cos(a), y = r * sin(a) * 0.62;
        ctx.moveTo(x, y);
        ctx.lineTo(x - length * sin(a), y + length * cos(a) * 0.62);
      }
      ctx.stroke();
    },
  },
  // Fidget: tracks curl out and close, as charged particles do in a bubble chamber.
  spiral: {
    pose(P, t) {
      const k = hold(t, 0, 1, 0.2);
      P.yaw += 0.35 * sin(TAU * t) * k;
      P.pitch += 0.1 * k;
      P.speed -= 0.4 * k;
      P.glow += 0.25 * pulse(t, 0.05, 0.5);
      P.gazeX = 0.7 * sin(TAU * t);
      P.gazeY = -0.4 * cos(TAU * t);
      P.gazeW = k;
    },
    art(F, t) {
      const { ctx, inks, s } = F;
      for (let q = 0; q < 5; q++) {
        const start = 0.03 + q * 0.1;
        const u = clamp01((t - start) / 0.46);
        const fade = 1 - ease((t - start - 0.42) / 0.3);
        if (u <= 0 || fade <= 0) continue;
        const turn = q % 2 ? -1 : 1;
        const upto = floor(150 * easeOut(u));
        const step = 0.024;
        const growth = mix(0.0255, 0.0285, hash(q * 1.3 + 4));
        let a = TAU * (0.06 + q * 0.2 + 0.1 * hash(q * 4.7 + 2));
        let x = 0.22 * cos(a), y = 0.22 * sin(a);
        ctx.beginPath();
        ctx.moveTo(x * R, y * R);
        for (let i = 1; i <= upto; i++) {
          a += turn * min(16, 0.4 * exp(growth * i)) * step;
          x += step * cos(a);
          y += step * sin(a);
          ctx.lineTo(x * R, y * R);
        }
        ctx.strokeStyle = color(q === 2 ? inks.hot : inks.signal, 0.8 * fade);
        ctx.lineWidth = 1.15 * s;
        ctx.stroke();
        if (u < 1) {
          ctx.fillStyle = color(inks.core, fade);
          ctx.fillRect(x * R - 1.6 * s, y * R - 1.6 * s, 3.2 * s, 3.2 * s);
        }
      }
    },
  },
  // Fidget: a magnet quench. Everything cools and stops, then the beam is brought back.
  quench: {
    pose(P, t, rig) {
      const cold = hold(t, 0.06, 0.66, 0.2);
      P.dim += 0.62 * cold;
      P.speed -= 1.1 * cold;
      P.slow = cold;
      P.scale *= 1 - 0.045 * cold;
      P.pitch -= 0.22 * cold;
      P.align += 0.25 * cold;
      P.glow += 0.8 * pulse(t, 0.64, 0.3);
      P.speed += 1.6 * pulse(t, 0.66, 0.32);
      P.spread += 0.5 * pulse(t, 0.66, 0.3);
      P.gazeX = 0;
      P.gazeY = 0.5 * cold;
      P.gazeW = cold;
      once(rig, t, 0.68, 1, () => ping(rig, 0.3, 1.5, 0.7));
    },
  },
};

/** What each of the machine's idle fidgets plays, stretched to that fidget's own length. */
const FIDGETS: Record<FidgetVariant, AnimationName> = {
  roll: "lap",
  orbit: "lap",
  saturn: "lap",
  tunnel: "lap",
  sphere: "lap",
  corkscrew: "lap",
  orion: "spiral",
  dipper: "spiral",
  galaxy: "spiral",
  shower: "spiral",
  storm: "spiral",
  fireball: "spiral",
  yawn: "quench",
  algol: "quench",
  blackhole: "quench",
  supernova: "celebrate",
};

/** The animation the snapshot plays and how far along it is, or null in a base state. */
function animationOf({ state, variant, emoteT }: MachineSnapshot): { name: AnimationName; t: number } | null {
  if (state === "idle" || state === "listening" || state === "working") return null;
  if (state !== "fidget") return { name: state, t: emoteT };
  const fv = variant ?? "roll";
  // The crew is thrown by the supernova's blast, so the collision lands with it.
  const t = fv !== "supernova" ? emoteT
    : emoteT < SN_SCHEDULE.bounceAt ? (0.3 * emoteT) / SN_SCHEDULE.bounceAt
    : 0.3 + (0.7 * (emoteT - SN_SCHEDULE.bounceAt)) / (1 - SN_SCHEDULE.bounceAt);
  return { name: FIDGETS[fv], t };
}

// ---- the body ----

type Frame = {
  ctx: CanvasRenderingContext2D;
  inks: Inks;
  P: Pose;
  rig: Rig;
  size: number;
  /** Line weight for this size. */
  s: number;
  /** Where the body's center sits on the canvas. */
  x: number;
  y: number;
  lift: number;
  light: number;
  /** The shell's brightness; the meteor storm puts it out. */
  shine: number;
  /** The core's, which stays lit through the storm. */
  coreShine: number;
  breathe: number;
  /** The beam ring's and nodes' own turn. */
  B: Mat;
  /** The aperture turns furthest toward the gaze. */
  E: Mat;
};

/** The reactor core: a six-sided aperture that turns to where the mascot looks. */
function nucleus(F: Frame, size: number, crystal: number): void {
  const { ctx, inks, s, E, lift, coreShine, rig } = F;
  const k = size * (1 + 0.06 * F.breathe + 0.1 * lift + 0.16 * rig.level + 0.3 * crystal);
  halo(ctx, R * 2.3 * size * (1 + 0.25 * lift), inks.reactor, (0.34 + 0.2 * lift + 0.12 * rig.level) * inks.halo * F.light);
  const ringA = new Path2D(), ringB = new Path2D(), hex = new Path2D();
  const spinA = rig.ph * 0.21, spinB = -rig.ph * 0.33;
  for (let i = 0; i < 6; i++) {
    const a = spinA + (i * TAU) / 6, b = a + TAU / 6;
    tf(E, 0.42 * k * cos(a), 0.42 * k * sin(a), 0.8 * size);
    const x = SX, y = SY;
    tf(E, 0.42 * k * cos(b), 0.42 * k * sin(b), 0.8 * size);
    ringA.moveTo(x, y);
    ringA.lineTo(SX, SY);
    // Collector blades: every other side of a wider, deeper hexagon, turning the other way.
    if (i % 2 === 0) {
      const c = spinB + (i * TAU) / 6, d = c + TAU / 6;
      tf(E, 0.66 * k * cos(c), 0.66 * k * sin(c), 0.52 * size);
      const u = SX, v = SY;
      tf(E, 0.66 * k * cos(d), 0.66 * k * sin(d), 0.52 * size);
      ringB.moveTo(u, v);
      ringB.lineTo(SX, SY);
      tf(E, 0.42 * k * cos(a), 0.42 * k * sin(a), 0.8 * size);
      ringB.moveTo(u, v);
      ringB.lineTo(SX, SY);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = spinA + ((i + 0.5) * TAU) / 6;
    tf(E, 0.19 * k * cos(a), 0.19 * k * sin(a), 0.92 * size);
    if (i) hex.lineTo(SX, SY);
    else hex.moveTo(SX, SY);
  }
  hex.closePath();
  stroke(ctx, ringB, inks.reactor, 0.5 * coreShine, 0.9 * s);
  stroke(ctx, ringA, inks.reactor, 0.2 * F.light, 4.2 * s);
  stroke(ctx, ringA, inks.core, 0.92 * coreShine, 1.2 * s);
  fill(ctx, hex, inks.core, 0.97 * coreShine);
}

/** The particle field: motes on slow orbits, brighter on the side the mascot looks toward. */
function motes(F: Frame): void {
  const { ctx, inks, rig, P, s } = F;
  const m = mul(F.B, mat(rig.spin * 0.5, -0.3, 0));
  const far = new Path2D(), near = new Path2D(), lit = new Path2D();
  const count = min(MOTES.length, Math.round(MOTES.length * MASCOT.particles));
  for (let i = 0; i < count; i++) {
    const q = MOTES[i]!;
    const r = max(1.02, q.r) * (1 + q.drift * sin(rig.ph * 0.9 + q.seed)) * (1 + 0.1 * P.spread);
    const lon = q.lon + rig.ph * q.speed;
    const flat = cos(q.lat);
    tf(m, r * flat * cos(lon), r * sin(q.lat), r * flat * sin(lon));
    const w = q.size * (0.83 + 0.2 * Z) * min(1, R / 64) * s;
    dot(Z < 0 ? far : near, SX, SY, w);
    if (rig.gw > 0.02) {
      const dx = SX / R - rig.gx * 1.15, dy = SY / R - rig.gy * 1.15;
      const d = 1 - (dx * dx + dy * dy) / 0.5;
      if (d > 0) dot(lit, SX, SY, w + 0.85 * s * sqrt(d * rig.gw));
    }
  }
  fill(ctx, far, inks.far, 0.34 * F.shine);
  fill(ctx, near, inks.signal, 0.6 * F.shine);
  fill(ctx, lit, inks.signal, 0.85 * F.shine);
}

type Bunches = { head: Path2D; headFar: Path2D; tail: Path2D; tail2: Path2D; tailFar: Path2D };

/** A bunch of particles on the beam ring: a bright head and a fading tail behind it. */
function bunch(F: Frame, m: Mat, r: number, at: number, turn: number, tail: number, into: Bunches): void {
  let px = 0, py = 0;
  let open: Path2D | null = null;
  for (let i = 0; i <= 5; i++) {
    const a = at - turn * tail * (i / 5);
    tf(m, r * cos(a), r * sin(a), 0);
    if (i === 0) (Z < -0.05 ? into.headFar : into.head).rect(SX - 1.7 * F.s, SY - 1.7 * F.s, 3.4 * F.s, 3.4 * F.s);
    else {
      const path = Z < -0.05 ? into.tailFar : i < 3 ? into.tail : into.tail2;
      if (path !== open) path.moveTo(px, py);
      open = path;
      path.lineTo(SX, SY);
    }
    px = SX;
    py = SY;
  }
}

/** The sphere of nodes, its signals, the inner solid and the beam ring round them. */
function plexus(F: Frame, crystal: number): void {
  const { ctx, inks, s, shine, P, rig } = F;
  const m = mul(F.B, mat(rig.spin, 0.3 + 0.12 * sin(rig.tau * 0.23), 0));
  // Where the mascot looks, in the sphere's own space, so the facing nodes can answer.
  const gz = sqrt(max(0, 1 - min(1, rig.gx * rig.gx + rig.gy * rig.gy)));
  const lx = m[0]! * rig.gx + m[3]! * rig.gy + m[6]! * gz;
  const ly = m[1]! * rig.gx + m[4]! * rig.gy + m[7]! * gz;
  const lz = m[2]! * rig.gx + m[5]! * rig.gy + m[8]! * gz;
  const lit = new Path2D(), far = new Path2D(), near = new Path2D(), hub = new Path2D();
  const swell = 1 + 0.05 * P.spread;
  for (const [i, p] of NODES.entries()) {
    const facing = rig.gw * max(0, (p[0] * lx + p[1] * ly + p[2] * lz - 0.55) / 0.45);
    const wave = P.waveK > 0 ? P.waveK * max(0, cos(atan2(p[2], p[0]) - P.wave)) ** 8 : 0;
    const r = swell * (1 + 0.1 * facing + 0.07 * wave + 0.025 * sin(rig.ph * 1.3 + i));
    tf(m, p[0] * r, p[1] * r, p[2] * r);
    nodeX[i] = SX;
    nodeY[i] = SY;
    nodeZ[i] = Z;
    const big = i % 6 === 0;
    if (facing + wave > 0.15) dot(lit, SX, SY, (1.4 + 0.9 * min(1, facing + wave)) * s);
    else dot(Z < 0 ? far : near, SX, SY, (Z < 0 ? 0.85 : big ? 1.75 : 1.25) * s);
    if (big && Z > 0) {
      hub.moveTo(SX + 3.6 * s, SY);
      hub.arc(SX, SY, 3.6 * s, 0, TAU);
    }
  }
  const linksFar = new Path2D(), linksNear = new Path2D(), signals = new Path2D();
  for (const [a, b] of LINKS) {
    const path = nodeZ[a]! + nodeZ[b]! < 0 ? linksFar : linksNear;
    path.moveTo(nodeX[a]!, nodeY[a]!);
    path.lineTo(nodeX[b]!, nodeY[b]!);
  }
  // Signals: short bright runs along the links.
  const count = 7 + Math.round(9 * rig.energy);
  for (let q = 0; q < count; q++) {
    const clock = rig.signal * (0.55 + 0.5 * hash(q + 11)) + q * 0.37;
    const [a, b] = LINKS[floor(hash(q * 7.3 + floor(clock)) * LINKS.length)]!;
    if (nodeZ[a]! + nodeZ[b]! < -0.5) continue;
    const u = fract(clock), u0 = max(0, u - 0.34);
    const x = nodeX[a]!, y = nodeY[a]!, dx = nodeX[b]! - x, dy = nodeY[b]! - y;
    signals.moveTo(x + dx * u0, y + dy * u0);
    signals.lineTo(x + dx * u, y + dy * u);
  }
  // The beam ring: back half first, then the sphere, then the front half.
  const ringMat = mul(F.B, mat(
    0,
    (1.2 + 0.07 * sin(rig.tau * 0.31)) * (1 - 0.86 * P.align) * (1 + 0.1 * P.spread) + P.wobble * 0.3 * sin(rig.t * 8.3),
    -0.36 + 0.1 * sin(rig.tau * 0.17) + P.ringRoll + P.wobble * 0.25 * sin(rig.t * 6.1),
  ));
  const rr = 1.27 * (1 + 0.05 * P.spread);
  const ringFar = new Path2D(), ringNear = new Path2D(), rail = new Path2D(), waveRing = new Path2D();
  const bunches: Bunches = { head: new Path2D(), headFar: new Path2D(), tail: new Path2D(), tail2: new Path2D(), tailFar: new Path2D() };
  for (let k = 0; k < 36; k++) {
    const a = rig.tau * 0.04 + (k * TAU) / 36;
    arc3(ringMat, rr, a, a + 0.6 * (TAU / 36), 2, ringFar, ringNear);
  }
  arc3(ringMat, rr * 0.955, 0, TAU, 44, rail, rail);
  const tail = 0.26 + 0.3 * rig.energy + 0.3 * P.streak;
  bunch(F, ringMat, rr, rig.ring[0], 1, tail, bunches);
  bunch(F, ringMat, rr, rig.ring[0] + PI, 1, tail, bunches);
  bunch(F, ringMat, rr, -rig.ring[1], -1, tail, bunches);
  if (P.waveK > 0) arc3(ringMat, rr * 1.03, P.wave - 0.5, P.wave + 0.1, 8, waveRing, waveRing);
  // Round caps cost the most on the many thin lines, where nothing shows them.
  ctx.lineCap = "butt";
  stroke(ctx, rail, inks.far, 0.3 * shine, 0.7 * s);
  stroke(ctx, ringFar, inks.far, 0.6 * shine, 1.05 * s);
  stroke(ctx, bunches.tailFar, inks.far, 0.6 * shine, 1.5 * s);
  fill(ctx, bunches.headFar, inks.signal, 0.5 * shine);
  stroke(ctx, linksFar, inks.far, 0.42 * shine, 0.7 * s);
  ctx.lineCap = "round";
  fill(ctx, far, inks.far, 0.6 * shine);
  // The inner solid turns the other way; the crystal makes it grow and light up.
  const inner = mul(F.B, mat(-rig.spin * 1.4, 0.5, 0.3));
  const innerFar = new Path2D(), innerNear = new Path2D();
  const size = 0.44 + 0.2 * crystal;
  for (const [a, b] of INNER.edges) {
    const p = INNER.points[a]!, q = INNER.points[b]!;
    tf(inner, p[0] * size, p[1] * size, p[2] * size);
    const x = SX, y = SY, z = Z;
    tf(inner, q[0] * size, q[1] * size, q[2] * size);
    const path = (z + Z) / 2 < 0 ? innerFar : innerNear;
    path.moveTo(x, y);
    path.lineTo(SX, SY);
  }
  stroke(ctx, innerFar, inks.far, (0.42 + 0.3 * crystal) * shine, 0.7 * s);
  motes(F);
  nucleus(F, 0.2, crystal);
  stroke(ctx, innerNear, crystal > 0.5 ? inks.core : inks.wire, (0.55 + 0.4 * crystal) * shine, (0.85 + 0.6 * crystal) * s);
  ctx.lineCap = "butt";
  stroke(ctx, linksNear, inks.wire, 0.74 * shine, 0.95 * s);
  ctx.lineCap = "round";
  stroke(ctx, signals, inks.core, 0.95 * shine, 1.7 * s);
  fill(ctx, near, inks.signal, 0.9 * shine);
  stroke(ctx, hub, inks.wire, 0.55 * shine, 0.8 * s);
  fill(ctx, lit, inks.core, 0.95 * shine);
  stroke(ctx, ringNear, inks.wire, 0.9 * shine, 1.3 * s);
  stroke(ctx, waveRing, inks.core, 0.9 * P.waveK, 2.4 * s);
  stroke(ctx, bunches.tail2, inks.signal, 0.38 * shine, 1.6 * s);
  stroke(ctx, bunches.tail, inks.signal, 0.8 * shine, 1.9 * s);
  fill(ctx, bunches.head, inks.core, shine);
}

/** Listening: a ring of short bars that rise with the voice, mirrored left and right as a voice meter reads. */
function voiceRing(F: Frame): void {
  const { ctx, inks, s, rig } = F;
  const k = rig.attn;
  if (k < 0.02) return;
  const quiet = new Path2D(), loud = new Path2D();
  const n = 72, r = (R * 1.36) / BODY_SCALE;
  for (let i = 0; i < n; i++) {
    const a = (i * TAU) / n - PI / 2;
    const j = i < n / 2 ? i : n - i;
    const e = rig.level * (0.25 + 0.75 * noise(j * 0.47 + rig.t * 6.5)) * (0.55 + 0.45 * noise(j * 0.13 - rig.t * 2.1));
    const h = R * (0.012 + 0.17 * e);
    const path = e > 0.3 ? loud : quiet;
    path.moveTo((r - h * 0.35) * cos(a), (r - h * 0.35) * sin(a));
    path.lineTo((r + h) * cos(a), (r + h) * sin(a));
  }
  stroke(ctx, quiet, inks.wire, 0.55 * k * F.light, 1.2 * s);
  stroke(ctx, loud, inks.signal, 0.9 * k * F.light, 1.4 * s);
}

function paintFx(F: Frame): void {
  const { ctx, inks, s, rig } = F;
  for (const fx of rig.fx) {
    const age = (rig.t - fx.t0) / fx.life;
    if (fx.kind === "ping") {
      const r = R * mix(fx.r0, fx.r1, easeOut(age));
      ctx.beginPath();
      ctx.ellipse(fx.x * R, fx.y * R, r, r * 0.96, -0.22, 0, TAU);
      ctx.strokeStyle = color(inks.signal, 0.5 * (1 - age) ** 1.5 * fx.alpha);
      ctx.lineWidth = (1.7 - 0.9 * age) * s;
      ctx.stroke();
      continue;
    }
    // Particle tracks curving away from the center, as an event display draws them.
    const cool = new Path2D(), hot = new Path2D(), tips = new Path2D();
    const head = easeOut(age * 1.5), fade = (1 - age) * (1 - age), reach = fx.reach * R;
    for (let k = 0; k < fx.n; k++) {
      const th = TAU * hash(fx.seed + k * 3.1);
      const length = reach * (0.45 + 0.55 * hash(fx.seed + k * 5.7));
      const curve =
        ((hash(fx.seed + k * 9.3) < 0.5 ? -1 : 1) * mix(0.25, 1.7, hash(fx.seed + k * 1.9) ** 2)) / max(1, reach);
      const h = head * length;
      const t0 = max(0, h - length * (0.55 + 0.45 * (1 - age)));
      const path = k < fx.hot ? hot : cool;
      for (let i = 0; i <= 7; i++) {
        const a = th + curve * mix(t0, h, i / 7);
        const x = (sin(a) - sin(th)) / curve, y = -(cos(a) - cos(th)) / curve;
        if (i) path.lineTo(x, y);
        else path.moveTo(x, y);
        if (i === 7 && age < 0.6) dot(tips, x, y, 1.3 * s);
      }
    }
    stroke(ctx, cool, inks.signal, 0.85 * fade * fx.alpha, 1.25 * s);
    stroke(ctx, hot, inks.hot, 0.95 * fade * fx.alpha, 1.5 * s);
    fill(ctx, tips, inks.core, fade * fx.alpha);
  }
}

const BODY_SCALE = 0.86; // Leaves room for the beam ring and the voice bars inside the canvas.
const F_TICK = TICK_RADIUS / (0.267 * BODY_SCALE); // Tick's radius in body radii.

/**
 * Draw one frame, and say whether anything moved. False does not mean the canvas
 * was left alone: under reduced motion it is repainted on every call, with
 * whatever the state now is. Only a resting mascot's still frame is painted once.
 */
export const drawFrame: (...args: Parameters<typeof UpstreamDrawFrame>) => boolean = (
  sim, canvas, now, real, snap, level, _kick, pointerSetup,
) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const reduced = prefersReducedMotion();
  const dt = max(0, min((now - sim.last) / 1000, 0.05));
  const eyeDt = max(0, min((real - sim.lastReal) / 1000, 0.05));
  sim.last = now;
  sim.lastReal = real;
  const listen = snap.state === "listening";
  const work = snap.state === "working";
  // The reduced-motion frame comes from the inputs alone, whatever played before.
  const rig = reduced ? createRig() : rigOf(sim);
  const anim = reduced ? null : animationOf(snap);
  const et = anim?.t ?? 0;
  const fv = snap.state === "fidget" && !reduced ? (snap.variant ?? "roll") : null;

  const notice = noticeFrame(reduced ? -1 : now - sim.noticeAt);
  const sentFor = reduced ? -1 : now - sim.sendoffAt;
  const send = sendoffFrame(sentFor, sim.sendoffStrength);
  const gotFor = reduced ? -1 : now - sim.receiveAt;
  const received = receiveFrame(gotFor).glow;
  const flicker = reduced ? 0 : sim.flickerBoost * flickerEnvelope(now - sim.flickerAt);
  const cinch = reduced ? cinchStill(snap.folding) : sim.cinch.frame(now);

  const heat = snap.busy ? 1 : 0;
  const crystal = work && snap.crystalActive ? 1 : 0;
  sim.heat = reduced ? heat : approach(sim.heat, heat, dt, 3);
  sim.crystal = reduced ? crystal : approach(sim.crystal, crystal, dt, 3);
  sim.cinchGate = reduced ? Number(work) : approach(sim.cinchGate, Number(work), dt, 4);
  const tighten = listen ? 0 : (cinch?.k ?? 0) * sim.cinchGate;
  const attn = listen ? 1 : 0;
  const energy = work ? 1 : listen ? 0.05 : 0.32;
  const voice = listen && !reduced ? level : 0;

  const acting =
    snap.state !== "idle" || snap.busy || rig.fx.length > 0 || notice.strength > 0 || flicker > 0 ||
    (cinch?.vis ?? 0) * sim.cinchGate > 0.001 ||
    (sentFor >= 0 && sentFor < SENDOFF_MS) || (gotFor >= 0 && gotFor < RECEIVE_MS);
  const live = !reduced && (!rig.resting || acting);
  rig.t += dt;
  rig.heat = sim.heat;
  rig.attn = reduced ? attn : approach(rig.attn, attn, dt, 5.5);
  rig.energy = reduced ? energy : approach(rig.energy, energy, dt, 2.4);
  rig.level = approach(rig.level, voice, dt, 16);
  rig.lean = approach(rig.lean, live ? 1 : 0, dt, 3);
  if (!live && rig.lean < 0.01) rig.lean = 0;

  // The pointer gaze, unless the animation keeps its own look.
  let tx = 0, ty = 0, tw = 0;
  if (!reduced) {
    sim.pointer.configure(pointerSetup.options);
    const pull = sim.pointer.update(eyeDt);
    const allowed =
      pointerSetup.priority === "always" ||
      (snap.state !== "ponder" && snap.state !== "confused" &&
        (!isReplyEmote(snap.state) || replyFrame(snap.state, snap.emoteT).pointer));
    const length = hypot(pull.x, pull.y);
    const reach = length > 0 ? min(1, length * 1.3) / length : 0;
    tx = pull.x * reach;
    ty = pull.y * reach;
    tw = pointerSetup.enabled && allowed ? pull.weight * min(1, MASCOT.cursorFollow) * clamp01(length * 9) : 0;
  }

  // The pose: the idle float first, then whatever plays.
  const P = restPose();
  P.align = 0.94 * rig.attn;
  const calm = (1 - rig.attn) * rig.lean * MASCOT.liveliness;
  P.pitch += -0.16 * (1 - rig.attn) + 0.17 * sin(rig.ph * 0.31) * calm;
  P.roll += -0.06 * (1 - rig.attn) + 0.13 * sin(rig.ph * 0.21 + 1) * calm;
  P.yaw += 0.2 * sin(rig.ph * 0.17 + 2) * calm;
  P.ty += 0.012 * sin(rig.ph * 0.55) * calm;

  const key = anim ? `${snap.state}:${snap.variant}` : "";
  if (key !== rig.playing || et < rig.progress - 0.01) rig.fired = 0;
  rig.playing = key;
  rig.progress = et;
  if (anim) ANIMATIONS[anim.name].pose(P, et, rig);

  // A send-off looks where the crewmate goes; a choreographed look wins over the pointer.
  if (send.look > 0) {
    P.gazeX = mix(P.gazeX, sim.sendoffDir.dx * 0.9, send.look);
    P.gazeY = mix(P.gazeY, sim.sendoffDir.dy * 0.9, send.look);
    P.gazeW = max(P.gazeW, send.look);
  }
  P.glow += 0.4 * send.glow + 0.6 * received + 0.45 * notice.strength;
  P.scale *= 1 + 0.043 * send.exhale + 0.03 * received;
  if (snap.clip === "intake" && !reduced) P.glow += 0.26 * pulse(snap.blendT, 0, 1);
  // The meteor, warp and supernova fidgets also move the crew, on these envelopes.
  const meteor = fv && isMeteor(fv) ? meteorBody(fv, et) : null;
  if (meteor) {
    P.yaw += 0.35 * meteor.follow;
    P.pitch += 0.21 * meteor.wish;
    P.dim += 0.15 * meteor.hush;
  }
  if (fv && isWarp(fv)) P.yaw += 0.24 * warpEnvelope(snap.emoteT);

  tx = mix(tx, P.gazeX, P.gazeW);
  ty = mix(ty, P.gazeY, P.gazeW);
  tw = mix(tw, 1, P.gazeW);
  rig.gx = approach(rig.gx, tx, dt, 7.5);
  rig.gy = approach(rig.gy, ty, dt, 7.5);
  rig.gw = approach(rig.gw, tw, dt, 5);

  // Clocks. Resting stops the float; listening holds the pose still.
  const run = live ? 1 : 0;
  const quiet = 1 - 0.92 * rig.attn;
  const lively = MASCOT.liveliness;
  const cool = (1 - 0.48 * tighten - 0.34 * sim.crystal) * (1 - 0.8 * P.slow);
  rig.ph += dt * (0.63 + 1.1 * rig.energy) * run;
  rig.tau += dt * (0.55 + 2.2 * rig.energy) * lively * quiet * cool * (1 + 1.5 * P.fast) * run;
  rig.spin += dt * (0.22 + 0.75 * rig.energy) * lively * quiet * cool * (1 + 2 * P.fast) * run;
  rig.signal += dt * (0.9 + 2.4 * rig.energy) * (0.3 + 0.7 * quiet) * (1 - 0.8 * P.slow) * run;
  const pace = (0.75 + 2.7 * rig.energy) * max(0, P.speed) * (0.25 + 0.75 * quiet) * cool * run;
  rig.ring[0] += dt * 0.95 * pace;
  rig.ring[1] += dt * 1.3 * pace;

  // A small collision of its own now and then, far more often at work.
  rig.next -= dt * run * (work ? 5.5 : 1) * lively * (listen || anim ? 0 : 1);
  if (rig.next <= 0) {
    rig.next = 7.5 * (0.75 + 0.5 * hash(rig.seed));
    spray(rig, work ? 6 : 4, work ? 1.25 : 1, 1.2, work ? 1 : 0, 0.8);
  }
  rig.fx = rig.fx.filter((fx) => rig.t - fx.t0 < fx.life);

  readColors(sim, canvas, real);
  const moved =
    !reduced &&
    (live || rig.lean > 0 || abs(rig.gx - tx) + abs(rig.gy - ty) + abs(rig.gw - tw) > 0.003 ||
      abs(sim.heat - heat) + abs(sim.crystal - crystal) + abs(rig.attn - attn) + abs(rig.energy - energy) + rig.level > 0.003);
  const painted = [canvas.width, canvas.height, sim.accRgb, sim.dimRgb, sim.hotRgb, sim.bgRgb, sim.boost, sim.haloBoost, snap.state, snap.busy, snap.folding].join();
  if (!moved && !reduced && rig.painted === painted) return false;
  rig.painted = painted;

  const inks = inksOf(sim, sim.heat * (1 - 0.5 * sim.crystal), P.warm);
  const breathe = 0.5 - 0.5 * cos(rig.ph * 1.5 + 0.83);
  const size = sim.size;
  R = size * 0.267 * BODY_SCALE * P.scale * (1 + 0.02 * breathe) * (1 - 0.12 * tighten);
  const s = max(0.5, min(1.25, size / 280));
  const light = 1 - P.dim;
  const lift = P.glow + 0.19 * (cinch?.lift ?? 0) * sim.cinchGate;
  const follow = min(1.5, MASCOT.cursorFollow);
  const x = size / 2 + P.tx * size;
  const y = size / 2 - size * 0.018 + P.ty * size;
  const shine = (0.92 + 0.1 * breathe + 0.5 * lift + 0.3 * flicker) * light * inks.boost;
  const F: Frame = {
    ctx, inks, P, rig, size, s, x, y, lift, light, breathe, shine, coreShine: shine,
    // The body leans a little toward where it looks; the aperture turns furthest.
    B: mat(P.yaw + 0.34 * follow * rig.gx * rig.gw, P.pitch - 0.3 * follow * rig.gy * rig.gw, P.roll),
    E: mat(P.yaw + 0.95 * rig.gx * rig.gw, P.pitch - 0.9 * rig.gy * rig.gw, P.roll),
  };
  // The storm lifts sixteen nodes off and lands them again, as its crew meteors do.
  const storm = fv === "storm";
  const { fadeAt, fadeFor, landAt, landSpread, landFor } = METEOR_SCHEDULE;
  if (storm) {
    F.shine *= max(1 - ease((et - fadeAt) / fadeFor), ease((et - landAt - landFor) / landSpread));
  }

  ctx.save();
  ctx.setTransform(canvas.width / size, 0, 0, canvas.height / size, 0, 0);
  ctx.clearRect(0, 0, size, size);
  ctx.translate(x, y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  halo(ctx, (R * 1.75) / BODY_SCALE, inks.wire, (0.17 + 0.035 * breathe + 0.22 * lift) * inks.halo * light);
  plexus(F, sim.crystal);
  for (const [i, node] of STORM_NODES.entries()) {
    sim.stormHome[2 * i] = nodeX[node]!;
    sim.stormHome[2 * i + 1] = nodeY[node]! + y - size / 2;
    if (!storm) continue;
    const { tl, dn } = stormLanding(FM_WINDING_RANK[i] ?? 0, et);
    const gone = dn < 1 ? ease((et - fadeAt) / fadeFor) : 0;
    const flash = dn >= 1 ? 1 - clamp01((et - tl - landFor) / 0.08) : 0;
    const w = (2.2 + 2 * flash) * s;
    ctx.fillStyle = color(inks.core, (0.6 + 0.4 * flash) * (1 - gone));
    ctx.fillRect(nodeX[node]! - w / 2, nodeY[node]! - w / 2, w, w);
  }
  voiceRing(F);
  paintFx(F);
  if (anim) ANIMATIONS[anim.name].art?.(F, et);
  // Cues laid over whatever plays: a new card, a crewmate sent out, a report home.
  if (notice.strength > 0) {
    ctx.beginPath();
    ctx.ellipse(0, 0, R * (0.92 + 0.5 * notice.spread), R * (0.92 + 0.5 * notice.spread) * 0.96, -0.22, 0, TAU);
    ctx.strokeStyle = color(inks.signal, 0.65 * notice.strength);
    ctx.lineWidth = (1 + 0.75 * notice.strength) * s;
    ctx.stroke();
  }
  if (sentFor >= 0 && sentFor < SENDOFF_MS) {
    const u = sentFor / SENDOFF_MS;
    const { dx, dy } = sim.sendoffDir;
    packet(F, line([dx * 0.5, dy * 0.5], [dx * 2.6, dy * 2.6]), easeIn(u) ** 0.6, 0.3, 1 - ease((u - 0.7) / 0.3));
  }
  if (gotFor >= 0 && gotFor < RECEIVE_MS) {
    packet(F, bend([2.3, -1.5], [1.4, 0.2], [0, 0]), easeOut(gotFor / RECEIVE_MS), 0.3);
  }
  if (!listen && cinch && cinch.vis * sim.cinchGate > 0.01) {
    ctx.strokeStyle = color(inks.reactor, 0.74 * cinch.vis * sim.cinchGate);
    ctx.lineWidth = 1.16 * s;
    ctx.beginPath();
    ctx.ellipse(0, 0, R * (1.5 - 0.3 * tighten), R * (1.5 - 0.3 * tighten) * 0.58, -0.36, 0.12, TAU - 0.13);
    ctx.stroke();
  }
  ctx.restore();
  return moved;
};
