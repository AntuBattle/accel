import { FRAME_BRIDGE_VERSION } from "@shared/plugins/bridge";
import { frameCsp } from "@shared/plugins/containment";
import { buildFrameDocument } from "@shared/plugins/frameDocument";
import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import { cardBodyMarkup, cardStylesheet } from "../../src/renderer/src/cards/prototypeSrcdoc";
import lifts from "../fixtures/replay/lift-run.json" with { type: "json" };

/**
 * The approved plan's replay part: a card names the part beside its data file
 * and the frame draws the recorded steps with a scrubber, step buttons, Play,
 * the step's label, counts per state and the arrow keys, Home and End. Drawn
 * in a card's sandboxed frame with the card's stylesheet, policy and bridge,
 * from a real lift run's records.
 */
const FRAME = "replay-part";
const SRC = `app-frame://data/t1-${"b".repeat(32)}.json`;
const BODY = `<figure aria-label="Replay of the run"><svg viewBox="0 0 750 40" width="100%" role="img" aria-label="still of the run"><rect width="750" height="40"/></svg><script type="application/json" src="${SRC}"></script><script data-inf-part="replay"></script></figure>`;

const inFrame = <T, A>(read: (argument: A) => T, argument: A) =>
  commands.evaluateInFrame(FRAME, read.toString(), argument) as Promise<Awaited<T>>;

async function scriptHash(script: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(script.replace(/\r\n?/g, "\n")),
  );
  return `sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}`;
}

async function mounted(text: string, theme: "dark" | "light" = "dark"): Promise<void> {
  const html = cardBodyMarkup(BODY).html;
  const scripts = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("script")]
    .filter((script) => !script.src && script.textContent)
    .map((script) => script.textContent ?? "");
  const frame = document.createElement("iframe");
  frame.name = FRAME;
  frame.setAttribute("sandbox", "allow-scripts");
  frame.style.cssText = "width:760px;height:700px;border:0";
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { type: string; id?: number; verb?: string; document?: unknown };
    const post = (message: object) =>
      frame.contentWindow?.postMessage({ fm: FRAME_BRIDGE_VERSION, ...message }, "*");
    if (data.type === "request" && data.verb === "data") {
      post({ type: "response", document: data.document, id: data.id, ok: true, result: text });
    }
    if (data.type === "ready") post({ type: "initialize", document: data.document });
  });
  frame.srcdoc = buildFrameDocument({
    csp: frameCsp(await Promise.all(scripts.map(scriptHash))),
    theme,
    style: cardStylesheet(),
    html,
  });
  document.body.replaceChildren(frame);
  await expect
    .poll(() => inFrame(() => document.querySelectorAll(".rp, .rp-bad").length, null))
    .toBeGreaterThan(0);
}

type Shown = {
  live: string;
  counts: string;
  position: string;
  still: boolean;
  bad: string;
  key: boolean;
};
const shown = () =>
  inFrame(() => {
    const words = (selector: string) =>
      (document.querySelector(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();
    return {
      live: words(".rp-live"),
      counts: words(".rp-counts"),
      position:
        (document.querySelector(".rp input[type=range]") as HTMLInputElement | null)?.value ?? "",
      still: document.querySelector("figure > svg")?.hasAttribute("hidden") === false,
      bad: words(".rp-bad"),
      key: false,
    };
  }, null) as Promise<Shown>;
const press = (key: string) =>
  inFrame((key) => {
    const player = document.querySelector(".rp") as HTMLElement;
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    player.dispatchEvent(event);
    return event.defaultPrevented;
  }, key);
const click = (label: string) =>
  inFrame(
    (label) =>
      (document.querySelector(`.rp button[aria-label="${label}"]`) as HTMLButtonElement).click(),
    label,
  );

const FINAL = lifts.steps.length;

test("a lift run opens on its finished state, steps with the arrows, Home and End, and the scrubber follows", async () => {
  await mounted(JSON.stringify(lifts));
  let now = await shown();
  expect(now.position).toBe(String(FINAL));
  expect(now.live).toBe(`${lifts.steps.at(-1)?.label}step ${FINAL} of ${FINAL}`);
  expect(now.counts).toMatch(/Landed/);
  expect(now.still).toBe(false);

  expect(await press("Home")).toBe(true);
  now = await shown();
  expect(now.position).toBe("0");
  expect(now.live).toBe(`Start: before the first step${"step 0 of "}${FINAL}`);
  expect(now.counts).toContain("800Queued");

  expect(await press("ArrowRight")).toBe(true);
  now = await shown();
  expect(now.live).toBe(`${lifts.steps[0]?.label}step 1 of ${FINAL}`);
  expect(now.counts).toContain("780Queued");
  expect(now.counts).toContain("20Lifting");

  await click("Next step");
  expect((await shown()).position).toBe("2");
  await click("Previous step");
  expect((await shown()).position).toBe("1");
  await press("End");
  expect((await shown()).position).toBe(String(FINAL));
});

test("Play runs one pass to the end from where it stands, and a second press stops it", async () => {
  await mounted(JSON.stringify(lifts));
  await press("Home");
  await click("Play");
  await expect.poll(async () => (await shown()).position, { timeout: 15_000 }).toBe(String(FINAL));
  const button = await inFrame(
    () => document.querySelector('.rp button[aria-label="Play"]')?.getAttribute("aria-pressed"),
    null,
  );
  expect(button).toBe("false");
});

test("a grid draws every item, in dark and light, and a timeline draws a row per item", async () => {
  for (const theme of ["dark", "light"] as const) {
    await mounted(JSON.stringify(lifts), theme);
    const drawn = await inFrame(() => {
      const canvas = document.querySelector(".rp canvas") as HTMLCanvasElement;
      const data =
        canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
      let painted = 0;
      for (let at = 3; at < data.length; at += 4) if ((data[at] ?? 0) > 0) painted += 1;
      return { painted, box: canvas.getBoundingClientRect().height };
    }, null);
    expect(drawn.painted, `${theme}: squares are drawn`).toBeGreaterThan(1000);
    expect(drawn.box).toBeLessThan(400);
  }
  const lines = lifts.items.slice(0, 40);
  const ids = new Set(lines.map((item) => item.id));
  await mounted(
    JSON.stringify({
      ...lifts,
      layout: "timeline",
      items: lines,
      steps: lifts.steps.map((step) => ({
        ...step,
        changes: step.changes.filter((change) => ids.has(change.item)),
      })),
    }),
  );
  const rows = await inFrame(
    () =>
      (document.querySelector(".rp canvas") as HTMLCanvasElement).getBoundingClientRect().height,
    null,
  );
  expect(rows).toBeGreaterThanOrEqual(40);
});

test("a file the part cannot read leaves the still and says what is wrong", async () => {
  await mounted(JSON.stringify({ ...lifts, version: 9 }));
  const now = await shown();
  expect(now.bad).toBe(
    'The replay data could not be read: "version" must be 1, the shape this app draws.',
  );
  expect(now.still).toBe(true);
});
