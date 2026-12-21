import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { HostBrowserFrame } from "../host";
import { writeDemoMp4 } from "../mp4Writer";
import { type MediaProbe, probeAgrees } from "../pi/cardImages";
import { MAX_DEMO_SECONDS, readDemoVideo } from "../videoFormat";
import {
  addressOf,
  type Browser,
  type BrowsersCore,
  outlineOptions,
  signedIn,
  siteOf,
} from "./browserRecord";
import { browserCommand } from "./commandWords";
import { type BrowserAnswer, refused } from "./crewmateCommands";
import type { DemoEncoder, DemoEncodeSession } from "./demoEncoder";
import { outlinePage, type RefBook } from "./outline";
import { clip } from "./pageNotices";

/**
 * A crewmate's recording of its browser's page (docs/task-browser.md,
 * "Recording a demo"): the pictures the captain's view already gets, sampled
 * at a constant rate, encoded by the host and saved as a silent MP4 and a
 * poster in the task's evidence folder. Nothing leaves the computer.
 */

export const RECORDING_FPS = 24;
/** A recording ends itself here; a demo is the action, and a longer one is the card's whole video. */
export const RECORDING_MAX_MS = 10 * 60 * 1000;
export const RECORDING_MAX_WIDTH = 1280;
export const RECORDING_MAX_HEIGHT = 800;
const FRAME_MS = 1000 / RECORDING_FPS;
/** The longest a tick catches up on, so a stalled timer does not push a minute of frames at once. */
const CATCH_UP_FRAMES = RECORDING_FPS * 2;
/** How often the hold is looked at again while a page is quiet. */
const HOLD_LOOK_MS = 100;
const REASON_SHOWN = 120;

export type RecorderOptions = { encoder: DemoEncoder; probe: MediaProbe };

type Run = {
  browser: Browser;
  session: DemoEncodeSession;
  unwatch: () => void;
  stopTick: () => void;
  stopLook: () => void;
  stopCap: () => void;
  /** The newest picture the page showed while nothing held it back. */
  latest: Buffer | undefined;
  /** Whether `latest` has not gone into the recording yet. */
  fresh: boolean;
  /** The newest picture seen since the hold was last looked at. */
  pending: Buffer | undefined;
  /** Why the recording is paused, or none. */
  holding: string | undefined;
  /** The recorded time so far, without the time the recording was paused or showed nothing. */
  active: number;
  since: number | undefined;
  frames: number;
  /** What kept the page from the recording, in the order it did. */
  paused: string[];
  topRefused: number;
  ended?: string;
  finished?: ReturnType<DemoEncodeSession["finish"]>;
  site: string;
  looking: boolean;
  /** Whether the browser was signed in when the recording started, with a reason on record. */
  signedAtStart: boolean;
  /** How many looks in a row, before the current one, found nothing held back. */
  cleanLooks: number;
};

/** Even and within the demo's largest picture, at the page's shape. */
export function recordingSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, RECORDING_MAX_WIDTH / width, RECORDING_MAX_HEIGHT / height);
  const even = (value: number) => Math.max(2, Math.floor((value * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

function fileBase(name: string | undefined): string | undefined {
  if (name === undefined) return undefined;
  const base = name
    .trim()
    .toLowerCase()
    .replace(/\.(mp4|png)$/, "")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return base || undefined;
}

export class PageRecorder {
  private readonly runs = new Map<string, Run>();

  constructor(
    private readonly core: BrowsersCore,
    private readonly watch: (taskId: string, sink: (frame: HostBrowserFrame) => void) => () => void,
  ) {}

  /** Whether a recording runs, or waits to be saved, for this task. */
  has(taskId: string): boolean {
    return this.runs.has(taskId);
  }

  async start(taskId: string, input: { reason?: string }): Promise<BrowserAnswer> {
    const recorder = this.core.options.recorder;
    if (!recorder) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        "This computer cannot record: it has no video encoder for the browser's pictures. Photograph the page with the screenshot command instead.",
      );
    }
    const browser = this.core.browsers.get(taskId);
    if (!browser) return this.core.commands.noBrowser(taskId);
    const held = this.runs.get(taskId);
    if (held) {
      return refused(
        held.ended
          ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
            `A recording ended (${held.ended}) and waits to be saved. Run ${browserCommand("record stop <name>")} to save it, then start another.`
          : // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
            `A recording is already running. Run ${browserCommand("record stop <name>")} to save it.`,
      );
    }
    const reason = input.reason?.trim();
    if (signedIn(browser) && !reason) {
      const why =
        browser.returns > 0
          ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
            "The captain handed this browser back"
          : "This browser uses a sign-in the captain saved";
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `${why}, so its pages may show the captain's account: a recording is made only when the task needs one. Run ${browserCommand("record start")} again with --reason, saying what the task needs this recording for, or photograph the page with ${browserCommand("screenshot")} instead.`,
      );
    }
    const { width, height } = recordingSize(browser.size.width, browser.size.height);
    const started = await recorder.encoder.start({ width, height, fps: RECORDING_FPS });
    if (!started.ok) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not start recording: this computer's video encoder says ${started.reason}. Photograph the page with ${browserCommand("screenshot")} instead.`,
      );
    }
    // The browser may have stopped while the encoder opened.
    if (this.core.browsers.get(taskId) !== browser) {
      started.session.abort();
      return this.core.commands.noBrowser(taskId);
    }
    const site = siteOf(addressOf(browser, browser.current));
    const run: Run = {
      browser,
      session: started.session,
      unwatch: () => undefined,
      stopTick: () => undefined,
      stopLook: () => undefined,
      stopCap: () => undefined,
      latest: undefined,
      fresh: false,
      pending: undefined,
      holding: undefined,
      active: 0,
      since: undefined,
      frames: 0,
      paused: [],
      topRefused: browser.topRefused ?? 0,
      site,
      looking: false,
      signedAtStart: signedIn(browser),
      // A browser that never signed in withholds nothing, so its first picture needs no clean looks.
      cleanLooks: signedIn(browser) ? 0 : 2,
    };
    this.runs.set(taskId, run);
    run.unwatch = this.watch(taskId, (frame) => {
      if (run.ended) return;
      run.pending = Buffer.from(frame.data, "base64");
    });
    this.tick(taskId, run);
    this.look(taskId, run);
    run.stopCap = this.core.timer(RECORDING_MAX_MS, () => {
      // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
      this.end(run, `it reached the ${RECORDING_MAX_MS / 60_000}-minute limit and stopped itself`);
    });
    if (signedIn(browser) && reason) {
      this.core.options.note?.(
        taskId,
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `recorded its browser's page at ${site} ${browser.returns > 0 ? "after you returned control" : "while it used your saved sign-in"}: ${clip(reason, REASON_SHOWN)}`,
      );
    }
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    browser.did = "started recording the page";
    return {
      // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
      text: `Recording the page at ${width}×${height}, ${RECORDING_FPS} frames a second, silent. It stops itself after ${RECORDING_MAX_MS / 60_000} minutes. Run ${browserCommand("record stop <name>")} to save it.${signedIn(browser) ? " It pauses while the page holds text you did not type or a key, and while the captain holds the browser." : " It pauses while the captain holds the browser and ends when they hand it back, since the browser then counts as signed in: start again with --reason."}`,
    };
  }

  async stop(taskId: string, input: { name?: string }): Promise<BrowserAnswer> {
    const run = this.runs.get(taskId);
    const recorder = this.core.options.recorder;
    if (!run || !recorder) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `No recording is running for this task. Run ${browserCommand("record start")} to start one.`,
      );
    }
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    this.end(run, "you stopped it");
    this.runs.delete(taskId);
    const finished = await run.finished;
    if (run.frames === 0) {
      const stopped = run.ended === "you stopped it";
      const why = stopped
        ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
          " The page did not change while it ran, so nothing was drawn; change the page and start again."
        : // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
          ` It ended because ${run.ended}.`;
      const paused =
        run.paused.length > 0
          ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
            ` It paused while ${[...new Set(run.paused)].join(" and ")}.`
          : "";
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not save the recording: no picture was recorded.${why}${paused} Start it again with ${browserCommand("record start")}.`,
      );
    }
    if (!finished || !finished.ok) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not save the recording: ${finished ? finished.reason : "the encoder gave nothing"}. Start it again with ${browserCommand("record start")}.`,
      );
    }
    let mp4: Buffer;
    try {
      mp4 = writeDemoMp4({
        width: finished.width,
        height: finished.height,
        fps: RECORDING_FPS,
        avcC: finished.avcC,
        samples: finished.samples,
      });
    } catch (error) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not save the recording: ${error instanceof Error ? error.message : String(error)}.`,
      );
    }
    // The recording is held to what a card shows: the same two checks every demo meets.
    const read = readDemoVideo(mp4, { maxSeconds: RECORDING_MAX_MS / 1000 + 1 });
    if (!read.ok) {
      // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
      return refused(`Did not save the recording: the file it made ${read.reason}.`);
    }
    const played = await recorder.probe({ bytes: mp4, contentType: "video/mp4" });
    if (!played.ok) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not save the recording: the file it made did not play back: ${played.reason}.`,
      );
    }
    if (!probeAgrees(read.video, played)) {
      return refused(
        // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
        `Did not save the recording: it played back at ${played.width}×${played.height}, not the ${read.video.width}×${read.video.height} it states.`,
      );
    }
    const dir = this.core.options.evidenceDir(taskId);
    await mkdir(dir, { recursive: true });
    const base = await this.write(dir, fileBase(input.name), mp4, finished.poster);
    const seconds = (read.video.durationMs / 1000).toFixed(1);
    const pausedWords =
      run.paused.length > 0
        ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
          ` It paused while ${[...new Set(run.paused)].join(" and ")}; that time is not in the video.`
        : "";
    // Only a change story's demo keeps to the demo limit; a card body's recording may run longer, so a longer one is saved whole and says so.
    const long =
      read.video.durationMs > MAX_DEMO_SECONDS * 1000
        ? // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
          ` It is longer than the ${MAX_DEMO_SECONDS} seconds a change story's demo takes; a card body's recording may run longer, so shorten it only for a change story.`
        : "";
    return {
      // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
      text: `Saved the recording as ${base}.mp4 (${read.video.width}×${read.video.height}, ${seconds} seconds, ${read.video.frames} frames, silent) with its poster ${base}.png. It ended because ${run.ended}.${pausedWords}${long} A card shows it as <figure data-inf-demo="${base}.mp4"><img src="${base}.png" alt="…"><figcaption>…</figcaption></figure>.`,
    };
  }

  /** The task closed: the recording and what it encoded are dropped. */
  forget(taskId: string): void {
    const run = this.runs.get(taskId);
    if (!run) return;
    this.runs.delete(taskId);
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    this.end(run, "the task closed");
    run.session.abort();
  }

  /** The task's browser stopped: the recording ends with what it saw, for its stop to save. */
  browserGone(taskId: string): void {
    const run = this.runs.get(taskId);
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    if (run) this.end(run, "the browser stopped");
  }

  private async write(
    dir: string,
    wanted: string | undefined,
    mp4: Buffer,
    poster: Uint8Array,
  ): Promise<string> {
    if (wanted) {
      const base = join(dir, wanted);
      await writeFile(`${base}.mp4`, mp4);
      await writeFile(`${base}.png`, poster);
      return base;
    }
    for (let n = 1; n < 10_000; n += 1) {
      const base = join(dir, `recording-${n}`);
      try {
        await writeFile(`${base}.mp4`, mp4, { flag: "wx" });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw error;
      }
      await writeFile(`${base}.png`, poster);
      return base;
    }
    throw new Error("the evidence folder has no free recording name left");
  }

  private end(run: Run, why: string): void {
    if (run.ended) return;
    this.sync(run, Date.now());
    run.ended = why;
    run.unwatch();
    run.stopTick();
    run.stopLook();
    run.stopCap();
    run.latest = undefined;
    run.pending = undefined;
    run.finished = run.session.finish();
    // A recording whose stop never comes still finishes; nothing waits on it here.
    run.finished.catch(() => undefined);
  }

  /** Counts time only while a picture is being recorded. */
  private sync(run: Run, now: number): void {
    const playing = run.holding === undefined && run.latest !== undefined;
    if (playing && run.since === undefined) run.since = now;
    if (!playing && run.since !== undefined) {
      run.active += now - run.since;
      run.since = undefined;
    }
  }

  private tick(taskId: string, run: Run): void {
    if (run.ended) return;
    const now = Date.now();
    this.sync(run, now);
    if (run.latest !== undefined && run.since !== undefined) {
      const active = run.active + (now - run.since);
      const due = Math.min(Math.floor(active / FRAME_MS) + 1 - run.frames, CATCH_UP_FRAMES);
      for (let i = 0; i < due; i += 1) {
        if (run.fresh) {
          run.session.push(run.latest);
          run.fresh = false;
        } else {
          run.session.push();
        }
        run.frames += 1;
      }
    }
    run.stopTick = this.core.timer(FRAME_MS, () => this.tick(taskId, run));
  }

  /**
   * Looks at what holds the page back, then lets the picture seen before
   * the look into the recording: a picture is recorded only if the page
   * held nothing back at the looks made before it was taken and at this one.
   */
  private look(taskId: string, run: Run): void {
    if (run.ended) return;
    const again = (): void => {
      if (!run.ended) run.stopLook = this.core.timer(HOLD_LOOK_MS, () => this.look(taskId, run));
    };
    if (run.looking) {
      again();
      return;
    }
    run.looking = true;
    const candidate = run.pending;
    run.pending = undefined;
    void this.holdReason(taskId, run)
      .then((why) => {
        if (run.ended) return;
        const now = Date.now();
        if (why === "refused") {
          // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
          this.end(run, "the browser refused an address");
          return;
        }
        if (why === "signed-in") {
          this.end(
            run,
            // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
            "the browser signed in while it recorded, which needs a reason: start again with --reason",
          );
          return;
        }
        const cleanBefore = run.cleanLooks;
        run.cleanLooks = why ? 0 : cleanBefore + 1;
        if (why) {
          if (run.holding === undefined) run.paused.push(why);
          run.holding = why;
          run.latest = undefined;
          run.fresh = false;
        } else {
          run.holding = undefined;
          // A picture drawn while the page held something back can reach the pending slot while the
          // look that clears the hold is still reading, or just after it, so one is recorded only
          // after two clean looks in a row came before the look that took it. A hold shorter than
          // the time between two looks can go unseen.
          if (candidate && cleanBefore >= 2) {
            run.latest = candidate;
            run.fresh = true;
          }
        }
        this.sync(run, now);
      })
      .catch(() => {
        run.cleanLooks = 0;
      })
      .finally(() => {
        run.looking = false;
        again();
      });
  }

  /** Why no picture may be recorded now, `refused` when the recording ends, or nothing. */
  private async holdReason(taskId: string, run: Run): Promise<string | undefined> {
    const browser = run.browser;
    if (this.core.browsers.get(taskId) !== browser) {
      // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
      this.end(run, "the browser stopped");
      return undefined;
    }
    if ((browser.topRefused ?? 0) > run.topRefused) return "refused";
    if (signedIn(browser) && !run.signedAtStart) return "signed-in";
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    if (browser.control !== "crewmate") return "the captain held the browser";
    if (!signedIn(browser)) return undefined;
    // A background look must not number the crewmate's refs, so it reads them without minting.
    const book = browser.current.refs;
    const view = {
      refFor: () => "",
      holdsTyped: (target: number, value: string) => book.holdsTyped(target, value),
    } as unknown as RefBook;
    const { withheld, keys } = outlinePage(
      await browser.current.page.nodes(),
      view,
      outlineOptions(browser),
    );
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    if (withheld.length > 0) return "the page held text you did not type";
    // i18n-exempt: served to the crewmate's model, or a timeline note worded as screenshot's is
    if (keys) return "the page showed a key";
    return undefined;
  }
}
