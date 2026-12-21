import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { movingBoxBytes, takeSamples } from "../../../tests/helpers/mp4Fixture";
import type { HostBrowserFrame } from "../host";
import { readDemoVideo } from "../videoFormat";
import type { Browser, BrowsersCore } from "./browserRecord";
import type { DemoEncoder, DemoEncodeSession } from "./demoEncoder";
import { type BrowserNode, RefBook } from "./outline";
import { PageRecorder, recordingSize } from "./pageRecorder";

// The captain's goal for the recorder (INA-28, part browser-recorder): it
// follows screenshot's signed-in rules, drops pictures and pauses while the
// page holds typed text or a key it withholds, ends at a refused address,
// stops itself at ten minutes, and refuses where no encoder answers.

const real = takeSamples(movingBoxBytes());

type Pushed = string;

function encoder(options: { refuse?: string } = {}) {
  const pushes: Pushed[] = [];
  let opened = 0;
  let aborted = false;
  const api: DemoEncoder = {
    start: async ({ width, height }) => {
      if (options.refuse) return { ok: false, reason: options.refuse };
      opened += 1;
      const session: DemoEncodeSession = {
        push: (jpeg) => {
          pushes.push(jpeg ? Buffer.from(jpeg).toString() : "again");
        },
        finish: async () => ({
          ok: true,
          width,
          height,
          avcC: real.avcC,
          // The first pictures of the real recording: one sample for each picture pushed.
          samples: real.samples.slice(0, Math.max(1, Math.min(pushes.length, real.samples.length))),
          poster: Buffer.from("poster"),
        }),
        abort: () => {
          aborted = true;
        },
      };
      return { ok: true, session };
    },
  };
  return { api, pushes, opened: () => opened, aborted: () => aborted };
}

const node = (role: string, name: string, extra: Partial<BrowserNode> = {}): BrowserNode => ({
  id: name,
  role,
  name,
  ignored: false,
  childIds: [],
  properties: {},
  ...extra,
});

/** A card form: a field holding a number the captain typed, which the crewmate never typed. */
const withCardNumber = (): BrowserNode[] => [
  {
    ...node("RootWebArea", "Pay", { childIds: ["Card number"] }),
    properties: { url: "https://shop.test/" },
  },
  node("textbox", "Card number", { target: 40, value: "4111 1111 1111 1111" }),
];
const withKey = (): BrowserNode[] => [
  {
    ...node("RootWebArea", "Keys", { childIds: ["k"] }),
    properties: { url: "https://shop.test/" },
  },
  node("StaticText", "k", { name: "Your key is sk-ant-api03-abcdefghijklmnop" }),
];
const clean = (): BrowserNode[] => [
  {
    ...node("RootWebArea", "Home", { childIds: ["h"] }),
    properties: { url: "https://shop.test/" },
  },
  node("heading", "h", { name: "Welcome" }),
];

function setup(options: { signedIn?: boolean; refuse?: string; recorder?: boolean } = {}) {
  const evidence = mkdtempSync(join(tmpdir(), "page-recorder-"));
  const enc = encoder(options.refuse ? { refuse: options.refuse } : {});
  const notes: string[] = [];
  let nodes = clean();
  let slowRead: Promise<void> | undefined;
  let sink: ((frame: HostBrowserFrame) => void) | undefined;
  const browser = {
    size: { width: 480, height: 270 },
    returns: options.signedIn ? 1 : 0,
    saved: new Map(),
    control: "crewmate",
    did: undefined as string | undefined,
    current: {
      page: {
        nodes: async () => {
          await slowRead;
          return nodes;
        },
        url: () => "https://shop.test/",
      },
      refs: new RefBook(() => 1),
      lastUrl: "https://shop.test/",
    },
    pages: [],
    firstUrl: "https://shop.test/",
  } as unknown as Browser;
  const browsers = new Map<string, Browser>([["t1", browser]]);
  const core = {
    options: {
      ...(options.recorder === false
        ? {}
        : {
            recorder: {
              encoder: enc.api,
              probe: async ({ bytes }: { bytes: Buffer }) => {
                const read = readDemoVideo(bytes);
                if (!read.ok) return { ok: false as const, reason: read.reason };
                return { ok: true as const, ...read.video };
              },
            },
          }),
      evidenceDir: () => evidence,
      note: (_task: string, text: string) => notes.push(text),
    },
    browsers,
    timer: (ms: number, fn: () => void) => {
      const handle = setTimeout(fn, ms);
      return () => clearTimeout(handle);
    },
    commands: {
      noBrowser: () => ({ text: "No browser is open for this task.", refused: "refused" }),
    },
  } as unknown as BrowsersCore;
  const recorder = new PageRecorder(core, (_task, next) => {
    sink = next;
    return () => {
      sink = undefined;
    };
  });
  const frame = (tag: string) =>
    sink?.({ data: Buffer.from(tag).toString("base64"), width: 480, height: 270 });
  return {
    recorder,
    enc,
    notes,
    evidence,
    browser,
    frame,
    setNodes: (next: BrowserNode[]) => {
      nodes = next;
    },
    /** Makes each outline read wait for `release`, answering with what the page holds when it ends. */
    delayReads: () => {
      let release = (): void => undefined;
      slowRead = new Promise<void>((resolve) => {
        release = () => {
          slowRead = undefined;
          resolve();
        };
      });
      return release;
    },
    sinkOpen: () => sink !== undefined,
  };
}

let dirs: string[] = [];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dirs = [];
});

async function advance(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
}

describe("recordingSize", () => {
  it("keeps a page up to 1280×800 as it is, with even sides, and scales a larger one to fit", () => {
    expect(recordingSize(1280, 800)).toEqual({ width: 1280, height: 800 });
    expect(recordingSize(481, 271)).toEqual({ width: 480, height: 270 });
    expect(recordingSize(2560, 1600)).toEqual({ width: 1280, height: 800 });
    expect(recordingSize(1920, 800)).toEqual({ width: 1280, height: 532 });
  });
});

describe("record start and stop", () => {
  it("saves a silent H.264 MP4 and its poster that pass the demo check, one picture for each frame of time", async () => {
    const t = setup();
    dirs.push(t.evidence);
    const started = await t.recorder.start("t1", {});
    expect(started.refused).toBeUndefined();
    t.frame("a");
    await advance(1000);
    t.frame("b");
    await advance(1000);
    const saved = await t.recorder.stop("t1", { name: "My Demo.mp4" });
    expect(saved.refused).toBeUndefined();
    expect(readdirSync(t.evidence).sort()).toEqual(["my-demo.mp4", "my-demo.png"]);
    const read = readDemoVideo(readFileSync(join(t.evidence, "my-demo.mp4")));
    expect(read.ok && read.video.sound).toBe(false);
    expect(read.ok && read.video.width).toBe(480);
    // Two seconds at 24 a second, less the 100 ms before the first look lets a picture in; the two pictures went in as pictures.
    expect(t.enc.pushes.filter((push) => push !== "again")).toEqual(["a", "b"]);
    expect(t.enc.pushes.length).toBeGreaterThanOrEqual(43);
    expect(t.enc.pushes.length).toBeLessThanOrEqual(49);
    expect(saved.text).toContain("It ended because you stopped it");
  });

  it("refuses at start, naming the reason and the screenshot command, where no H.264 encoder answers", async () => {
    const t = setup({
      refuse: "no H.264 encoder (Baseline, Main or High) answers for a 480×270 picture",
    });
    dirs.push(t.evidence);
    const answer = await t.recorder.start("t1", {});
    expect(answer.refused).toBe("refused");
    expect(answer.text).toContain("no H.264 encoder (Baseline, Main or High) answers");
    expect(answer.text).toContain("screenshot");
    expect(t.sinkOpen()).toBe(false);
    expect(readdirSync(t.evidence)).toEqual([]);
  });

  it("refuses on a computer with no encoder at all", async () => {
    const t = setup({ recorder: false });
    dirs.push(t.evidence);
    const answer = await t.recorder.start("t1", {});
    expect(answer.refused).toBe("refused");
    expect(answer.text).toContain("no video encoder");
  });

  it("stops itself at ten minutes, keeps what it saw, and says so when stopped", async () => {
    const t = setup();
    dirs.push(t.evidence);
    await t.recorder.start("t1", {});
    t.frame("a");
    await advance(10 * 60 * 1000 + 500);
    expect(t.sinkOpen()).toBe(false);
    const pushed = t.enc.pushes.length;
    await advance(5000);
    expect(t.enc.pushes.length).toBe(pushed);
    const saved = await t.recorder.stop("t1", { name: "long" });
    expect(saved.text).toContain("10-minute limit");
  });

  it("drops a closed task's recording and its encoded session", async () => {
    const t = setup();
    dirs.push(t.evidence);
    await t.recorder.start("t1", {});
    t.frame("a");
    await advance(300);
    t.recorder.forget("t1");
    expect(t.enc.aborted()).toBe(true);
    expect(t.recorder.has("t1")).toBe(false);
    expect(t.sinkOpen()).toBe(false);
  });

  it("refuses a second start while one runs, and a stop with none", async () => {
    const t = setup();
    dirs.push(t.evidence);
    expect((await t.recorder.stop("t1", {})).refused).toBe("refused");
    await t.recorder.start("t1", {});
    const again = await t.recorder.start("t1", {});
    expect(again.refused).toBe("refused");
    expect(again.text).toContain("already running");
    t.frame("a");
    await advance(200);
    await t.recorder.stop("t1", {});
  });
});

describe("a signed-in browser", () => {
  it("needs a reason to record, takes no picture without one, and notes the reason on the timeline", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    const refused = await t.recorder.start("t1", {});
    expect(refused.refused).toBe("refused");
    expect(refused.text).toContain("--reason");
    expect(t.enc.opened()).toBe(0);
    const started = await t.recorder.start("t1", { reason: "show the saved report page" });
    expect(started.refused).toBeUndefined();
    expect(t.notes).toEqual([
      "recorded its browser's page at shop.test after you returned control: show the saved report page",
    ]);
    t.frame("a");
    await advance(300);
    await t.recorder.stop("t1", {});
  });

  it("drops pictures and pauses while the page holds text the crewmate did not type, then resumes", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    await advance(300);
    t.frame("before");
    await advance(500);
    t.setNodes(withCardNumber());
    t.frame("card-visible");
    await advance(2000);
    t.setNodes(clean());
    await advance(300);
    t.frame("after");
    await advance(500);
    const saved = await t.recorder.stop("t1", { name: "held" });
    const pictures = t.enc.pushes.filter((push) => push !== "again");
    expect(pictures).toEqual(["before", "after"]);
    // Two seconds were held back, so the video holds about one second, not three.
    expect(t.enc.pushes.length).toBeLessThan(40);
    expect(saved.text).toContain("the page held text you did not type");
  });

  it("never encodes a picture drawn while text was held, even when the hold clears before the next look", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    await advance(300);
    t.frame("before");
    await advance(500);
    t.setNodes(withCardNumber());
    await advance(300);
    // The repaint after Submit arrives while the card number is still on the page, and the
    // navigation clears it before the recorder's next look.
    t.frame("card-visible");
    t.setNodes(clean());
    await advance(300);
    t.frame("after");
    await advance(500);
    await t.recorder.stop("t1", { name: "race" });
    const pictures = t.enc.pushes.filter((push) => push !== "again");
    expect(pictures).toEqual(["before", "after"]);
  });

  it("never encodes a picture that arrives while the look that clears the hold is still reading", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    await advance(300);
    t.frame("before");
    await advance(500);
    t.setNodes(withCardNumber());
    await advance(300);
    // The look that began while the card number showed is still reading when Submit's
    // navigation clears it and the spinner repaint arrives.
    const release = t.delayReads();
    await advance(150);
    t.setNodes(clean());
    t.frame("spinner-over-card-number");
    release();
    await advance(1);
    await advance(600);
    t.frame("after");
    await advance(500);
    await t.recorder.stop("t1", { name: "mid-read" });
    const pictures = t.enc.pushes.filter((push) => push !== "again");
    expect(pictures).toEqual(["before", "after"]);
  });

  it("does not encode a signed-in recording's first picture before two looks have read the page", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    // Drawn before the first look has read the page, so it may show what the page has already left.
    t.frame("stale");
    await advance(500);
    t.frame("fresh");
    await advance(500);
    await t.recorder.stop("t1", { name: "first" });
    expect(t.enc.pushes.filter((push) => push !== "again")).toEqual(["fresh"]);
  });

  it("says plainly that nothing was recorded when no picture came in", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    await advance(500);
    const saved = await t.recorder.stop("t1", { name: "empty" });
    expect(saved.refused).toBeDefined();
    expect(saved.text).toContain("no picture was recorded");
    expect(saved.text).toContain("did not change");
  });

  it("names why a recording that ended before any picture was recorded ended", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    (t.browser as unknown as { topRefused: number }).topRefused = 1;
    await advance(500);
    const saved = await t.recorder.stop("t1", { name: "refused" });
    expect(saved.refused).toBeDefined();
    expect(saved.text).toContain("no picture was recorded");
    expect(saved.text).toContain("the browser refused an address");
    expect(saved.text).not.toContain("did not change");
  });

  it("ends a recording whose browser signs in after it started without a reason, keeping what it saw", async () => {
    const t = setup();
    dirs.push(t.evidence);
    await t.recorder.start("t1", {});
    t.frame("a");
    await advance(500);
    (t.browser as unknown as { returns: number }).returns = 1;
    await advance(300);
    expect(t.sinkOpen()).toBe(false);
    const saved = await t.recorder.stop("t1", { name: "signed-in-midway" });
    expect(saved.refused).toBeUndefined();
    expect(saved.text).toContain("start again with --reason");
    expect(t.notes).toEqual([]);
  });

  it("pauses while the page shows a key, which reads as hidden to the crewmate", async () => {
    const t = setup({ signedIn: true });
    dirs.push(t.evidence);
    await t.recorder.start("t1", { reason: "demo" });
    await advance(300);
    t.frame("before");
    await advance(300);
    t.setNodes(withKey());
    t.frame("key-visible");
    await advance(1000);
    const saved = await t.recorder.stop("t1", { name: "key" });
    expect(t.enc.pushes.filter((push) => push !== "again")).toEqual(["before"]);
    expect(saved.text).toContain("the page showed a key");
  });
});

describe("what ends a recording", () => {
  it("pauses while the captain holds the browser, without those seconds in the video", async () => {
    const t = setup();
    dirs.push(t.evidence);
    await t.recorder.start("t1", {});
    t.frame("a");
    await advance(500);
    (t.browser as { control: string }).control = "captain";
    await advance(5000);
    (t.browser as { control: string }).control = "crewmate";
    t.frame("b");
    await advance(500);
    await t.recorder.stop("t1", { name: "held-by-captain" });
    expect(t.enc.pushes.length).toBeLessThan(30);
  });

  it("ends at a refused address, keeping what it saw, and stop says why", async () => {
    const t = setup();
    dirs.push(t.evidence);
    await t.recorder.start("t1", {});
    t.frame("a");
    await advance(500);
    (t.browser as { topRefused?: number }).topRefused = 1;
    await advance(300);
    expect(t.sinkOpen()).toBe(false);
    const pushed = t.enc.pushes.length;
    await advance(3000);
    expect(t.enc.pushes.length).toBe(pushed);
    const saved = await t.recorder.stop("t1", { name: "refused" });
    expect(saved.refused).toBeUndefined();
    expect(saved.text).toContain("It ended because the browser refused an address");
  });
});
