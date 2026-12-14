// The orbit rings behind the mascot on the home stage.
import "./beam-tracks.css";
import { algolDim } from "../src/renderer/src/character/algol";
import { bhEnvelope } from "../src/renderer/src/character/blackhole";
import { cinchStill } from "../src/renderer/src/character/cinch";
import { receiveFrame, sendoffFrame } from "../src/renderer/src/character/crew/cues";
import {
  clamp01,
  easeInOut,
  pulse,
  TAU,
} from "../src/renderer/src/character/face";
import {
  type drawFrame as UpstreamDrawFrame,
  FM_WINDING_RANK,
  type Sim,
} from "../src/renderer/src/character/firstmatePainter";
import { flickerEnvelope } from "../src/renderer/src/character/flicker";
import {
  isMeteor,
  METEOR_SCHEDULE,
  meteorBody,
  stormLanding,
} from "../src/renderer/src/character/meteors";
import { noticeFrame } from "../src/renderer/src/character/notice";
import { prefersReducedMotion } from "../src/renderer/src/character/reducedMotion";
import { isReplyEmote, replyFrame } from "../src/renderer/src/character/replies";
import { skyEnvelope } from "../src/renderer/src/character/sky";
import { supernovaBody } from "../src/renderer/src/character/supernova";
import { isWarp, warpEnvelope } from "../src/renderer/src/character/warp";

export {
  createSim,
  fitBacking,
  FM_WINDING_RANK,
  type PointerGazeConfig,
  resolvePointerSetup,
  type Sim,
} from "../src/renderer/src/character/firstmatePainter";

type Vec = readonly [x: number, y: number, z: number];
type Rgb = readonly [r: number, g: number, b: number];
const INKS = [0, 1, 2] as const;
type Ink = (typeof INKS)[number];
type Segment = { a: number; b: number; ink: Ink };
type Mesh = { points: Vec[]; lines: Segment[] };
type Curve = (t: number) => Vec;

const CAMERA = 3.7; // In sphere radii, looking from +z.
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const approach = (a: number, b: number, dt: number, hz: number) => mix(a, b, 1 - Math.exp(-dt * hz));
const fract = (n: number) => n - Math.floor(n);
const hash = (n: number) => fract(Math.sin(n * 17.13 + 31.7) * 43758.5453);

function xyz(yaw: number, pitch: number, roll: number): (v: Vec) => Vec {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  return ([x, y, z]) => {
    const tx = cy * x + sy * z;
    const tz = cy * z - sy * x;
    const ty = cp * y - sp * tz;
    return [cr * tx - sr * ty, sr * tx + cr * ty, sp * y + cp * tz];
  };
}

function sphere(lon: number, lat: number, r = 1): Vec {
  return [r * Math.cos(lat) * Math.cos(lon), r * Math.sin(lat), r * Math.cos(lat) * Math.sin(lon)];
}

function orbit(radius: number, yaw: number, pitch: number, roll: number, y = 0): Curve {
  const turn = xyz(yaw, pitch, roll);
  return (t) => turn([Math.cos(t) * radius, y + Math.sin(t) * radius, 0]);
}

function trace(mesh: Mesh, curve: Curve, from: number, to: number, steps: number, ink: Ink): void {
  let a = mesh.points.length;
  mesh.points.push(curve(from));
  for (let i = 1; i <= steps; i++) {
    const b = mesh.points.length;
    mesh.points.push(curve(mix(from, to, i / steps)));
    mesh.lines.push({ a, b, ink });
    a = b;
  }
}

function link(mesh: Mesh, start: Vec, end: Vec, ink: Ink): void {
  const a = mesh.points.length;
  mesh.points.push(start, end);
  mesh.lines.push({ a, b: a + 1, ink });
}

const { shell, reactor, lanes, anchors } = (() => {
  const shell: Mesh = { points: [], lines: [] };
  const reactor: Mesh = { points: [], lines: [] };
  const anchors: Vec[] = [];

  // Etched tracks: unequal runs and stepped turns rather than a uniform globe grid.
  for (const [row, lat] of [-1.06, -0.72, -0.38, -0.08, 0.19, 0.50, 0.86, 1.12].entries()) {
    const track: Curve = (t) => sphere(t, lat);
    for (let j = 0; j < 12; j++) {
      const start = (j + 0.44 * row) * TAU / 12;
      const end = start + mix(0.11, 0.47, hash(31 * row + j));
      const ink = j % 5 === row % 5 ? 1 : 0;
      trace(shell, track, start, end, 4, ink);
      if ((j + row) % 3 === 0) {
        const jog = lat + (j % 2 ? -0.085 : 0.085);
        const turn = end + 0.045;
        link(shell, track(end), sphere(turn, jog), ink);
        trace(shell, (t) => sphere(t, jog, 1.002), turn, turn + 0.11, 2, ink);
      }
    }
  }
  for (const [belt, lat] of [-0.64, 0.055, 0.60].entries()) {
    for (let j = 0; j < 32; j++) {
      const start = (j + belt * 0.55) * TAU / 32;
      if ((j + belt) % 7 < 2) continue;
      const end = start + (j % 3 === 0 ? 0.053 : 0.16);
      trace(shell, (t) => sphere(t, lat, 0.989), start, end, 3, 1);
      if (j % 3 === 0) link(shell, sphere(start, lat), sphere(start, lat + 0.055), 0);
    }
  }
  for (let i = 0; i < 11; i++) {
    const lon = (i + 0.12) * TAU / 11;
    const meridian: Curve = (lat) => sphere(lon + lat * 0.22, lat, 0.996);
    for (let j = 0; j < 9; j++) {
      const start = -1.24 + j * 0.29 + hash(i * 11 + j) * 0.10;
      trace(shell, meridian, start, start + (j % 3 ? 0.15 : 0.075), 3, 0);
    }
  }

  // Gimbal rails at different depths, with short parallel rails and radial contacts.
  const lanes = [orbit(1.012, 0.48, -0.48, -0.26), orbit(0.92, -0.76, 0.88, 0.35), orbit(0.64, 0.82, -0.72, 0.18)];
  for (const [i, lane] of lanes.entries()) {
    for (let j = 0; j < 14; j++) {
      const start = (j + i * 0.7) * TAU / 14;
      trace(shell, lane, start, start + (j % 4 ? 0.377 : 0.28), 5, 1);
      const [x, y, z] = lane(start);
      const shrink = j % 2 ? 0.94 : 0.907;
      link(shell, [x * shrink, y * shrink, z * shrink], [x, y, z], j % 3 === 0 ? 2 : 0);
      if ((j + i) % 4 < 2) {
        trace(shell, (t) => {
          const [x, y, z] = lane(t);
          return [x * 0.964, y * 0.964, z * 0.964];
        }, start + 0.045, start + 0.29, 5, 0);
      }
    }
  }
  for (let i = 0; i < 24; i++) {
    const lon = i * 2.399963;
    const lat = Math.asin(mix(-0.93, 0.93, i / 23));
    const r = 0.68 + 0.29 * hash(i + 65);
    const end = sphere(lon, lat, r);
    link(shell, sphere(lon - 0.045, lat + 0.025, r - 0.12), end, i % 5 === 0 ? 1 : 0);
  }
  for (let i = 0; i < 16; i++) {
    const r = (FM_WINDING_RANK[i] ?? 0) < 4 ? 0.42 : 0.98;
    anchors.push(sphere(i * 2.399963, Math.asin(mix(-0.91, 0.91, (i + 0.5) / 16)), r));
  }

  // Six-sided aperture, offset backplate, and three nested collector tracks.
  const angular = (r: number, z: number, t: number): Vec => [Math.cos(t) * r, Math.sin(t) * r, z];
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) * TAU / 6;
    const next = t + TAU / 6;
    link(reactor, angular(0.144, 0.17, t), angular(0.144, 0.17, next), 2);
    link(reactor, angular(0.144, 0.17, t), angular(0.218, -0.02, t + 0.26), 1);
    link(reactor, angular(0.218, -0.02, t + 0.26), angular(0.218, -0.02, next + 0.26), 1);
    link(reactor, angular(0.218, -0.02, t + 0.26), angular(0.29, -0.11, t + 0.39), 0);
    const collar = orbit(0.316, -0.18, 0.20, 0.15);
    trace(reactor, collar, t - 0.08, t + (i % 2 ? 0.61 : 0.84), 10, 1);
    trace(reactor, orbit(0.397, 0.30, 0.39, -0.2), t + 0.24, t + 0.84, 8, 0);
  }
  trace(reactor, orbit(0.45, 0.89, -0.49, 0.3), 0.23, TAU - 0.26, 54, 0);
  return { shell, reactor, lanes, anchors };
})();

const dust = [
  ...Array.from({ length: 94 }, (_, i) => ({
    lon: TAU * hash(i + 137),
    lat: Math.asin(mix(-1, 1, hash(i + 197))),
    r: i % 4 === 0 ? mix(1.01, 1.16, hash(i + 285)) : mix(0.51, 1, hash(i + 285)),
    speed: mix(0.07, 0.25, hash(i + 407)) * (i % 3 === 0 ? -1 : 1),
    size: mix(0.45, 1.30, hash(i + 530)),
    drift: 0,
    seed: 0,
    sense: mix(0.55, 1, hash(i + 611)),
  })),
  // A sparse, finer aura that loosely surrounds the orb at scattered depths and radii.
  ...Array.from({ length: 58 }, (_, i) => ({
    lon: TAU * hash(i + 733),
    lat: Math.asin(mix(-1, 1, hash(i + 797))),
    r: i % 3 === 0 ? mix(0.34, 0.95, hash(i + 853)) : mix(1.04, 1.52, Math.sqrt(hash(i + 853))),
    speed: mix(0.03, 0.14, hash(i + 911)) * (i % 2 ? -1 : 1),
    size: mix(0.32, 0.80, hash(i + 967)),
    drift: mix(0.025, 0.07, hash(i + 1021)),
    seed: TAU * hash(i + 1093),
    sense: mix(0.55, 1, hash(i + 1151)),
  })),
];

type Motion = {
  spin: number;
  rate: number;
  phase: number;
  glow: Float32Array;
};

const MOTE_REACH = 0.65;
const MOTE_ALPHA = [0.50, 0.80, 0.98] as const;
const motion = new WeakMap<Sim, Motion>();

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
const color = (rgb: Rgb, a = 1) => `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${clamp01(a)})`;
const positive = (value: string) => Math.max(0, Number.parseFloat(value) || 1);

function palette(sim: Sim, canvas: HTMLCanvasElement, real: number) {
  if (!sim.lastRead || real - sim.lastRead > 400) {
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
  const [r, g, b] = sim.bgRgb;
  const light = (r * 0.2126 + g * 0.7152 + b * 0.0722) > 128;
  const hot: Rgb = light ? blend(sim.hotRgb, [77, 38, 15], 0.45) : sim.hotRgb;
  const wire = blend(sim.accRgb, hot, sim.heat * (0.48 - 0.28 * sim.crystal));
  const reactor = blend(sim.accRgb, hot, sim.heat * (0.92 - 0.45 * sim.crystal));
  const signal = blend(sim.accRgb, light ? [12, 39, 74] : [211, 252, 255], 0.56);
  return {
    light, wire, reactor, signal,
    far: blend(sim.dimRgb, wire, light ? 0.55 : 0.32),
    core: blend(reactor, light ? [14, 31, 51] : [243, 255, 255], light ? 0.60 : 0.79),
  };
}

function project(p: Vec, radius: number, x = 0, y = 0): Vec {
  const scale = radius * CAMERA / (CAMERA - p[2]);
  return [x + p[0] * scale, y + p[1] * scale, p[2]];
}

const depth = (z: number) => z < -0.38 ? 0 : z < 0.10 ? 1 : z < 0.56 ? 2 : 3;
const INK_ALPHA = [0.29, 0.61, 0.87] as const;
const INK_WIDTH = [0.68, 0.95, 1.26] as const;
const inkPaths = () => [new Path2D(), new Path2D(), new Path2D()] as const;
const layer = (alpha: number) => ({ alpha, traces: inkPaths() });
const lineTo = (path: Path2D, a: Vec, b: Vec) => {
  path.moveTo(a[0], a[1]);
  path.lineTo(b[0], b[1]);
};

type Focus = { x: number; y: number; strength: number };
type Batches = ReturnType<typeof moteBatches>;

// The etched casing is rigid. Rasterize its two faces once; turn the bearings,
// dust and counter-beams independently at display cadence.
const housingPose = xyz(0.50, -0.38, 0);
const housings = new WeakMap<Sim, { key: string; faces: HTMLCanvasElement[] }>();
function housing(sim: Sim, inks: ReturnType<typeof palette>, backing: number, scale: number) {
  const radius = sim.size * 0.267;
  const side = Math.ceil(radius * 2.30 * backing);
  // The casing is cold metal. Heat belongs to the reactor and motes, not the cache key.
  const key = `${side}/${scale}/${sim.accRgb}/${sim.dimRgb}/${inks.light}`;
  const cached = housings.get(sim);
  if (cached?.key === key) return cached.faces;
  const layers = [layer(0.42), layer(0.59), layer(0.78), layer(1)];
  const projected = shell.points.map(p => project(housingPose(p), radius));
  for (const { a, b, ink } of shell.lines) {
    const from = projected[a]!, to = projected[b]!;
    lineTo(layers[depth((from[2] + to[2]) / 2)]!.traces[ink], from, to);
  }
  const far = blend(sim.dimRgb, sim.accRgb, inks.light ? 0.55 : 0.32);
  const faces = [false, true].map(near => {
    const face = document.createElement('canvas');
    face.width = face.height = side;
    const g = face.getContext('2d')!;
    g.setTransform(backing, 0, 0, backing, side/2, side/2);
    g.lineCap = 'round';
    for (const {alpha, traces} of near ? layers.slice(2) : layers.slice(0, 2)) {
      for (const ink of INKS) {
        g.lineWidth = INK_WIDTH[ink] * scale;
        g.strokeStyle = color(near ? sim.accRgb : far, INK_ALPHA[ink] * alpha);
        g.stroke(traces[ink]);
      }
    }
    return face;
  });
  housings.set(sim, { key, faces });
  return faces;
}

function moteBatches(
  turn: (p: Vec) => Vec, radius: number, focus: Focus, phase: number, glow: Float32Array, dt: number,
) {
  const glints = [new Path2D(), new Path2D()];
  const lit = [inkPaths(), inkPaths()] as const;
  // Nearby motes brighten a little as the gaze passes, then settle back at their own pace.
  const reach = radius * MOTE_REACH;
  const fall = 1 - Math.exp(-dt * 13);
  for (const [i, mote] of dust.entries()) {
    const swell = mote.drift ? 1 + mote.drift * Math.sin(phase * 0.9 + mote.seed) : 1;
    const p = project(turn(sphere(mote.lon + phase * mote.speed, mote.lat, mote.r * swell)), radius);
    const r = mote.size * (0.83 + 0.20 * p[2]) * Math.min(1, radius / 64);
    const band = depth(p[2]);
    const path = glints[band < 2 ? 0 : 1]!;
    path.moveTo(p[0] + r, p[1]);
    path.arc(p[0], p[1], r, 0, TAU);

    let target = 0;
    if (focus.strength > 0.002) {
      const dx = p[0] - focus.x;
      const dy = p[1] - focus.y;
      const near = 1 - (dx * dx + dy * dy) / (reach * reach);
      if (near > 0) target = focus.strength * near * mote.sense * mix(0.58, 1, clamp01((p[2] + 0.6) / 1.2));
    }
    const k = Math.max(target, mix(glow[i]!, target, fall));
    glow[i] = k;
    if (k < 0.04) continue;
    const bin = lit[band < 2 ? 0 : 1][k < 0.33 ? 0 : k < 0.66 ? 1 : 2];
    const head = r + Math.sqrt(k) * Math.min(2.65, radius / 32);
    bin.moveTo(p[0] + head, p[1]);
    bin.arc(p[0], p[1], head, 0, TAU);
  }
  return { glints, lit };
}

function halo(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, tint: Rgb, strength: number): void {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, color(tint, strength));
  gradient.addColorStop(0.38, color(tint, strength * 0.30));
  gradient.addColorStop(1, color(tint, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function ring(ctx: CanvasRenderingContext2D, r: number, squash: number, tilt: number, from = 0, to = TAU): void {
  ctx.beginPath();
  ctx.ellipse(0, 0, r, r * squash, tilt, from, to);
  ctx.stroke();
}

function paintDepth(
  ctx: CanvasRenderingContext2D, batch: Batches, face: HTMLCanvasElement, near: boolean,
  inks: ReturnType<typeof palette>, width: number, angle: number, boost: number,
): void {
  ctx.save();
  ctx.rotate(angle);
  ctx.globalAlpha = clamp01(boost);
  ctx.drawImage(face, -width / 2, -width / 2, width, width);
  ctx.restore();
  ctx.fillStyle = color(near ? inks.signal : inks.far, (near ? 0.59 : 0.29) * boost);
  ctx.fill(batch.glints[near ? 1 : 0]!);
}

function paintReactor(
  ctx: CanvasRenderingContext2D, inks: ReturnType<typeof palette>, radius: number, scale: number,
  phase: number, energy: number, shine: number, lightScale: number,
): void {
  const turn = xyz(0.22 + 0.28 * Math.sin(phase * 0.28), -0.27, phase * 0.21 + 0.12);
  const r = radius * (1 + 0.075 * energy);
  const projected = reactor.points.map((p) => project(turn(p), r));
  const traces = inkPaths();
  for (const { a, b, ink } of reactor.lines) lineTo(traces[ink], projected[a]!, projected[b]!);
  halo(ctx, 0, 0, radius * 0.74, inks.reactor, (0.40 + 0.16 * energy) * lightScale);
  for (const [i, path] of traces.entries()) {
    ctx.strokeStyle = color(inks.reactor, (0.14 + i * 0.08) * lightScale);
    ctx.lineWidth = (4.4 - i * 0.6) * scale;
    ctx.stroke(path);
    ctx.strokeStyle = color(i === 2 ? inks.core : inks.reactor, (0.51 + i * 0.21) * shine);
    ctx.lineWidth = (0.80 + i * 0.23) * scale;
    ctx.stroke(path);
  }

  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) * TAU / 6;
    const p = project(turn([0.067 * Math.cos(t), 0.067 * Math.sin(t), 0.18]), r);
    if (i === 0) ctx.moveTo(p[0], p[1]);
    else ctx.lineTo(p[0], p[1]);
  }
  ctx.closePath();
  ctx.fillStyle = color(inks.core, 0.97 * shine);
  ctx.fill();
}

function paintMotes(
  ctx: CanvasRenderingContext2D, batch: Batches, inks: ReturnType<typeof palette>, near: boolean, light: number,
): void {
  if (light <= 0.002) return;
  const paths = batch.lit[near ? 1 : 0];
  for (const ink of INKS) {
    ctx.fillStyle = color(near && ink === 2 ? blend(inks.signal, inks.core, 0.4) : inks.signal, MOTE_ALPHA[ink] * light);
    ctx.fill(paths[ink]);
  }
}

function paintAnchors(
  ctx: CanvasRenderingContext2D, sim: Sim, turn: (p: Vec) => Vec, radius: number, y: number,
  scale: number, tint: Rgb, et: number, storm: boolean, light: number,
): void {
  for (const [i, anchor] of anchors.entries()) {
    const p = project(turn(anchor), radius);
    sim.stormHome[2 * i] = p[0];
    sim.stormHome[2 * i + 1] = p[1] + y;
    const { tl, dn } = storm ? stormLanding(FM_WINDING_RANK[i] ?? 0, et) : { tl: 0, dn: 0 };
    const gone = storm && dn < 1 ? easeInOut(clamp01((et - METEOR_SCHEDULE.fadeAt) / METEOR_SCHEDULE.fadeFor)) : 0;
    const flash = storm && dn >= 1 ? 1 - clamp01((et - tl - METEOR_SCHEDULE.landFor) / 0.08) : 0;
    ctx.fillStyle = color(tint, (0.39 + 0.22 * p[2] + 0.41 * flash) * (1 - gone) * light);
    const w = (1.38 + 1.0 * flash) * scale;
    ctx.fillRect(p[0] - w / 2, p[1] - w / 2, w, w);
  }
}

// The home canvas keeps the upstream clock and input contracts. Only the pictured rig changes.
export const drawFrame: typeof UpstreamDrawFrame = (sim, canvas, now, real, snap, _level, _kick, pointerSetup) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const reduced = prefersReducedMotion();
  const dt = Math.max(0, Math.min((now - sim.last) / 1000, 0.05));
  const eyeDt = Math.max(0, Math.min((real - sim.lastReal) / 1000, 0.05));
  sim.last = now;
  sim.lastReal = real;
  const { state, variant, blendT, clip } = snap;
  const listen = state === "listening";
  const work = state === "working";
  const fv = state === "fidget" ? variant ?? "roll" : null;
  const storm = !reduced && fv === "storm";
  const et = reduced ? 0 : snap.emoteT;
  const emote = Math.sin(Math.PI * et);
  const reply = isReplyEmote(state) ? replyFrame(state, et) : null;
  const send = sendoffFrame(reduced ? -1 : now - sim.sendoffAt, sim.sendoffStrength);
  const received = receiveFrame(reduced ? -1 : now - sim.receiveAt).glow;
  const notice = noticeFrame(reduced ? -1 : now - sim.noticeAt);
  const flick = reduced ? 0 : sim.flickerBoost * flickerEnvelope(now - sim.flickerAt);
  const cinch = reduced ? cinchStill(snap.folding) : sim.cinch.frame(now);
  const meteor = isMeteor(fv) ? meteorBody(fv, et) : null;
  const nova = fv === "supernova" ? supernovaBody(et) : null;
  const warp = isWarp(fv) ? warpEnvelope(et) : 0;
  const hole = fv === "blackhole" ? bhEnvelope(et) : 0;
  const algol = fv === "algol" ? algolDim(skyEnvelope(et), et) : 1;
  const sky = fv === "orion" || fv === "dipper" || fv === "saturn" || fv === "galaxy" ? skyEnvelope(et) : 0;
  const yawn = fv === "yawn" ? pulse(et, 0.12, 0.62) : 0;
  const spin = (work ? 0.55 : 0.17) * (meteor?.spin ?? 1) + warp * 0.45 + sky * 0.22;
  const rate = work ? 1.72 : 0.63;
  let live = motion.get(sim);
  if (!live) {
    live = { spin, rate, phase: 0, glow: new Float32Array(dust.length) };
    motion.set(sim, live);
  }
  const heat = snap.busy ? 1 : 0;
  sim.heat = reduced ? heat : approach(sim.heat, heat, dt, 3);
  const crystal = work && snap.crystalActive ? 1 : 0;
  sim.crystal = reduced ? crystal : approach(sim.crystal, crystal, dt, 3);
  sim.cinchGate = reduced ? Number(work) : approach(sim.cinchGate, Number(work), dt, 4);
  const tighten = listen ? 0 : (cinch?.k ?? 0) * sim.cinchGate;
  let focus: Focus = { x: 0, y: 0, strength: 0 };
  if (!reduced) {
    live.spin = approach(live.spin, spin * (1 - 0.48 * tighten - 0.34 * sim.crystal), dt, 4);
    live.rate = approach(live.rate, rate * (1 - 0.42 * sim.crystal), dt, 5);
    // The listening pose holds still. Only its light and pointer response change.
    if (!listen) {
      sim.a += dt * live.spin;
      live.phase += dt * live.rate;
    }

    sim.pointer.configure(pointerSetup.options);
    const pull = sim.pointer.update(eyeDt);
    const allowed = pointerSetup.priority === "always" || (
      state !== "ponder" && state !== "confused" && (reply?.pointer ?? true)
    );
    const weight = pointerSetup.enabled && allowed ? pull.weight : 0;
    const sendWins = send.look > weight;
    const attention = Math.max(weight, send.look);
    const x = sendWins ? sim.sendoffDir.dx : pull.x;
    const y = sendWins ? sim.sendoffDir.dy : pull.y;
    const distance = Math.hypot(x, y);
    const reach = Math.min(3.1, 1.10 / Math.max(0.001, distance));
    focus = { x: x * reach, y: y * reach, strength: attention * clamp01(distance * 12) };
  }

  const phase = reduced ? 0 : live.phase;
  const breathe = 0.5 - 0.5 * Math.cos(phase * 1.5 + 0.83);
  const greet = state === "greet" ? pulse(et, 0.06, 0.37) * 0.63 + pulse(et, 0.51, 0.29) * 0.46 : 0;
  const celebrate = state === "celebrate" ? pulse(et, 0.07, 0.76) : 0;
  const intake = !reduced && clip === "intake" ? pulse(blendT, 0, 1) : 0;
  const listenLight = listen && !reduced ? 0.05 * (1 - Math.cos(snap.phase / 900)) : 0;
  const lift = 0.26 * greet + 0.32 * celebrate + 0.26 * intake + 0.22 * sky +
    0.22 * notice.strength + 0.18 * (send.glow + received + (reply?.glow ?? 0)) +
    0.20 * (nova?.glow ?? 0) + 0.19 * (cinch?.lift ?? 0) * sim.cinchGate;
  const radius = sim.size * 0.267 * (1 + 0.020 * breathe + (listen ? 0 : 0.043 * send.exhale) + 0.033 * celebrate -
    0.12 * tighten - 0.036 * hole - 0.055 * yawn - 0.075 * (nova?.squeeze ?? 0) - 0.033 * intake);
  const pitch = -0.30 + 0.15 * Math.sin(phase * 0.30) + 0.75 * (reply?.pitch ?? 0) -
    (state === "ponder" ? 0.32 * emote : 0) + (meteor?.wish ?? 0) * 0.21;
  const roll = -0.19 + 0.15 * Math.sin(phase * 0.21) + 0.56 * (reply?.rot ?? 0) +
    (state === "confused" ? 0.13 * emote * Math.sin(et * 19) : 0) +
    (fv === "roll" ? TAU * easeInOut(et) : 0) + (fv === "orbit" ? 0.36 * emote * Math.sin(TAU * et) : 0);
  const turn = xyz((reduced ? 0.40 : sim.a) + 0.24 * warp + 0.35 * (meteor?.follow ?? 0), pitch, roll);
  const inks = palette(sim, canvas, real);
  const y = -sim.size * 0.018 + (reduced ? 0 : sim.size * (reply?.ty ?? 0) * 0.40);
  const center = sim.size / 2;
  const scale = Math.max(0.50, Math.min(1.25, sim.size / 280));
  const light = algol * (1 - 0.15 * (meteor?.hush ?? 0));
  const signal = (0.92 + 0.10 * breathe + 0.55 * lift + 0.24 * flick + listenLight) * light;
  const { fadeAt, fadeFor, landAt, landSpread, landFor } = METEOR_SCHEDULE;
  const shellLight = storm ? Math.max(
    1 - easeInOut(clamp01((et - fadeAt) / fadeFor)),
    easeInOut(clamp01((et - landAt - landFor) / landSpread)),
  ) : 1;
  const backing = canvas.width / sim.size;
  const screenFocus = { x: focus.x * radius, y: focus.y * radius, strength: focus.strength * light };
  if (reduced) live.glow.fill(0);
  const batch = moteBatches(turn, radius, screenFocus, phase, live.glow, reduced ? 0 : eyeDt);
  const faces = housing(sim, inks, backing, scale);
  const width = faces[0]!.width / backing * (radius / (sim.size * 0.267));
  const angle = (reduced ? 0.40 : sim.a) * 0.62 + roll;
  const ca = Math.cos(angle), sa = Math.sin(angle);
  const casingTurn = (point: Vec): Vec => {
    const [x, y, z] = housingPose(point);
    return [ca*x - sa*y, sa*x + ca*y, z];
  };
  ctx.save();
  ctx.setTransform(backing, 0, 0, canvas.height / sim.size, 0, 0);
  ctx.clearRect(0, 0, sim.size, sim.size);
  ctx.translate(center, center + y);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const glow = (inks.light ? 0.56 : 1) * Math.min(1.5, sim.haloBoost) * light;
  halo(ctx, 0, 0, radius * 1.62, inks.wire, (0.18 + 0.035 * breathe + 0.22 * lift) * glow);
  ctx.lineWidth = 0.70 * scale;
  ctx.strokeStyle = color(inks.wire, (0.25 + 0.11 * lift) * light * shellLight);
  ring(ctx, radius * 1.042, 1, 0, -0.22, 2.62);
  ring(ctx, radius * 1.042, 1, 0, 2.91, 5.30);
  ctx.strokeStyle = color(inks.wire, (0.13 + 0.10 * lift) * light * shellLight);
  ring(ctx, radius * 1.087, 0.994, -0.24, 0.27, 1.48);
  ring(ctx, radius * 1.087, 0.994, -0.24, 3.16, 4.49);
  paintDepth(ctx, batch, faces[0]!, false, inks, width, angle, sim.boost * signal * shellLight);
  paintMotes(ctx, batch, inks, false, shellLight);
  paintReactor(ctx, inks, radius, scale, phase, breathe * 0.46 + (listen ? 0 : lift), signal, glow);
  paintDepth(ctx, batch, faces[1]!, true, inks, width, angle, sim.boost * signal * shellLight);
  paintMotes(ctx, batch, inks, true, shellLight);
  paintAnchors(ctx, sim, casingTurn, radius, y, scale, inks.signal, et, storm, light);

  const streaks = new Path2D();
  for (const [i, lane] of lanes.entries()) {
    for (let j = 0; j < 3; j++) {
      const t = phase * (i === 1 ? -0.56 : 0.68) + j * TAU / 3 + i * 1.17;
      const a = project(casingTurn(lane(t - 0.070)), radius);
      const b = project(casingTurn(lane(t)), radius);
      if (b[2] > 0.10) lineTo(streaks, a, b);
    }
  }
  ctx.strokeStyle = color(inks.signal, (0.55 + 0.18 * lift + 0.22 * flick) * light * shellLight);
  ctx.lineWidth = 1.75 * scale;
  ctx.stroke(streaks);

  // Opposed injector packets bend onto a collision course; their impact leaves
  // one expanding detector ring. Idle cycles are separated by a long dark interval.
  const shot = !reduced && (fv === 'roll' || fv === 'orbit' || fv === 'yawn') ? et : !reduced && state === 'idle'
    ? ((snap.phase + 9400) % 13200 - 10600) / 2200 : -1;
  if (shot > 0 && shot < 1) {
    ctx.save();
    ctx.rotate(-0.34 + 0.12 * Math.sin(phase));
    if (shot < 0.62) {
      const t = shot / 0.62, a = t * t;
      for (const sign of [-1, 1]) {
        ctx.beginPath();
        for (let j = 0; j <= 8; j++) {
          const u = Math.max(0, a - j * .027);
          const x = sign * radius * (1 - u) * 1.28;
          const y = sign * radius * Math.sin(u * Math.PI * 1.6) * (1-u) * .43;
          if (j === 0) { ctx.fillStyle = color(inks.core, Math.min(1,t*7)); ctx.fillRect(x-2*scale,y-2*scale,4*scale,4*scale); ctx.moveTo(x,y); }
          else ctx.lineTo(x,y);
        }
        ctx.lineWidth = 2 * scale;
        ctx.strokeStyle = color(inks.signal, Math.min(.84,t*6)); ctx.stroke();
      }
    } else {
      const age = (shot-.62)/.38;
      ctx.lineWidth = scale * (2.3-age);
      ctx.strokeStyle = color(inks.signal, .85*(1-age));
      ring(ctx, radius * (.10+1.13*age), .71+.23*age, 0);
    }
    ctx.restore();
  }

  if (notice.strength > 0 || celebrate > 0 || intake > 0 || warp > 0) {
    ctx.lineWidth = (1 + 0.75 * notice.strength) * scale;
    ctx.strokeStyle = color(inks.signal, 0.65 * notice.strength + 0.49 * celebrate + 0.49 * intake + 0.39 * warp);
    const spread = notice.strength > 0 ? notice.spread : celebrate > 0 ? et : warp > 0 ? et : 1 - blendT;
    ring(ctx, radius * (0.92 + 0.40 * spread), 0.93 + 0.05 * spread, -0.22);
  }
  if (!listen && cinch && cinch.vis * sim.cinchGate > 0.01) {
    ctx.strokeStyle = color(inks.reactor, 0.74 * cinch.vis * sim.cinchGate);
    ctx.lineWidth = 1.16 * scale;
    ring(ctx, radius * (1.23 - 0.18 * tighten), 0.58, -0.36, 0.12, TAU - 0.13);
  }
  ctx.restore();
};
