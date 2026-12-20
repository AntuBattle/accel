import { type ReplayData, ReplayWalk, readReplayText } from "@shared/replayData";

/*
 * The replay part (docs/card-authoring.md, "Parts by reference"). A card names
 * it with an empty `<script data-inf-part="replay"></script>` and a
 * `<script type="application/json" src>` naming its data file, both inside the
 * `<figure>` that holds the still drawing. This script reads the file through
 * the bridge, hides the still and draws the replay in its place; a file it
 * cannot read leaves the still and says so. The shape is src/shared/replayData.ts.
 */

type Inf = {
  data?: (src: string) => Promise<string>;
  onTheme?: (listener: () => void) => void;
};
const inf = (window as unknown as { inf?: Inf }).inf;

const SHAPE: Record<string, string> = { ok: "✓", warn: "!", danger: "✕", idle: "○", accent: "●" };
const TARGET_HEIGHT = 260;
const BAR_HEIGHT_CAP = 420;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** A duration token such as `360ms` in milliseconds, 0 when the frame zeroes it. */
function duration(name: string): number {
  const text = getComputedStyle(document.body).getPropertyValue(name).trim();
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value)) return 0;
  return text.endsWith("ms") ? value : value * 1000;
}

function mount(root: HTMLElement, data: ReplayData): void {
  const walk = new ReplayWalk(data);
  const count = data.items.length;
  const last = data.steps.length;
  const keys = walk.keys;
  const tones = keys.map((key) => data.states[key]?.tone ?? "idle");

  const player = el("div", "rp");
  player.tabIndex = 0;
  player.setAttribute("role", "group");
  player.setAttribute("aria-label", data.title ?? "Replay");
  if (data.title) player.append(el("div", "rp-title", data.title));

  const stage = el("div", "rp-stage");
  const canvas = el("canvas");
  canvas.setAttribute("aria-hidden", "true");
  stage.append(canvas);

  const live = el("div", "rp-live");
  live.setAttribute("role", "status");
  const counts = el("ul", "rp-counts");
  const bar = el("div", "rp-bar");
  const first = button("Start", "⏮", "Start (Home)");
  const prev = button("Previous step", "‹", "Previous step (←)");
  const play = button("Play", "▶", "Play once (Space)");
  const next = button("Next step", "›", "Next step (→)");
  const end = button("End", "⏭", "End (End)");
  const slider = el("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = String(last);
  slider.step = "1";
  slider.setAttribute("aria-label", "Step");
  bar.append(first, prev, play, next, end, slider);
  const keysHelp = el("p", "rp-keys", "← → step · Home start · End end · Space play once");
  player.append(stage, bar, live, counts, keysHelp);

  function button(label: string, glyph: string, title: string): HTMLButtonElement {
    const node = el("button", undefined, glyph);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.title = title;
    return node;
  }

  // The tokens a state is drawn in, read again when the theme changes.
  let colors: string[] = [];
  const readColors = () => {
    const style = getComputedStyle(document.body);
    colors = tones.map((tone) => style.getPropertyValue(`--${tone}`).trim() || "currentColor");
  };
  const line = () =>
    getComputedStyle(document.body).getPropertyValue("--fg-1").trim() || "currentColor";

  // A grid's squares fit the card's width at a target height; a timeline's rows share a capped height.
  const layout = { width: 0, height: 0, size: 0, cols: 0 };
  function measure() {
    const width = Math.max(120, Math.floor(stage.clientWidth || 600));
    layout.width = width;
    if (data.layout === "grid") {
      const size = Math.max(
        3,
        Math.min(28, Math.floor(Math.sqrt((width * TARGET_HEIGHT) / count))),
      );
      layout.size = size;
      layout.cols = Math.max(1, Math.floor(width / size));
      layout.height = Math.ceil(count / layout.cols) * size;
    } else {
      layout.size = Math.max(1, Math.min(18, Math.floor(BAR_HEIGHT_CAP / count)));
      layout.height = Math.max(40, count * layout.size);
    }
  }

  // The timeline's whole picture, one pixel per (step, item): the part up to the position is drawn full.
  let matrix: HTMLCanvasElement | undefined;
  function buildMatrix() {
    const m = el("canvas");
    m.width = last + 1;
    m.height = count;
    const g = m.getContext("2d");
    if (!g) return undefined;
    const image = g.createImageData(m.width, m.height);
    const rgb = colors.map((color) => {
      const probe = el("canvas").getContext("2d");
      if (!probe) return [128, 128, 128];
      probe.fillStyle = color;
      probe.fillRect(0, 0, 1, 1);
      const [r = 0, gr = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
      return [r, gr, b];
    });
    const walker = new ReplayWalk(data);
    for (let step = 0; step <= last; step += 1) {
      walker.goTo(step);
      for (let row = 0; row < count; row += 1) {
        const [r = 0, gr = 0, b = 0] = rgb[walker.states[row] ?? 0] ?? [];
        const at = (row * m.width + step) * 4;
        image.data[at] = r;
        image.data[at + 1] = gr;
        image.data[at + 2] = b;
        image.data[at + 3] = 255;
      }
    }
    g.putImageData(image, 0, 0);
    return m;
  }

  const changedNow = new Set<number>();
  function draw() {
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.floor(layout.width * ratio);
    canvas.height = Math.floor(layout.height * ratio);
    canvas.style.height = `${layout.height}px`;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, layout.width, layout.height);
    const ring = line();
    if (data.layout === "grid") {
      const { size, cols } = layout;
      const gap = size >= 6 ? 1 : 0;
      for (let item = 0; item < count; item += 1) {
        const state = walk.states[item] ?? 0;
        const x = (item % cols) * size;
        const y = Math.floor(item / cols) * size;
        g.fillStyle = colors[state] ?? "";
        g.strokeStyle = colors[state] ?? "";
        if (tones[state] === "idle") {
          g.globalAlpha = 0.55;
          g.lineWidth = 1;
          g.strokeRect(x + gap + 0.5, y + gap + 0.5, size - 2 * gap - 1, size - 2 * gap - 1);
          g.globalAlpha = 1;
        } else if (tones[state] === "accent") {
          // --accent and --ok share a color in the theme, so the lit state is outlined where a settled one is solid
          g.globalAlpha = 0.3;
          g.fillRect(x + gap, y + gap, size - 2 * gap, size - 2 * gap);
          g.globalAlpha = 1;
          g.lineWidth = 1.5;
          g.strokeRect(x + gap + 0.75, y + gap + 0.75, size - 2 * gap - 1.5, size - 2 * gap - 1.5);
        } else {
          g.fillRect(x + gap, y + gap, size - 2 * gap, size - 2 * gap);
        }
        if (changedNow.has(item)) {
          g.strokeStyle = ring;
          g.lineWidth = 1.5;
          g.strokeRect(x + 0.75, y + 0.75, size - 1.5, size - 1.5);
        }
      }
    } else if (matrix) {
      g.imageSmoothingEnabled = false;
      g.globalAlpha = 0.25;
      g.drawImage(matrix, 0, 0, matrix.width, matrix.height, 0, 0, layout.width, layout.height);
      g.globalAlpha = 1;
      const shown = Math.max(1, walk.position + 1);
      g.drawImage(
        matrix,
        0,
        0,
        shown,
        matrix.height,
        0,
        0,
        (shown / (last + 1)) * layout.width,
        layout.height,
      );
      g.fillStyle = ring;
      g.fillRect(
        Math.min(layout.width - 2, (shown / (last + 1)) * layout.width),
        0,
        2,
        layout.height,
      );
    }
  }

  function words() {
    const step = walk.position === 0 ? undefined : data.steps[walk.position - 1];
    live.replaceChildren(
      document.createTextNode(step ? step.label : "Start: before the first step"),
      el("small", undefined, `step ${walk.position} of ${last}`),
    );
    counts.replaceChildren(
      ...keys.map((key, at) => {
        const li = el("li");
        li.style.color = colors[at] ?? "";
        li.append(
          el("span", undefined, SHAPE[tones[at] ?? "idle"]),
          el("b", undefined, String(walk.counts[at] ?? 0)),
        );
        const label = el("span", undefined, data.states[key]?.label ?? key);
        label.style.color = "var(--fg-3)";
        li.append(label);
        return li;
      }),
    );
    slider.value = String(walk.position);
    slider.setAttribute("aria-valuetext", `step ${walk.position} of ${last}`);
    first.disabled = prev.disabled = walk.position === 0;
    next.disabled = end.disabled = walk.position === last;
  }

  let timer = 0;
  function stop() {
    if (timer) cancelAnimationFrame(timer);
    timer = 0;
    play.setAttribute("aria-pressed", "false");
    play.textContent = "▶";
    play.setAttribute("aria-label", "Play");
  }

  function show(position: number) {
    const before = walk.position;
    walk.goTo(position);
    changedNow.clear();
    if (data.layout === "grid" && walk.position === before + 1 && walk.position > 0) {
      const index = new Map(data.items.map((item, at) => [item.id, at]));
      for (const change of data.steps[walk.position - 1]?.changes ?? []) {
        changedNow.add(index.get(change.item) ?? 0);
      }
    }
    words();
    draw();
  }

  function go(position: number) {
    stop();
    show(position);
  }

  // One pass on the press, from the start when it sits at the end; the frame zeroes the token, so a cut then.
  function playOnce() {
    if (timer) return stop();
    const med = duration("--dur-med");
    if (med === 0) return go(last);
    if (walk.position >= last) show(0);
    const per = Math.max(1, Math.min(med * 2, 8000 / last));
    const from = walk.position;
    const t0 = performance.now();
    play.setAttribute("aria-pressed", "true");
    play.textContent = "❚❚";
    play.setAttribute("aria-label", "Pause");
    const tick = (now: number) => {
      const target = Math.min(last, from + Math.floor((now - t0) / per));
      if (target !== walk.position) show(target);
      if (target >= last) return stop();
      timer = requestAnimationFrame(tick);
    };
    timer = requestAnimationFrame(tick);
  }

  first.addEventListener("click", () => go(0));
  prev.addEventListener("click", () => go(walk.position - 1));
  next.addEventListener("click", () => go(walk.position + 1));
  end.addEventListener("click", () => go(last));
  play.addEventListener("click", playOnce);
  slider.addEventListener("input", () => go(Number(slider.value)));
  player.addEventListener("keydown", (event) => {
    const onControl = event.target instanceof HTMLButtonElement || event.target === slider;
    const moves: Record<string, number> = {
      ArrowRight: walk.position + 1,
      ArrowDown: walk.position + 1,
      ArrowLeft: walk.position - 1,
      ArrowUp: walk.position - 1,
      Home: 0,
      End: last,
    };
    const to = moves[event.key];
    if (to !== undefined && event.target !== slider) {
      event.preventDefault();
      go(to);
    } else if (event.key === " " && !onControl) {
      event.preventDefault();
      playOnce();
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (data.layout !== "grid") return;
    const box = canvas.getBoundingClientRect();
    const col = Math.floor((event.clientX - box.left) / layout.size);
    const row = Math.floor((event.clientY - box.top) / layout.size);
    const item = row * layout.cols + col;
    const found = col < layout.cols && item >= 0 && item < count ? data.items[item] : undefined;
    canvas.title = found
      ? `${found.label ?? found.id}: ${data.states[keys[walk.states[item] ?? 0] ?? ""]?.label ?? ""}`
      : "";
  });

  function redraw() {
    readColors();
    if (data.layout === "timeline") matrix = buildMatrix();
    measure();
    words();
    draw();
  }
  new ResizeObserver(() => {
    const width = Math.floor(stage.clientWidth);
    if (width && width !== layout.width) {
      measure();
      draw();
    }
  }).observe(stage);
  inf?.onTheme?.(redraw);

  for (const child of Array.from(root.children)) {
    if (child.tagName !== "SCRIPT" && child.tagName !== "STYLE") {
      child.setAttribute("hidden", "");
      // a drawing's own display rule outranks the hidden attribute
      (child as HTMLElement | SVGElement).style.display = "none";
    }
  }
  root.append(player);
  readColors();
  if (data.layout === "timeline") matrix = buildMatrix();
  measure();
  // The settled frame: arrival shows the finished run and moves nothing.
  show(last);
}

async function start(reference: HTMLScriptElement | null): Promise<void> {
  const root = reference?.closest("figure");
  const block = root?.querySelector<HTMLScriptElement>('script[type="application/json"][src]');
  if (!root || !block) return;
  const complain = (problem: string) => {
    const note = el("p", "rp-bad", `The replay data could not be read: ${problem}`);
    root.append(note);
  };
  let text: string;
  try {
    if (!inf?.data) throw new Error("only a card can read its data file");
    text = await inf.data(block.getAttribute("src") ?? "");
  } catch (error) {
    return complain(error instanceof Error ? error.message : String(error));
  }
  const read = readReplayText(text);
  if ("problem" in read) return complain(read.problem);
  mount(root, read.replay);
}

void start(document.currentScript as HTMLScriptElement | null);
